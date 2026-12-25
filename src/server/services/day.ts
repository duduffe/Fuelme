import { and, eq } from "drizzle-orm";
import { starchPortionG } from "@/domain/starchPortion";
import { intakeLogKeys, type DayPlan } from "@/domain/dayPlan";
import { loggedSize, nextExtraKey, offPlanAdvice, SKIPPED, type LoggedSize, type OffPlanAdvice, type OffPlanSize } from "@/domain/offPlan";
import { occurrenceWeight } from "@/domain/shopping";
import { addDays, compareLocal, type HHMM, type IsoDate, type LocalNow } from "@/domain/time";
import type { MealSlot, MovementStatus, SessionTiming } from "@/domain/types";
import type { Db } from "../db/client";
import type { WorkMode } from "@/domain/workMode";
import type { CommuteMode } from "@/domain/constants";
import { dayOverrides, mealLogs, workoutOverrides, workouts, type DinnerOut } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { listWorkoutsBetween } from "../db/workouts";
import { loadPresence } from "../partner";
import { loadDayPlan } from "../plan";
import { toLocalNow } from "../clock";
import { athleteRecipesForDate, loadMealPlan } from "./menu";
import { setMealUses } from "./fridge";
import { syncMealFridge } from "./fridgeSync";

export type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const OK: Result = { ok: true };

function workoutRow(db: Db, id: number) {
  return db.select().from(workouts).where(eq(workouts.id, id)).get();
}

function upsertWorkoutOverride(db: Db, workoutId: number, set: Partial<typeof workoutOverrides.$inferInsert>) {
  db.insert(workoutOverrides)
    .values({ workoutId, ...set })
    .onConflictDoUpdate({ target: workoutOverrides.workoutId, set: { ...set, updatedAt: new Date().toISOString() } })
    .run();
}

/** Zapper une séance prévue aujourd'hui ou demain (jamais une activité déjà réalisée). */
export function zapWorkout(db: Db, workoutId: number, now: LocalNow): Result {
  const w = workoutRow(db, workoutId);
  if (!w) return fail("Séance introuvable");
  if (w.status === "completed") return fail("Séance déjà réalisée");
  if (w.date !== now.date && w.date !== addDays(now.date, 1)) return fail("Seules les séances d'aujourd'hui ou de demain peuvent être zappées");
  const existing = db.select().from(workoutOverrides).where(eq(workoutOverrides.workoutId, workoutId)).get();
  // Un second zap ne doit jamais déplacer l'heure du zap (règle J-1 des 19h00).
  if (existing?.skippedAt) return fail("Séance déjà zappée");
  upsertWorkoutOverride(db, workoutId, { skippedAt: `${now.date}T${now.time}` });
  return OK;
}

export function unzapWorkout(db: Db, workoutId: number): Result {
  if (!workoutRow(db, workoutId)) return fail("Séance introuvable");
  upsertWorkoutOverride(db, workoutId, { skippedAt: null });
  return OK;
}

/** « Un imprévu ? » : la séance se fait à une autre heure, aujourd'hui ou demain. */
export function moveWorkout(db: Db, workoutId: number, time: HHMM, now: LocalNow): Result {
  const w = workoutRow(db, workoutId);
  if (!w) return fail("Séance introuvable");
  if (w.status === "completed") return fail("Séance déjà réalisée");
  if (w.date !== now.date && w.date !== addDays(now.date, 1)) return fail("Seules les séances d'aujourd'hui ou de demain peuvent changer d'heure");
  if (compareLocal({ date: w.date, time }, now) <= 0) return fail("Cette heure est déjà passée");
  upsertWorkoutOverride(db, workoutId, { startTime: time, skippedAt: null });
  return OK;
}

/** Version facile (`true`), ou séance gardée complète par choix (`false`). */
export function setEasy(db: Db, workoutId: number, easy: boolean): Result {
  const w = workoutRow(db, workoutId);
  if (!w) return fail("Séance introuvable");
  if (w.status === "completed") return fail("Séance déjà réalisée");
  upsertWorkoutOverride(db, workoutId, { easy });
  return OK;
}

/** Version facile déjà choisie, ou refusée ; `null` : rien n'a encore été décidé pour cette séance. */
export const easyChoice = (db: Db, workoutId: number): boolean | null =>
  db.select().from(workoutOverrides).where(eq(workoutOverrides.workoutId, workoutId)).get()?.easy ?? null;

