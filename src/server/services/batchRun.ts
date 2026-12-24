import type { BatchPlan } from "@/domain/batch";
import { batchLive, batchOrders, batchSpan, type BatchLive, type BatchOrder, type BatchRun } from "@/domain/batchLive";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { batchDone } from "./batchState";
import { replaceCookTimers } from "./cookTimers";
import { finishBatch } from "./fridgeSync";
import { liveWeek, type StoredWeek } from "./menu";
import { listRecipes } from "./recipes";

/** Le batch d'une semaine : son plan, ses ordres, et où elle en est. */
export interface BatchSession {
  stored: StoredWeek;
  /** Sans les plats notés « Pas cuisiné ». */
  plan: BatchPlan;
  orders: Map<string, BatchOrder>;
  span: ReturnType<typeof batchSpan>;
  run: BatchRun | null;
  live: BatchLive | null;
}

export function loadBatch(db: Db, week: IsoDate, now: LocalNow, nowMs: number): BatchSession | null {
  const stored = liveWeek(db, week, now);
  return stored && batchSession(db, stored, nowMs);
}

export function batchSession(db: Db, stored: StoredWeek, nowMs: number): BatchSession {
  const week = stored.weekStart;
  const recipes = listRecipes(db);
  const skippedIds = new Set(stored.shopping.notCooked ?? []);
  const skipped = new Set(recipes.filter((r) => skippedIds.has(r.id)).map((r) => r.slug));
  const plan: BatchPlan = { ...stored.batch, phases: stored.batch.phases.map((p) => ({ ...p, tasks: p.tasks.filter((t) => !t.recipeSlug || !skipped.has(t.recipeSlug)) })) };
  const orders = batchOrders(plan, new Map(recipes.map((r) => [r.slug, r])));
  const saved = getSetting(db, "batch_run");
  let run = saved?.week === week ? saved : null;
  let live = run && batchLive(plan, orders, run, nowMs);
  // « Tout est cuisiné », touché ailleurs, arrête le déroulé là où il en est.
  if (live && !live.finished && batchDone(db, week)) run = live = null;
  return { stored, plan, orders, span: batchSpan(plan, orders), run, live };
}

const TIMER_PREFIX = "batch:";
/** Une reprise à cette distance d'un rappel n'a pas besoin du sien. */
const SAME_MOMENT_MS = 90_000;

/** Les rappels suivent chaque étape : fins de cuisson, ajouts, boîtes à ranger, et la reprise après une pause. */
function syncReminders(db: Db, live: BatchLive | null): void {
  const events = live?.coming ?? [];
  const back = live?.waitUntil;
  replaceCookTimers(db, TIMER_PREFIX, [
    ...events.map((e, i) => ({ key: `${TIMER_PREFIX}${i}`, title: e.title.slice(0, 200), label: e.lines.join("\n").slice(0, 300), endsAt: e.at })),
    ...(back && live?.step && !events.some((e) => Math.abs(e.at - back) < SAME_MOMENT_MS) ? [{ key: `${TIMER_PREFIX}suite`, title: "On reprend le batch", label: live.step.title.slice(0, 300), endsAt: back }] : []),
  ]);
}

/** Note où elle en est ; les rappels suivent, et la dernière étape ferme le batch. */
function save(db: Db, stored: StoredWeek, run: BatchRun | null, now: LocalNow, nowMs: number): void {
  setSetting(db, "batch_run", run && { ...run, done: [...run.done] });
  const { live } = batchSession(db, stored, nowMs);
  syncReminders(db, live);
  if (live?.finished) finishBatch(db, stored.weekStart, now);
}

/** « Je commence » ; sans effet si le batch de cette semaine est déjà en route. */
export function startBatch(db: Db, week: IsoDate, now: LocalNow, nowMs: number): void {
  const stored = getSetting(db, "batch_run")?.week === week ? null : liveWeek(db, week, now);
  if (stored) save(db, stored, { week, startedAt: nowMs, done: [] }, now, nowMs);
}

/**
 * « C'est lancé », « C'est fait », ou « 5 min de plus » (`<cuisson>!plus`). `false` si l'écran n'était plus à jour : une
 * étape déjà passée sur un autre téléphone n'est pas comptée deux fois.
 */
export function doneInBatch(db: Db, week: IsoDate, id: string, now: LocalNow, nowMs: number): boolean {
  const session = loadBatch(db, week, now, nowMs);
  if (!session?.run || !session.live) return false;
  const { step, waitUntil, due, coming } = session.live;
  const known = (x: string) => [...due, ...coming].some((e) => e.id === x);
  const more = id.endsWith("!plus");
  if (!(more ? known(id.replace(/!plus$/, "!fin")) : known(id) || (step?.id === id && waitUntil === null))) return false;
  save(db, session.stored, { ...session.run, done: [...session.run.done.filter((d) => d.id !== id), { id, at: nowMs }] }, now, nowMs);
  return true;
}

/** Revient d'une étape ; au tout début, le batch n'est plus commencé. */
export function undoInBatch(db: Db, week: IsoDate, now: LocalNow, nowMs: number): void {
  const run = getSetting(db, "batch_run");
  const stored = run?.week === week ? liveWeek(db, week, now) : null;
  if (!run || !stored) return;
  // Le dernier « C'est fait » avait fermé le batch : il se rouvre.
  if (getSetting(db, "batch_done_week") === week) setSetting(db, "batch_done_week", addDays(week, -7));
  save(db, stored, run.done.length > 0 ? { ...run, done: run.done.slice(0, -1) } : null, now, nowMs);
}
