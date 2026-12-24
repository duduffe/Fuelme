import { afterShopping, BATCH_MOVE_RULES, batchSlots, rawNames, thawing, toCheck, toFreezeUntil, type BatchSlot, type Frozen, type RawStock } from "@/domain/batchMove";
import { EVENING_RULES } from "@/domain/evening";
import { formatQuantity } from "@/domain/shopping";
import { batchTime, STEP_RULES } from "@/domain/steps";
import { de } from "@/domain/text";
import { addDays, clock, compareLocal, daysBetween, weekdayName, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { WEEK_RHYTHM, weekSteps, weekToPrepare } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { isVacation, isVacationWeek } from "../vacations";
import { batchSession } from "./batchRun";
import { batchDay, batchDone, movedBatch, shoppingClosed } from "./batchState";
import { midweekDone } from "./fridgeSync";
import { liveWeek, refreshWeek, weekProgress, type StoredWeek } from "./menu";
import { listRecipes } from "./recipes";
import { repairWeek, type Repair } from "./repair";

/** Le batch pas encore fait : sa semaine, si son heure est passée, et les autres moments possibles. */
export interface PendingBatch {
  week: IsoDate;
  late: boolean;
  slots: BatchSlot[];
  raw: RawStock;
  bought: boolean;
}

/** `null` : rien à replacer (déjà fait, vacances, menu vide), ou trop tard dans la semaine. */
export function pendingBatch(db: Db, now: LocalNow): PendingBatch | null {
  const week = weekToPrepare(now.date);
  const lastDay = addDays(week, BATCH_MOVE_RULES.lastDay);
  if (now.date > lastDay || batchDone(db, week) || isVacationWeek(db, week)) return null;
  const stored = liveWeek(db, week, now);
  const min = stored ? batchSession(db, stored, 0).span.totalMin : 0;
  if (!stored || min === 0) return null;
  const moved = movedBatch(db, week);
  const sunday = addDays(week, -1);
  const planned = moved ?? { date: sunday, time: batchTime(loadDayPlan(db, sunday, now), { min }) };
  const bought = shoppingClosed(db, week) || weekProgress(stored).toBuy === 0;
  const from = bought ? now : afterShopping(now);
  // Mis au frigo la veille au soir, ce qui était congelé ne l'est plus.
  const out = moved && thawing(moved).fridge.length > 0 && compareLocal({ date: addDays(moved.date, -1), time: STEP_RULES.prepAt }, now) <= 0;
  const raw: RawStock = {
    names: [...rawGrams(db, stored).keys()], boughtOn: bought ? addDays(week, -WEEK_RHYTHM.shopping.daysBefore) : from.date,
    frozen: moved?.frozen ?? [], thawedFor: out ? moved.date : null,
  };
  const homeAt = { ...EVENING_RULES, ...getSetting(db, "evening_kitchen") }.officeHomeAt;
  const slots = (first: number, last: number) => {
    const dates = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => addDays(now.date, first + i)).filter((d) => !isVacation(db, d));
    return batchSlots({ week, plans: dates.map((d) => loadDayPlan(db, d, now)), min, from, homeAt, planned, raw });
  };
  const soon = slots(0, BATCH_MOVE_RULES.days - 1);
  // Un batch long ne tient pas un soir de bureau : s'il ne reste qu'un moment, ou aucun, le premier soir à la maison s'y ajoute.
  const later = soon.length > 1 ? [] : slots(BATCH_MOVE_RULES.days, daysBetween(now.date, lastDay));
  return { week, late: compareLocal(planned, now) < 0, slots: soon.length ? [...soon, ...later.slice(0, 1)] : later, raw, bought };
}

/** Viande et poisson crus à cuire au batch, en grammes. Ce qui vient du magasin de surgelés y reste. */
function rawGrams(db: Db, { batch }: StoredWeek, part: "batch" | "midweek" = "batch"): Map<string, number> {
  const surgeles = new Map(listRecipes(db).map((r) => [r.slug, new Set(r.ingredients.filter((i) => i.store === "picard").map((i) => i.name))]));
  const out = new Map<string, number>();
  for (const { slug, ingredients } of part === "batch" ? (batch.dishes ?? []).filter((d) => d.batch !== false) : (batch.midweek?.items ?? []))
    for (const name of rawNames(ingredients))
      if (!surgeles.get(slug)?.has(name)) out.set(name, (out.get(name) ?? 0) + ingredients.filter((i) => i.name === name && i.unit === "g").reduce((n, i) => n + i.quantity, 0));
  return out;
}

