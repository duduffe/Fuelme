import { thawing, type Frozen } from "@/domain/batchMove";
import { itemLine, leftToBuy, toFreeze, type ShoppingGroup } from "@/domain/shopping";
import type { BatchDay, MidweekBatch, ShoppingTrip } from "@/domain/steps";
import { oneWay } from "@/domain/text";
import { isoWeekday, weekdayName, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { weekToPrepare } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { isVacationWeek } from "../vacations";
import { batchSession, type BatchSession } from "./batchRun";
import { backOn, batchDay, batchDone, movedBatch, shoppingClosed, shoppingDay } from "./batchState";
import { cookedDays, cookedKey } from "./cooked";
import { midweekDone } from "./fridgeSync";
import { liveWeek, weekProgress, type StoredWeek } from "./menu";
import { listRecipes } from "./recipes";

/**
 * Les courses et le batch dans la journée de l'Athlète : ce qui reste à acheter ou à cuire pour la semaine qui vient, et
 * ce que « Tout est acheté » et « Tout est cuisiné » notent à sa place.
 */
export interface WeekTasks {
  week: IsoDate;
  trip: ShoppingTrip | null;
  batch: BatchDay | null;
  done: { courses: boolean; batch: boolean };
}

const SATURDAY = 6;

/** Semaine préparée ce jour-là ; `null` en semaine, sauf batch déplacé, ou retour de vacances qui ont pris le dimanche. */
function weekOfTasks(db: Db, date: IsoDate): IsoDate | null {
  if (date <= (movedBatch(db, mondayOf(date))?.date ?? "")) return mondayOf(date);
  const week = weekToPrepare(date);
  const back = backOn(db, week);
  return (back ? date === back : isoWeekday(date) >= SATURDAY && !isVacationWeek(db, week)) ? week : null;
}

export function loadWeekTasks(db: Db, date: IsoDate, now: LocalNow): WeekTasks | null {
  const week = weekOfTasks(db, date);
  const stored = week && liveWeek(db, week, now);
  if (!week || !stored || !weekProgress(stored).hasMenu) return null;
  const { trip, bought } = tripOf(stored, shoppingClosed(db, week), movedBatch(db, week)?.frozen ?? []);
  const { batch, cooked } = batchOf(db, stored);
  return {
    week,
    // Ce jour-là, les courses restent dans la journée une fois faites ; ensuite, elles ne reviennent que si elles restent à faire.
    trip: date === shoppingDay(db, week) || !bought ? trip : null,
    batch: date === batchDay(db, week) ? batch : null,
    done: { courses: bought, batch: cooked },
  };
}

/** Au-delà de cette quantité (g ou ml), le placard se vérifie avec sa mesure ; en dessous, une cuillère suffit. */
const PANTRY_QUANTITY_FROM = 50;

/** `later` : viande du batch qui attend au congélateur parce qu'il a été déplacé. */
function tripOf({ weekStart, shopping }: StoredWeek, closed: boolean, later: readonly Frozen[]): { trip: ShoppingTrip | null; bought: boolean } {
  const all = shopping.groups.flatMap((g) => g.items);
  const left = leftToBuy(shopping.groups, shopping);
  const known = new Set([...(shopping.home ?? []), ...shopping.checked, ...(shopping.missing ?? []), ...(shopping.restock ?? [])]);
  const bought = closed || left.length === 0;
  if (!all.some((i) => !i.pantry)) return { trip: null, bought };
  const line = (i: ShoppingGroup["items"][number]) => oneWay(itemLine(i));
  return {
    bought,
    trip: {
      href: `/courses?w=${weekStart}`,
      started: !bought && shopping.checked.length > 0,
      stores: bought ? [] : left.map((g) => ({ label: g.label, items: g.items.map(line) })),
      pantry: bought ? [] : all.filter((i) => i.pantry && !known.has(i.key)).map((i) => (i.unit === "piece" || i.quantity >= PANTRY_QUANTITY_FROM ? line(i) : oneWay(i.name))),
      freeze: [...toFreeze(shopping.groups), ...later.map((f) => `${f.name} (batch)`)],
    },
  };
}

/** Combien d'étapes sont faites, sur combien ; `null` : pas commencé, ou fini. */
function progress({ plan, run }: Pick<BatchSession, "plan" | "run">): BatchDay["running"] {
  const tasks = plan.phases.flatMap((p) => p.tasks);
  const steps = run ? tasks.filter((t) => run.done.some((d) => d.id === t.id)).length : 0;
  return run && steps < tasks.length ? { n: steps + 1, total: tasks.length } : null;
}

const WEDNESDAY = 3;
/** La suite du batch, le mercredi : les bases des repas de jeudi à dimanche, cuites ce soir-là. */
export function loadMidweek(db: Db, date: IsoDate, now: LocalNow): MidweekBatch | null {
  const stored = isoWeekday(date) === WEDNESDAY ? liveWeek(db, mondayOf(date), now) : null;
  const items = stored?.batch.midweek?.items ?? [];
  if (!stored || items.length === 0) return null;
  const session = batchSession(db, stored, 0, "midweek");
  return {
    href: `/batch?w=${stored.weekStart}`, min: session.span.totalMin, span: session.span, running: progress(session), done: midweekDone(db, stored),
    names: [...session.orders].filter(([id]) => id.endsWith("#assemblage")).map(([, o]) => o.title),
    days: [...new Set(items.flatMap((m) => m.dates))].sort().map(weekdayName),
  };
}

function batchOf(db: Db, week: StoredWeek): { batch: BatchDay | null; cooked: boolean } {
  const { weekStart, shopping, batch } = week;
  const session = batchSession(db, week, 0);
  const { plan, span } = session;
  const tasks = plan.phases.flatMap((p) => p.tasks);
  const dishes = (batch.dishes ?? []).filter((d) => d.batch !== false && (!d.base || d.base.cookedG > 0));
  const idBySlug = new Map(listRecipes(db).map((r) => [r.slug, r.id]));
  const marked = cookedDays(db, weekStart);
  const skipped = new Set(shopping.notCooked ?? []);
  const move = movedBatch(db, weekStart);
  const cooked = batchDone(db, weekStart)
    || (dishes.length > 0 && dishes.every((d) => { const id = idBySlug.get(d.slug) ?? -1; return marked.has(cookedKey(id, "batch")) || skipped.has(id); }));
  return {
    cooked,
    batch: tasks.length
      ? {
          href: `/batch?w=${weekStart}`, min: span.totalMin, span, dishes: dishes.length - dishes.filter((d) => skipped.has(idBySlug.get(d.slug) ?? -1)).length,
          starches: tasks.filter((t) => t.kind === "feculent").length, running: progress(session),
          done: cooked, ...(move ? { moved: { time: move.time, thaw: thawing(move).microwave }, takeOut: thawing(move).fridge } : {}),
        }
      : null,
  };
}
