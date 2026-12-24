import { EA_RULES, STARCH_INFO } from "./constants";
import { fuelingBlocks, sessionKcalPerMin } from "./dayPlan";
import type { LoggedSize } from "./offPlan";
import { evaluateSessions } from "./sessions";
import type { Starch } from "./shopping";
import { addDays, type IsoDate } from "./time";
import type { MealSlot, Workout } from "./types";

export type IntakeKindForEa = keyof typeof EA_RULES.defaultKcal;
export type LogStatus = keyof typeof EA_RULES.portionFactor;

export interface LoggedIntake {
  kind: IntakeKindForEa;
  status: LogStatus;
  /** Macros de la part athlète de la recette planifiée (hors féculents Lego), si connue. */
  macros: { protein_g: number; carbs_g: number; fat_g: number; kcal?: number } | null;
  starch: Starch | null;
  starchCookedG: number;
  /** Tampon / shaker : protéines et glucides figés à la validation. */
  effort?: { protein_g: number; carbs_g: number } | null;
  /** Huile crue conseillée ce repas-là (g de lipides), figée à la validation. */
  oilG?: number;
  /** « Autre chose que prévu » : taille notée (absente sur les anciens journaux : normale). */
  offPlan?: LoggedSize;
  /** Ajout au repas (part du petit-déjeuner pas pris), figé à la validation. */
  addedKcal?: number;
}

/** kcal de l'huile crue conseillée d'une prise validée (rien sur un « Hors-plan » : forfait). */
export function oilKcal(i: LoggedIntake): number {
  if (i.status === "hors_plan" || !i.oilG) return 0;
  return Math.round(9 * i.oilG * EA_RULES.portionFactor[i.status]);
}

/** Apport estimé d'une prise validée (kcal). « Hors-plan » ou sans recette → estimation forfaitaire. */
export function intakeKcal(i: LoggedIntake): { kcal: number; estimated: boolean } {
  const factor = EA_RULES.portionFactor[i.status];
  if (i.status === "hors_plan") return { kcal: Math.round(EA_RULES.defaultKcal[i.kind] * EA_RULES.offPlanFactor[i.offPlan ?? "normal"]), estimated: true };
  if ((i.kind === "tampon" || i.kind === "tampon_seance" || i.kind === "shaker") && i.effort && !i.macros)
    return { kcal: Math.round(4 * (i.effort.protein_g + i.effort.carbs_g) * factor), estimated: false };
  if (!i.macros) {
    const starch = i.starch ? (i.starchCookedG * STARCH_INFO[i.starch].kcalPer100Cooked) / 100 : 0;
    return { kcal: Math.round((EA_RULES.defaultKcal[i.kind] + starch) * factor), estimated: true };
  }
  const base = i.macros.kcal ?? 4 * i.macros.protein_g + 4 * i.macros.carbs_g + 9 * i.macros.fat_g;
  const starch = i.starch ? (i.starchCookedG * STARCH_INFO[i.starch].kcalPer100Cooked) / 100 : 0;
  return { kcal: Math.round((base + starch) * factor), estimated: false };
}

export interface EaDayInput {
  date: IsoDate;
  logged: readonly LoggedIntake[];
  /** Dépense des activités réalisées (vélotaf, musculation et mouvement compris). */
  exercise: readonly { kcal: number | null; durationMin: number; discipline?: Workout["discipline"]; title?: string }[];
  /** Fueling intra-effort estimé des séances réalisées (voir `estimatedFueling`). */
  fueling?: readonly FuelingEstimate[];
}

export interface FuelingEstimate {
  workoutId: string;
  title: string;
  carbsG: number;
  kcal: number;
  /** Vélo / HT d'un enchaînement vélo → natation : remplacé par le pont liquide s'il est validé. */
  chained: boolean;
}

/**
 * Fueling intra-effort estimé (40 g/h, bas de la fourchette) des séances cardio RÉALISÉES où un
 * fueling est prévu : cardio > 60 min, cardio intense ≥ 45 min, ou vélo / HT enchaîné avec une
 * natation. Rien pour la musculation, le vélotaf, le mouvement, les séances faciles ≤ 60 min.
 */