/** Moment présumé (Matin / Midi / Soir) d'une séance planifiée sans heure. */
export function setWorkoutTiming(db: Db, workoutId: number, timing: SessionTiming | null): Result {
  const w = workoutRow(db, workoutId);
  if (!w) return fail("Séance introuvable");
  if (w.startTime !== null) return fail("Cette séance a déjà une heure");
  upsertWorkoutOverride(db, workoutId, { timing });
  return OK;
}

function upsertDay(db: Db, date: IsoDate, set: Partial<typeof dayOverrides.$inferInsert>) {
  db.insert(dayOverrides)
    .values({ date, ...set })
    .onConflictDoUpdate({ target: dayOverrides.date, set: { ...set, updatedAt: new Date().toISOString() } })
    .run();
}

/** Bascule manuelle Bureau / Télétravail / Déplacement (`null` = automatique). */
export const setWorkMode = (db: Db, date: IsoDate, mode: WorkMode | null): Result =>
  (upsertDay(db, date, { workMode: mode, isOfficeDay: mode === null ? null : mode === "office" }), OK);
/** Bascule 1 tap Vélotaf / Voiture (`null` = transport par défaut du jour). */
export const setCommuteMode = (db: Db, date: IsoDate, mode: CommuteMode | null): Result => (upsertDay(db, date, { commuteMode: mode }), OK);
export const setOfficeDay = (db: Db, date: IsoDate, isOffice: boolean | null): Result =>
  setWorkMode(db, date, isOffice === null ? null : isOffice ? "office" : "remote");
/** Heure réelle d'un repas ce jour-là (`null` : son heure habituelle). */
export function setMealTime(db: Db, date: IsoDate, slot: MealSlot, time: HHMM | null): Result {
  const times = { ...(db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get()?.mealTimes ?? {}) };
  if (time) times[slot] = time;
  else delete times[slot];
  upsertDay(db, date, { mealTimes: Object.keys(times).length ? times : null });
  return OK;
}
export const setBadNight = (db: Db, date: IsoDate, bad: boolean): Result => (upsertDay(db, date, { badNight: bad }), OK);
export const setDinnerOut = (db: Db, date: IsoDate, dinnerOut: DinnerOut | null): Result => (upsertDay(db, date, { dinnerOut }), OK);
export const dinnerOutOn = (db: Db, date: IsoDate): DinnerOut | null => db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get()?.dinnerOut ?? null;
export const setMovementStatus = (db: Db, date: IsoDate, status: MovementStatus): Result => (upsertDay(db, date, { movementStatus: status }), OK);

export const MEAL_LOG_STATUSES = ["valide", "portion_plus", "portion_moins", "hors_plan"] as const;
export type MealLogStatus = (typeof MEAL_LOG_STATUSES)[number];

/** La table était mise sans elle : le conjoint ou les enfants ont mangé le plat. Pas un soir où toute la famille est au resto. */
function familyAte(db: Db, date: IsoDate, slot: string): boolean {
  if (slot !== "dejeuner" && slot !== "diner") return false;
  if (slot === "diner" && dinnerOutOn(db, date)?.who === "famille") return false;
  return occurrenceWeight(getSetting(db, "household"), date, slot, loadPresence(db, date)[slot].present, false) > 0;
}

/** Validation 1-tap : fige la cible affichée au moment du tap (snapshot). */
export function logMeal(db: Db, date: IsoDate, slot: string, status: MealLogStatus, now: LocalNow, offPlan: LoggedSize = "normal"): Result {
  const plan = loadMealPlan(db, date, now);
  // `slot` = clé de journal (« shaker », « shaker#2 »…) : une ligne par prise, même type répété.
  const intake = plan.intakes[intakeLogKeys(plan.intakes).indexOf(slot)];
  if (!intake) return fail("Prise introuvable pour ce jour");
  const recipe = athleteRecipesForDate(db, date)[intake.kind as MealSlot];
  const recipeId = recipe?.id ?? null;
  // Les macros et le féculent sont figés : modifier la recette ne réécrit pas l'EA passée.
  const snapshot = {
    time: intake.time, protein: intake.protein, carbsG: intake.carbsG,
    // Plat complet : pas de féculent Lego (glucides dans les macros de la recette).
    starch: recipe?.starch_included || !intake.starch ? null : { ...intake.starch, portionG: starchPortionG(intake.starch.value, recipe?.lego.starch_options[0]) }, lowFat: intake.lowFat,
    recipeTitle: recipe?.title ?? null, macros: recipe?.macros_athlete ?? null, starchType: recipe?.lego.starch_options[0] ?? null,
    // Huile et noix demandées à ce repas : comptées dans l'apport (EA), puisque les messages et l'accueil les donnent.
    oilG: intake.fat?.fatG ?? 0,
    ...(intake.added ? { addedKcal: intake.added.kcal } : {}),
    ...(status === "hors_plan" ? { offPlan } : {}),
  };
  db.insert(mealLogs)
    .values({ date, slot, status, snapshot, recipeId })
    .onConflictDoUpdate({ target: [mealLogs.date, mealLogs.slot], set: { status, snapshot, recipeId, updatedAt: new Date().toISOString() } })
    .run();
  // « Mon frigo » : la prise en sort. « Autre chose » n'y prend rien, sauf le plat si la famille l'a mangé.
  syncMealFridge(db, { date, key: slot, recipeId }, now, status !== "hors_plan" ? "tout" : familyAte(db, date, slot) ? "plat" : "rien");
  return OK;
}

