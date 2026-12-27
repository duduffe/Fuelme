import { nextMaintenanceWeek, type GoalSetting } from "./goal";
import { addDays, weekStart, type IsoDate } from "./time";

/**
 * Plan de saison jusqu'au triathlon de 24 h (validé par l'Athlète le 24 décembre 2026) : un lancement de 14 jours, une
 * perte douce, puis plus de déficit pour la fin de prépa, la course et la récupération. Tout part de quatre dates,
 * modifiables dans Réglages → Objectif.
 */
export interface SeasonSetting {
  enabled: boolean;
  /** Premier jour du plan. */
  start: IsoDate;
  /** Premier jour du lancement. */
  launch: IsoDate;
  /** Dernier jour de déficit avant la course. */
  lossUntil: IsoDate;
  /** Départ de la course. */
  race: IsoDate;
}

export const DEFAULT_SEASON: SeasonSetting = { enabled: true, start: "2026-12-26", launch: "2027-01-04", lossUntil: "2027-03-28", race: "2027-05-22" };

export const SEASON_RULES = {
  launchDays: 14,
  /** Sport : l'objectif de la semaine monte après 4 semaines. */
  easyWeeks: 4,
  /** Affûtage : les 12 jours avant la course. */
  taperDays: 12,
  /** Récupération : 15 jours après le départ (la course de 24 h finit le lendemain). */
  recoveryDays: 15,
  /**
   * Lancement et semaine suivante : la balance perd surtout de l'eau. La pause « perte trop rapide » ne se déclenche
   * pas ; toutes les autres protections (plancher d'énergie, récupération, faim) restent actives.
   */
  waterDays: 21,
} as const;

export type SeasonPhaseId = "demarrage" | "lancement" | "perte" | "prepa" | "affutage" | "course" | "recuperation" | "reprise";

export interface SeasonPhase {
  id: SeasonPhaseId;
  label: string;
  from: IsoDate;
  /** Dernier jour, inclus ; `null` : sans fin prévue. */
  to: IsoDate | null;
  /** Cran de féculents en moins, de base (le point des 4 semaines peut en ajouter, 2 au plus en tout). */
  steps: 0 | 1;
  /** Aucun déficit pendant cette étape. */
  noDeficit: boolean;
  /** Repas libres par semaine (lundi → dimanche), dont un copieux au plus. */
  freeMeals: number;
  /** Jours de sport visés par semaine. */
  sportDays: number;
}

export function seasonPhases(s: SeasonSetting): SeasonPhase[] {
  const launchEnd = addDays(s.launch, SEASON_RULES.launchDays - 1);
  const easyEnd = addDays(s.launch, SEASON_RULES.easyWeeks * 7 - 1);
  const taper = addDays(s.race, -SEASON_RULES.taperDays);
  const raceEnd = addDays(s.race, 1);
  const recoveryEnd = addDays(s.race, SEASON_RULES.recoveryDays);
  const phases: SeasonPhase[] = [
    { id: "demarrage", label: "Mise en route", from: s.start, to: addDays(s.launch, -1), steps: 0, noDeficit: false, freeMeals: 2, sportDays: 4 },
    { id: "lancement", label: "Lancement", from: s.launch, to: launchEnd, steps: 1, noDeficit: false, freeMeals: 1, sportDays: 4 },
    { id: "perte", label: "Perte douce", from: addDays(launchEnd, 1), to: easyEnd, steps: 1, noDeficit: false, freeMeals: 2, sportDays: 4 },
    { id: "perte", label: "Perte douce", from: addDays(easyEnd, 1), to: s.lossUntil, steps: 1, noDeficit: false, freeMeals: 2, sportDays: 5 },
    { id: "prepa", label: "Prépa course, sans déficit", from: addDays(s.lossUntil, 1), to: addDays(taper, -1), steps: 0, noDeficit: true, freeMeals: 2, sportDays: 5 },
    { id: "affutage", label: "Affûtage, sans déficit", from: taper, to: addDays(s.race, -1), steps: 0, noDeficit: true, freeMeals: 2, sportDays: 3 },
    { id: "course", label: "Course", from: s.race, to: raceEnd, steps: 0, noDeficit: true, freeMeals: 2, sportDays: 2 },
    { id: "recuperation", label: "Récupération, sans déficit", from: addDays(raceEnd, 1), to: recoveryEnd, steps: 0, noDeficit: true, freeMeals: 2, sportDays: 2 },
    { id: "reprise", label: "Perte douce", from: addDays(recoveryEnd, 1), to: null, steps: 1, noDeficit: false, freeMeals: 2, sportDays: 4 },
  ];
  return phases.filter((p) => p.to === null || p.from <= p.to);
}

/** Étape en cours, `null` hors du plan (avant le début, ou plan désactivé). */
export const seasonPhaseOn = (s: SeasonSetting, date: IsoDate): SeasonPhase | null =>
  s.enabled ? (seasonPhases(s).find((p) => p.from <= date && (p.to === null || date <= p.to)) ?? null) : null;

/**
 * Objectif « m'affiner » compté depuis le vrai début du déficit : le lancement, puis la reprise après la course. Le point
 * des 4 semaines et les semaines d'entretien partent de ce lundi, sauf si la phase a été relancée plus tard à la main.
 * Sans cela, le point comparerait le lancement aux pesées des fêtes, et la reprise aux semaines sans déficit.
 */
export function seasonGoal(s: SeasonSetting, goal: GoalSetting, date: IsoDate): GoalSetting {
  if (!s.enabled) return goal;
  const from = date <= s.lossUntil ? s.launch : addDays(s.race, SEASON_RULES.recoveryDays + 1);
  const since = weekStart(from);
  return since > goal.since ? { ...goal, since } : goal;
}

