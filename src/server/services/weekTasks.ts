import { itemLine, leftToBuy, toFreeze, type ShoppingGroup } from "@/domain/shopping";
import { oneWay, type BatchDay, type ShoppingTrip } from "@/domain/steps";
import { addDays, isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import { weekToPrepare } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { isVacation, isVacationWeek } from "../vacations";
import { cookedDays, cookedKey } from "./cooked";
import { markCooked, shoppingClosed } from "./fridgeSync";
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
const SUNDAY = 7;

/** Semaine préparée ce jour-là ; `null` en semaine, sauf au retour de vacances qui ont pris le week-end des courses. */
function weekOfTasks(db: Db, date: IsoDate): IsoDate | null {
  const week = weekToPrepare(date);
  if (isoWeekday(date) < SATURDAY && !(isVacation(db, addDays(date, -1)) && isVacation(db, addDays(week, -2)) && isVacation(db, addDays(week, -1)))) return null;
  return isVacationWeek(db, week) ? null : week;
}

export function loadWeekTasks(db: Db, date: IsoDate, now: LocalNow): WeekTasks | null {
  const week = weekOfTasks(db, date);
  const stored = week && liveWeek(db, week, now);
  if (!week || !stored || !weekProgress(stored).hasMenu) return null;
  const { trip, bought } = tripOf(stored, shoppingClosed(db, week));
  const { batch, cooked } = batchOf(db, stored);
  const saturday = isoWeekday(date) === SATURDAY;
  return {
    week,
    // Le samedi, les courses restent dans la journée une fois faites ; ensuite, elles ne reviennent que si elles restent à faire.
    trip: saturday || !bought ? trip : null,
    batch: isoWeekday(date) === SUNDAY ? batch : null,
    done: { courses: bought, batch: cooked },
  };
}

/** Au-delà de cette quantité (g ou ml), le placard se vérifie avec sa mesure ; en dessous, une cuillère suffit. */
const PANTRY_QUANTITY_FROM = 50;

function tripOf({ weekStart, shopping }: StoredWeek, closed: boolean): { trip: ShoppingTrip | null; bought: boolean } {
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
      freeze: toFreeze(shopping.groups),
    },
  };
}

function batchOf(db: Db, { weekStart, shopping, batch }: StoredWeek): { batch: BatchDay | null; cooked: boolean } {
  const tasks = batch.phases.flatMap((p) => p.tasks);
  const dishes = (batch.dishes ?? []).filter((d) => d.batch !== false && (!d.base || d.base.cookedG > 0));
  const idBySlug = new Map(listRecipes(db).map((r) => [r.slug, r.id]));
  const marked = cookedDays(db, weekStart);
  const skipped = new Set(shopping.notCooked ?? []);
  const cooked = (getSetting(db, "batch_done_week") ?? "") >= weekStart
    || (dishes.length > 0 && dishes.every((d) => { const id = idBySlug.get(d.slug) ?? -1; return marked.has(cookedKey(id, "batch")) || skipped.has(id); }));
  return {
    cooked,
    batch: tasks.length ? { href: `/batch?w=${weekStart}`, min: batch.totalMin, dishes: dishes.length, starches: tasks.filter((t) => t.kind === "feculent").length } : null,
  };
}

/** « Tout est cuisiné » : plats et bases du dimanche entrent dans « Mon frigo » ; le déroulé est refermé. */
export function finishBatch(db: Db, week: IsoDate, now: LocalNow): void {
  markCooked(db, week, "all", now);
  if ((getSetting(db, "batch_done_week") ?? "") < week) setSetting(db, "batch_done_week", week);
}