/** Un reste plus petit que ça n'est qu'un arrondi. */
const LEFT_MIN_G = 50;

export interface BatchMoved {
  repairs: Repair[];
  /** À congeler tout de suite : pour ce batch, et ce qui ne sera plus cuisiné cette semaine. */
  freeze: string[];
  leftover: string[];
  /** Viande hachée dont la date du paquet se regarde d'abord. */
  check: string[];
}

/** Le batch passe à ce moment-là : les repas d'ici là se passent de lui, et ce qui ne se garde pas cru se congèle. */
export function moveBatch(db: Db, now: LocalNow, { week, raw, bought }: PendingBatch, slot: BatchSlot): BatchMoved {
  const was = liveWeek(db, week, now)!;
  const before = rawGrams(db, was);
  const freeze = toFreezeUntil(raw, slot.date, now.date)!;
  // À partir du mercredi, il cuit aussi ce qui attendait le mini-batch, congelé depuis les courses.
  const midweek = slot.date >= (was.batch.midweek?.date ?? "9") ? [...rawGrams(db, was, "midweek").keys()] : [];
  const kept = new Map<string, Frozen>((raw.thawedFor === null ? raw.frozen : []).map((f) => [f.name, f]));
  for (const name of midweek) kept.set(name, { name, on: raw.boughtOn });
  for (const name of freeze) kept.set(name, { name, on: bought ? now.date : raw.boughtOn });
  const save = (frozen: Frozen[]) => setSetting(db, "batch_moved", { week, ...slot, frozen });
  save([...kept.values()]);
  const repairs = repairWeek(db, week, now, weekStart(now.date) === week ? now.date : week);
  const after = rawGrams(db, refreshWeek(db, week, now)!);
  // Ce que ce batch ne cuisine plus n'a pas à être décongelé pour lui.
  save([...kept.values()].filter((f) => after.has(f.name)));
  const left = ([name, g]: [string, number]) => g - (after.get(name) ?? 0);
  return {
    repairs, freeze: bought ? freeze.filter((name) => after.has(name)) : [], check: bought ? toCheck(raw, now.date) : [],
    leftover: bought ? [...before].filter((e) => left(e) > LEFT_MIN_G && !raw.frozen.some((f) => f.name === e[0])).map((e) => `${formatQuantity(left(e), "g")} ${de(e[0])}`) : [],
  };
}

/** « Je commence » un autre jour que prévu : c'est ce jour-là que le batch a lieu, et il ne sert que la suite. */
export function batchStartsToday(db: Db, week: IsoDate, now: LocalNow): void {
  const was = movedBatch(db, week);
  if (now.date < week || was?.date === now.date || batchDone(db, week)) return;
  setSetting(db, "batch_moved", { week, date: now.date, time: now.time, frozen: was?.frozen ?? [] });
  refreshWeek(db, week, now);
}

/** Son jour est passé sans qu'il soit noté : fait sans le téléphone, ou encore à replacer. */
export const batchUnsure = (db: Db, week: IsoDate, now: LocalNow): boolean =>
  now.date > batchDay(db, week) && !batchDone(db, week) && week === weekToPrepare(now.date) && !!pendingBatch(db, now)?.slots.length;

/** En-tête des pages Menu, Courses et Batch : les trois étapes de la semaine, et la suite. */
export const weekHeader = (db: Db, week: IsoDate, stored: StoredWeek | null, now: LocalNow) => {
  const left = stored?.batch.midweek && !midweekDone(db, stored) ? stored.batch.midweek.date : null;
  return weekSteps({ ...weekProgress(stored), batchDone: batchDone(db, week), moved: movedBatch(db, week), batchUnsure: batchUnsure(db, week, now), left }, week, now.date);
};

/** « aujourd'hui à 19 h 10 », « demain à 17 h 30 », « mardi à 19 h 10 ». */
export const slotLabel = (s: BatchSlot, today: IsoDate): string =>
  `${s.date === today ? "aujourd'hui" : s.date === addDays(today, 1) ? "demain" : weekdayName(s.date)} à ${clock(s.time)}`;