/** Prochaine semaine d'entretien : si elle tombe après la fin de la perte (déjà sans déficit), la première de la reprise. */
export function nextSeasonMaintenance(s: SeasonSetting, goal: GoalSetting, date: IsoDate): IsoDate {
  const next = nextMaintenanceWeek(seasonGoal(s, goal, date).since, date);
  if (!s.enabled || date > s.lossUntil || next <= s.lossUntil) return next;
  const after = addDays(s.lossUntil, 1);
  return nextMaintenanceWeek(seasonGoal(s, goal, after).since, after);
}

/** Baisse de poids surtout due à l'eau (lancement et semaine suivante). */
export const waterLossOn = (s: SeasonSetting, date: IsoDate): boolean => s.enabled && date >= s.launch && date < addDays(s.launch, SEASON_RULES.waterDays);

/**
 * Premier jour où la balance montre la perte elle-même, et plus l'eau : après les 14 jours du lancement, ou à la reprise
 * qui suit la course. Aucune pesée plus ancienne ne sert à juger une « perte trop rapide ». `null` : pas de limite.
 */
export function steadyFrom(s: SeasonSetting, date: IsoDate): IsoDate | null {
  if (!s.enabled || date < s.launch) return null;
  const again = addDays(s.race, SEASON_RULES.recoveryDays + 1);
  return date >= again ? again : addDays(s.launch, SEASON_RULES.launchDays);
}

/** Dates cohérentes, sinon le message à afficher. */
export function validateSeason(s: SeasonSetting): string | null {
  if (s.start > s.launch) return "Plan : le lancement doit suivre le début";
  if (s.lossUntil < addDays(s.launch, SEASON_RULES.easyWeeks * 7)) return "Plan : la perte doit durer au moins 4 semaines après le lancement";
  if (s.lossUntil >= addDays(s.race, -SEASON_RULES.taperDays)) return "Plan : la perte doit s'arrêter au moins 13 jours avant la course";
  return null;
}

// --- Repas libres ----------------------------------------------------------------------------

export interface FreeMealCandidate {
  date: IsoDate;
  /** Rang du repas dans la journée. */
  order: number;
  copieux: boolean;
}

/** Un seul repas copieux par semaine parmi les repas libres. */
export const FREE_COPIEUX_PER_WEEK = 1;

/**
 * Repas « autre chose » d'une même semaine couverts par les repas libres, dans l'ordre où ils sont mangés : ils
 * comptent comme une prise validée. `allowance` : repas libres de la semaine.
 */
export function coveredFreeMeals<T extends FreeMealCandidate>(meals: readonly T[], allowance: number): T[] {
  const out: T[] = [];
  let copieux = 0;
  for (const m of [...meals].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)) {
    if (out.length >= allowance) break;
    if (m.copieux && copieux >= FREE_COPIEUX_PER_WEEK) continue;
    if (m.copieux) copieux += 1;
    out.push(m);
  }
  return out;
}

// --- Lancement -------------------------------------------------------------------------------

/** Règles à cocher soi-même ; les 4 prises se cochent toutes seules. */
export const LAUNCH_CHECKS = ["portions", "sans_alcool", "bouger"] as const;
export type LaunchCheck = (typeof LAUNCH_CHECKS)[number];
export const LAUNCH_CHECK_LABEL: Record<LaunchCheck, string> = {
  portions: "Mes féculents pesés, comme affiché",
  sans_alcool: "Pas d'alcool",
  bouger: "Ma séance, ou ma marche de la journée",
};

/** Jour du lancement (1 à 14), sinon `null`. */
export function launchDay(s: SeasonSetting, date: IsoDate): number | null {
  if (seasonPhaseOn(s, date)?.id !== "lancement") return null;
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${s.launch}T12:00:00Z`)) / 86_400_000) + 1;
}

export interface LaunchReview {
  days: number;
  completeDays: number;
  activeDays: number;
  /** Écart du poids moyen (3 premières et 3 dernières pesées), `null` sans assez de pesées. */
  weightDeltaKg: number | null;
  waistDeltaCm: number | null;
}

/** Bilan du lancement jusqu'à `date`. */
export function launchReview(a: {
  days: readonly { complete: boolean; active: boolean }[];
  weightsKg: readonly number[];
  waistsCm: readonly number[];
}): LaunchReview {
  const avg = (xs: readonly number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    days: a.days.length,
    completeDays: a.days.filter((d) => d.complete).length,
    activeDays: a.days.filter((d) => d.active).length,
    weightDeltaKg: a.weightsKg.length >= 6 ? round1(avg(a.weightsKg.slice(-3)) - avg(a.weightsKg.slice(0, 3))) : null,
    waistDeltaCm: a.waistsCm.length >= 2 ? round1(a.waistsCm.at(-1)! - a.waistsCm[0]!) : null,
  };
}

const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${String(Math.abs(n)).replace(".", ",")} ${unit}`;

export function launchReviewLines(r: LaunchReview): string[] {
  const out = [`Journées à 4 prises : ${r.completeDays} sur ${r.days}`, `Jours où tu as bougé : ${r.activeDays} sur ${r.days}`];
  if (r.weightDeltaKg !== null) out.push(`Poids moyen : ${signed(r.weightDeltaKg, "kg")}${r.weightDeltaKg < 0 ? ", dont une bonne part d'eau" : ""}`);
  if (r.waistDeltaCm !== null) out.push(`Tour de taille : ${signed(r.waistDeltaCm, "cm")}`);
  return out;
}
