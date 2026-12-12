import { COLOR_RULES } from "./constants";
import type { SessionEval } from "./sessions";
import type { DayColor } from "./types";

export interface DayClassification {
  color: DayColor;
  cardioTss: number;
  cardioDurationMin: number;
  intense: boolean;
  anyTssEstimated: boolean;
  reasons: string[];
}

/**
 * Classification Vert / Jaune / Rouge sur le TSS cardio (vélotaf, mouvement quotidien et séances zappées
 * exclus). La musculation ne compte pas dans le TSS, mais 30 min ou plus font passer le jour en Jaune.
 */
export function classifyDay(evals: readonly SessionEval[]): DayClassification {
  const cardio = evals.filter((e) => e.category === "cardio");
  // Seuils appliqués sur la valeur exacte ; arrondi à 0,1 uniquement pour l'affichage.
  const rawTss = cardio.reduce((s, e) => s + e.tss, 0);
  const cardioTss = Math.round(rawTss * 10) / 10;
  const cardioDurationMin = cardio.reduce((s, e) => s + e.workout.durationMin, 0);
  const intense = cardio.some((e) => e.intense);
  const anyTssEstimated = cardio.some((e) => e.tssEstimated);
  const reasons: string[] = [];

  let color: DayColor = "vert";
  if (rawTss > COLOR_RULES.rougeAboveTss) reasons.push(`TSS cardio ${cardioTss} > ${COLOR_RULES.rougeAboveTss}`);
  if (cardioDurationMin > COLOR_RULES.rougeAboveDurationMin)
    reasons.push(`Cardio ${cardioDurationMin} min > ${COLOR_RULES.rougeAboveDurationMin} min`);
  if (reasons.length > 0) {
    color = "rouge";
  } else {
    if (rawTss >= COLOR_RULES.jauneMinTss) reasons.push(`TSS cardio ${cardioTss} ≥ ${COLOR_RULES.jauneMinTss}`);
    if (intense) reasons.push("Séance avec intensité");
    const strengthMin = evals.filter((e) => e.category === "strength").reduce((s, e) => s + e.workout.durationMin, 0);
    if (strengthMin >= COLOR_RULES.strengthJauneMinMin) reasons.push(`Musculation ${strengthMin} min`);
    if (reasons.length > 0) color = "jaune";
    else reasons.push(`TSS cardio ${cardioTss} < ${COLOR_RULES.jauneMinTss}, sans intensité`);
  }
  return { color, cardioTss, cardioDurationMin, intense, anyTssEstimated, reasons };
}

export function upgradeColor(c: DayColor): DayColor {
  return c === "vert" ? "jaune" : "rouge";
}
