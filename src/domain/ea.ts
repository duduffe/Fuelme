import { EA_RULES, STARCH_INFO } from "./constants";
import type { Starch } from "./shopping";
import { addDays, type IsoDate } from "./time";
import type { MealSlot } from "./types";

export type IntakeKindForEa = keyof typeof EA_RULES.defaultKcal;
export type LogStatus = keyof typeof EA_RULES.portionFactor;

export interface LoggedIntake {
  kind: IntakeKindForEa;
  status: LogStatus;
  /** Macros de la part athlète de la recette planifiée (hors féculents Lego), si connue. */
  macros: { protein_g: number; carbs_g: number; fat_g: number; kcal?: number } | null;
  starch: Starch | null;
  starchCookedG: number;
}

/** Apport estimé d'une prise validée (kcal). « Hors-plan » ou sans recette → estimation forfaitaire. */
export function intakeKcal(i: LoggedIntake): { kcal: number; estimated: boolean } {
  const factor = EA_RULES.portionFactor[i.status];
  if (i.status === "hors_plan") return { kcal: EA_RULES.defaultKcal[i.kind], estimated: true };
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
  exercise: readonly { kcal: number | null; durationMin: number }[];
}

export interface EaDay {
  date: IsoDate;
  intakeKcal: number;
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
  const intake = d.logged.reduce((s, i) => s + intakeKcal(i).kcal, 0);
  const exercise = Math.round(d.exercise.reduce((s, e) => s + (e.kcal ?? e.durationMin * EA_RULES.kcalPerMinFallback), 0));
  const mains = new Set(d.logged.map((l) => l.kind).filter((k) => MAIN.includes(k as MealSlot)));
  const complete = mains.size >= EA_RULES.minLoggedMeals;
  return { date: d.date, intakeKcal: intake, exerciseKcal: exercise, ea: complete ? Math.round(((intake - exercise) / ffmKg) * 10) / 10 : null };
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
      .map((date) => byDate.get(date) ?? { date, intakeKcal: 0, exerciseKcal: 0, ea: null });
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
