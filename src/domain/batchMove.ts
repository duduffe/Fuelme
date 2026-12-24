import type { DayPlan } from "./dayPlan";
import { isRawProtein } from "./rawFood";
import type { Recipe } from "./recipe.schema";
import { dinnerBreak, freeSlot, ownSessions, STEP_RULES } from "./steps";
import { normalizeText } from "./text";
import { addDays, compareLocal, daysBetween, fromMinutes, isoWeekday, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";
import { BATCH_TIMES, shoppingMin, shoppingTimes } from "./weekNav";

/**
 * Batch pas fait le dimanche (« Un imprévu ? ») : il passe à un autre soir, la semaine ne change pas. D'ici là, seuls les
 * repas qui comptaient sur lui sont remplacés ; la viande crue qui ne tiendrait pas se congèle.
 */
export interface BatchMove {
  /** Semaine à cuisiner (son lundi). */
  week: IsoDate;
  date: IsoDate;
  time: HHMM;
  /** Viande et poisson partis au congélateur en attendant, et depuis quand. */
  frozen: Frozen[];
}
export interface Frozen { name: string; on: IsoDate }
export type BatchSlot = Pick<BatchMove, "date" | "time">;

export const BATCH_MOVE_RULES = {
  /** Un soir de semaine à la maison. */
  homeAt: "17:30" as HHMM,
  /** Tout est rangé à cette heure-là. */
  endBy: "23:00" as HHMM,
  /** Proposés d'un coup : aujourd'hui et les deux jours suivants ; moins de deux soirs assez longs, la suite de la semaine. */
  days: 3,
  /** Dernier soir possible, en jours après le lundi : passé jeudi, il n'y a plus assez de repas à cuisiner. */
  lastDay: 3,
  /** Viande et poisson crus : jours au frigo après l'achat (« 2 à 3 jours au réfrigérateur ») ; hachés, le lendemain. */
  rawDays: 3,
  mincedDays: 1,
  /** Si près du dîner, il commence après. */
  beforeDinnerMin: 45,
} as const;

/** Ce repas a-t-il besoin du batch : cuit d'avance, ou fait avec une base ? Le féculent d'une cuisson du jour cuit avec elle. */
export const needsBatch = (r: Pick<Recipe, "batch_cooking" | "sos_kind"> & { ingredients: readonly { base?: string | null }[] }): boolean =>
  !r.sos_kind && (r.batch_cooking !== false || r.ingredients.some((i) => !!i.base));

/** Ce repas tombe-t-il avant le batch déplacé ? */
export const waitsForBatch = (m: Pick<BatchMove, "date"> | null, r: Parameters<typeof needsBatch>[0], date: IsoDate): boolean => !!m && date <= m.date && needsBatch(r);

/** La viande et le poisson crus de ce batch : achetés quand, déjà congelés, ou ressortis pour quel jour. */
export interface RawStock {
  names: readonly string[];
  boughtOn: IsoDate;
  frozen: readonly Frozen[];
  thawedFor: IsoDate | null;
}

const isMinced = (name: string) => /\bhache[es]*\b/.test(normalizeText(name));

/** Ce qui se congèle maintenant pour tenir jusqu'à ce jour-là ; `null` : c'est trop tard. */
export function toFreezeUntil(raw: RawStock, date: IsoDate, today: IsoDate): string[] | null {
  const out: string[] = [];
  for (const name of raw.names) {
    if (raw.frozen.some((f) => f.name === name)) {
      // Décongelé, il se cuit le jour prévu ou le lendemain, et ne se recongèle pas.
      if (raw.thawedFor !== null && date > addDays(raw.thawedFor, 1)) return null;
      continue;
    }
    if (daysBetween(raw.boughtOn, date) <= (isMinced(name) ? BATCH_MOVE_RULES.mincedDays : BATCH_MOVE_RULES.rawDays)) continue;
    if (daysBetween(raw.boughtOn, today) > BATCH_MOVE_RULES.rawDays) return null;
    if (date > today) out.push(name);
  }
  return out;
}

/** Viande hachée restée crue plus d'un jour : la date du paquet décide, avant de la cuire comme de la congeler. */
export const toCheck = (raw: RawStock, today: IsoDate): string[] =>
  raw.names.filter((name) => isMinced(name) && !raw.frozen.some((f) => f.name === name) && daysBetween(raw.boughtOn, today) > BATCH_MOVE_RULES.mincedDays);

/** Congelé la veille du batch, il n'a pas le temps de décongeler au frigo : il passe au micro-ondes. */
export function thawing(m: Pick<BatchMove, "date" | "frozen">): { fridge: string[]; microwave: string[] } {
  const slow = (f: Frozen) => daysBetween(f.on, m.date) >= 2;
  return { fridge: m.frozen.filter(slow).map((f) => f.name), microwave: m.frozen.filter((f) => !slow(f)).map((f) => f.name) };
}

/** Tout de suite, ou après le dîner s'il est presque l'heure de manger. */
function soonest(plan: DayPlan, time: HHMM): HHMM {
  const now = Math.ceil((toMinutes(time) + 1) / 5) * 5;
  const dinner = toMinutes(plan.intakes.find((i) => i.kind === "diner")?.time ?? "00:00");
  const after = dinner + STEP_RULES.prepAfterDinnerMin;
  return fromMinutes(now >= dinner - BATCH_MOVE_RULES.beforeDinnerMin && now < after ? after : now);
}

/** Courses pas faites : ce qu'il faut attendre avant de cuisiner. Le week-end, leur retour ; en semaine, elles prennent la soirée. */
export function afterShopping(now: LocalNow): LocalNow {
  const weekend = (d: IsoDate) => isoWeekday(d) >= 6;
  const inTime = now.time <= (weekend(now.date) ? [...shoppingTimes(now.date)].sort().at(-1)! : BATCH_MOVE_RULES.homeAt);
  const date = inTime ? now.date : addDays(now.date, 1);
  return { date, time: weekend(date) ? fromMinutes(toMinutes(inTime ? now.time : shoppingTimes(date)[0]!) + shoppingMin(date)) : "23:59" };
}

/**
 * Autres moments pour ce batch, à partir de `from` : le dimanche, sinon le soir en rentrant, et tout de suite si ces
 * heures-là sont passées ; jamais sur une séance, ni au moment déjà prévu (`planned`), ni trop tard pour la viande.
 */
export function batchSlots({ week, plans, min, from, homeAt, planned, raw }: { week: IsoDate; plans: readonly DayPlan[]; min: number; from: LocalNow; homeAt: HHMM; planned: BatchSlot; raw: RawStock }): BatchSlot[] {
  const sunday = addDays(week, -1);
  const fits = (plan: DayPlan, time: HHMM) => {
    const pause = dinnerBreak(plan, time, min);
    return toMinutes(time) + min + (pause ? pause.to - pause.from : 0) <= toMinutes(BATCH_MOVE_RULES.endBy) && freeSlot(time, min, ownSessions(plan));
  };
  return plans.filter((p) => !p.isTravelDay && p.date >= sunday && p.date <= addDays(week, BATCH_MOVE_RULES.lastDay) && toFreezeUntil(raw, p.date, from.date) !== null).flatMap((plan) => {
    const { date } = plan;
    const usual = date === sunday ? [...BATCH_TIMES].sort() : [plan.isOfficeDay ? homeAt : BATCH_MOVE_RULES.homeAt];
    const soon = date === from.date && from.time >= usual.at(-1)! ? [soonest(plan, from.time)] : [];
    return [...usual, ...soon]
      .filter((time) => compareLocal({ date, time }, from) > 0 && !(date === planned.date && time === planned.time) && fits(plan, time))
      .map((time) => ({ date, time }));
  });
}

/** Viande et poisson crus d'une liste d'ingrédients, chacun une fois. */
export const rawNames = (ingredients: readonly { name: string }[]): string[] => [...new Set(ingredients.map((i) => i.name))].filter(isRawProtein);