export function estimatedFueling(workouts: readonly Workout[], isOfficeDay: boolean): FuelingEstimate[] {
  const evals = evaluateSessions(workouts.filter((w) => w.status === "completed"), isOfficeDay);
  return fuelingBlocks(evals, isOfficeDay).map((b) => {
    const carbsG = Math.round((b.durationMin / 60) * EA_RULES.fuelingCarbsPerHour);
    return { workoutId: b.workoutIds[0] ?? b.id, title: b.title, carbsG, kcal: carbsG * 4, chained: b.chained };
  });
}

/** kcal de fueling estimé retenues pour la journée (pont validé → pas de double comptage). */
export function fuelingKcal(fueling: readonly FuelingEstimate[], logged: readonly LoggedIntake[]): number {
  const bridgeLogged = logged.some((l) => l.kind === "pont");
  return fueling.filter((f) => !(f.chained && bridgeLogged)).reduce((s, f) => s + f.kcal, 0);
}

export interface EaDay {
  date: IsoDate;
  intakeKcal: number;
  /** Dont fueling intra-effort estimé. */
  fuelingKcal: number;
  /** Dont huile crue conseillée des déjeuners / dîners validés. */
  oilKcal: number;
  exerciseKcal: number;
  /** kcal / kg masse maigre ; `null` si la journée est incomplète (moins de 3 prises validées). */
  ea: number | null;
}

export type EaStatus = "basse" | "moderee" | "optimale" | "insuffisant";

export interface EaTrend {
  days: EaDay[];
  average: number | null;
  previousAverage: number | null;
  status: EaStatus;
  completeDays: number;
}

const MAIN: readonly MealSlot[] = ["petit_dejeuner", "dejeuner", "collation", "diner"];

export function eaForDay(d: EaDayInput, ffmKg: number): EaDay {
  const fueling = fuelingKcal(d.fueling ?? [], d.logged);
  const oil = d.logged.reduce((s, i) => s + oilKcal(i), 0);
  const added = d.logged.reduce((s, i) => s + (i.status === "hors_plan" ? 0 : (i.addedKcal ?? 0)), 0);
  const intake = d.logged.reduce((s, i) => s + intakeKcal(i).kcal, 0) + fueling + oil + added;
  const exercise = Math.round(d.exercise.reduce((s, e) => s + (e.kcal ?? e.durationMin * (e.discipline ? sessionKcalPerMin({ discipline: e.discipline, title: e.title ?? "" }) : EA_RULES.kcalPerMinFallback)), 0));
  const mains = new Set(d.logged.map((l) => l.kind).filter((k) => MAIN.includes(k as MealSlot)));
  const complete = mains.size >= EA_RULES.minLoggedMeals;
  return { date: d.date, intakeKcal: intake, fuelingKcal: fueling, oilKcal: oil, exerciseKcal: exercise, ea: complete ? Math.round(((intake - exercise) / ffmKg) * 10) / 10 : null };
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

export function eaStatus(average: number | null, completeDays: number): EaStatus {
  if (average === null || completeDays < EA_RULES.minCompleteDays) return "insuffisant";
  if (average < EA_RULES.lowBelow) return "basse";
  if (average < EA_RULES.optimalFrom) return "moderee";
  return "optimale";
}

/**
 * Tendance EA sur les 7 jours se terminant `endDate` (veille conseillée : journée close),
 * comparée aux 7 jours précédents. `inputs` peut couvrir 14 jours.
 */
export function eaTrend(inputs: readonly EaDayInput[], endDate: IsoDate, ffmKg: number): EaTrend {
  const byDate = new Map(inputs.map((d) => [d.date, eaForDay(d, ffmKg)]));
  const range = (from: number) =>
    Array.from({ length: EA_RULES.windowDays }, (_, i) => addDays(endDate, from - i))
      .reverse()
      .map((date) => byDate.get(date) ?? { date, intakeKcal: 0, fuelingKcal: 0, oilKcal: 0, exerciseKcal: 0, ea: null });
  const days = range(0);
  const prev = range(-EA_RULES.windowDays);
  const complete = days.map((d) => d.ea).filter((x): x is number => x !== null);
  const prevComplete = prev.map((d) => d.ea).filter((x): x is number => x !== null);
  const average = avg(complete);
  return {
    days,
    average,
    previousAverage: prevComplete.length >= EA_RULES.minCompleteDays ? avg(prevComplete) : null,
    status: eaStatus(average, complete.length),
    completeDays: complete.length,
  };
}