/** Extra pris en dehors des repas (apéro, goûter de fête) : noté en plus, sans toucher aux prises du plan. */
export function logExtra(db: Db, date: IsoDate, size: OffPlanSize, now: LocalNow): Result {
  const key = nextExtraKey(mealLogsFor(db, date).keys());
  if (!key) return fail("Déjà 9 extras notés ce jour-là");
  db.insert(mealLogs).values({ date, slot: key, status: "hors_plan", snapshot: { time: date === now.date ? now.time : null, macros: null, starch: null, offPlan: size } }).run();
  return OK;
}

export interface OffPlanLog {
  key: string;
  size: LoggedSize;
  /** Heure de la prise ; `null` pour un extra noté après coup. */
  time: string | null;
}

/** Écarts notés un jour donné : repas remplacés et extras. */
export function offPlanLogs(db: Db, date: IsoDate): OffPlanLog[] {
  return db.select().from(mealLogs).where(and(eq(mealLogs.date, date), eq(mealLogs.status, "hors_plan"))).orderBy(mealLogs.id).all().map((l) => {
    const snap = l.snapshot as { time?: string | null; offPlan?: unknown };
    return { key: l.slot, size: loggedSize(snap.offPlan), time: snap.time ?? null };
  });
}

/** Quoi manger après cet écart (aujourd'hui seulement) ; `null` pour un petit-déjeuner pas pris, déjà réparti sur la suite. */
export function adviceAfter(db: Db, log: OffPlanLog, now: LocalNow, plan: DayPlan = loadDayPlan(db, now.date, now)): OffPlanAdvice | null {
  if (log.size === SKIPPED) return null;
  const breakfast = loadDayPlan(db, addDays(now.date, 1), now).intakes.find((i) => i.kind === "petit_dejeuner");
  return offPlanAdvice({ plan, size: log.size, time: log.time ?? now.time, logged: new Set(mealLogsFor(db, now.date).keys()), tomorrowBreakfast: breakfast?.time ?? null });
}

export function clearMealLog(db: Db, date: IsoDate, slot: string): Result {
  db.delete(mealLogs).where(and(eq(mealLogs.date, date), eq(mealLogs.slot, slot))).run();
  setMealUses(db, date, slot, []);
  // Jour déjà sorti du frigo : la prise redevient prévue, donc mangée, et sera recomptée.
  const settled = getSetting(db, "fridge_settled");
  if (settled && date <= settled) setSetting(db, "fridge_settled", addDays(date, -1));
  return OK;
}

export function mealLogsFor(db: Db, date: IsoDate): Map<string, MealLogStatus> {
  return new Map(db.select().from(mealLogs).where(eq(mealLogs.date, date)).all().map((l) => [l.slot, l.status]));
}

/**
 * Heure locale (HH:MM) à laquelle chaque prise a été cochée, si elle l'a été ce jour-là (une prise
 * cochée après coup, un autre jour, n'a pas d'heure parlante).
 */
export function mealLogTimesFor(db: Db, date: IsoDate, timeZone: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of db.select().from(mealLogs).where(eq(mealLogs.date, date)).all()) {
    const at = toLocalNow(new Date(l.updatedAt), timeZone);
    if (at.date === date) out.set(l.slot, at.time);
  }
  return out;
}

/** Séances d'un jour, avec leur id SQLite (pour les boutons Zapper / Matin-Midi-Soir). */
export const workoutsOn = (db: Db, date: IsoDate) => listWorkoutsBetween(db, date, date);
