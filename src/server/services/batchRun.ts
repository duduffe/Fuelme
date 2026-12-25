import { midweekPlan, type BatchPlan } from "@/domain/batch";
import { batchLive, batchOrders, batchSpan, type BatchLive, type BatchOrder, type BatchRun } from "@/domain/batchLive";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { batchDone, shoppingClosed } from "./batchState";
import { replaceCookTimers } from "./cookTimers";
import type { CookingPart } from "./cooked";
import { finishBatch, markMidweek, midweekDone } from "./fridgeSync";
import { decideMidweek, liveWeek, undecideMidweek, type StoredWeek } from "./menu";
import { listRecipes } from "./recipes";

/** Le batch d'une semaine, ou sa suite du mercredi : son plan, ses ordres, et où elle en est. */
export interface BatchSession {
  stored: StoredWeek;
  part: CookingPart;
  /** Sans les plats notés « Pas cuisiné ». */
  plan: BatchPlan;
  orders: Map<string, BatchOrder>;
  span: ReturnType<typeof batchSpan>;
  run: BatchRun | null;
  live: BatchLive | null;
}

export function loadBatch(db: Db, week: IsoDate, now: LocalNow, nowMs: number, part: CookingPart = "batch"): BatchSession | null {
  const stored = liveWeek(db, week, now);
  return stored && batchSession(db, stored, nowMs, part);
}

/** Batch fini : celui du dimanche, ou sa suite. */
const partDone = (db: Db, stored: StoredWeek, part: CookingPart) => (part === "midweek" ? midweekDone(db, stored) : batchDone(db, stored.weekStart));
/** Batch en route, ou fini aujourd'hui. */
const savedRun = (db: Db, week: IsoDate, part: CookingPart): BatchRun | null => {
  const run = getSetting(db, "batch_run");
  return run?.week === week && (run.part ?? "batch") === part ? run : null;
};

/** Ce que la page Batch montre : une fois le batch fait, sa suite, du mercredi jusqu'à ce qu'elle soit finie. */
export function partNow(db: Db, week: IsoDate, now: LocalNow): CookingPart {
  const stored = batchDone(db, week) && now.date <= addDays(week, 6) ? liveWeek(db, week, now) : null;
  const from = stored?.batch.midweek?.date;
  return from && now.date >= from && (savedRun(db, week, "midweek") || !midweekDone(db, stored)) ? "midweek" : "batch";
}

export function batchSession(db: Db, stored: StoredWeek, nowMs: number, part: CookingPart = "batch"): BatchSession {
  const week = stored.weekStart;
  const recipes = listRecipes(db);
  const skippedIds = new Set(stored.shopping.notCooked ?? []);
  const skipped = new Set(recipes.filter((r) => skippedIds.has(r.id)).map((r) => r.slug));
  const bySlug = new Map(recipes.map((r) => [r.slug, r]));
  const all = part === "batch" ? stored.batch : midweekPlan(stored.batch.midweek ?? { date: week, activeMin: 0, items: [] }, bySlug);
  const plan: BatchPlan = { ...all, phases: all.phases.map((p) => ({ ...p, tasks: p.tasks.filter((t) => !t.recipeSlug || !skipped.has(t.recipeSlug)) })) };
  const orders = batchOrders(plan, bySlug);
  let run = savedRun(db, week, part);
  let live = run && batchLive(plan, orders, run, nowMs);
  // « Tout est cuisiné », touché ailleurs, arrête le déroulé là où il en est.
  if (live && !live.finished && partDone(db, stored, part)) run = live = null;
  return { stored, part, plan, orders, span: batchSpan(plan, orders), run, live };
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
  const part = run?.part ?? "batch";
  const { live } = batchSession(db, stored, nowMs, part);
  syncReminders(db, live);
  if (live?.finished) (part === "midweek" ? markMidweek : finishBatch)(db, stored.weekStart, now);
}

/** « Je commence » ; sans effet si ce batch est déjà en route. */
export function startBatch(db: Db, week: IsoDate, now: LocalNow, nowMs: number, part: CookingPart = "batch"): void {
  if (savedRun(db, week, part)) return;
  decideMidweek(db, week, now);
  const stored = liveWeek(db, week, now);
  if (stored && (part === "batch" || stored.batch.midweek)) save(db, stored, { week, ...(part === "midweek" ? { part } : {}), startedAt: nowMs, done: [] }, now, nowMs);
}

/**
 * « C'est lancé », « C'est fait », ou « 5 min de plus » (`<cuisson>!plus`). `false` si l'écran n'était plus à jour : une
 * étape déjà passée sur un autre téléphone n'est pas comptée deux fois.
 */
export function doneInBatch(db: Db, week: IsoDate, id: string, now: LocalNow, nowMs: number): boolean {
  const session = loadBatch(db, week, now, nowMs, getSetting(db, "batch_run")?.part);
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
  if (run.part) markMidweek(db, week, now, false);
  else if (getSetting(db, "batch_done_week") === week) setSetting(db, "batch_done_week", addDays(week, -7));
  if (!run.part && run.done.length === 0 && !shoppingClosed(db, week)) undecideMidweek(db, week);
  save(db, stored, run.done.length > 0 ? { ...run, done: run.done.slice(0, -1) } : null, now, nowMs);
}
