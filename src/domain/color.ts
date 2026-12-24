import { COLOR_RULES, countsAsIntense, type DayKind } from "./constants";
import { isBrickTitle, isRunWalk, type SessionEval } from "./sessions";
import type { DayColor } from "./types";

export interface DayClassification {
  color: DayColor;
  /**
   * Type de journée : un Jour Jaune venu de la seule musculation est « jaune_force », un Jaune venu du cardio
   * (TSS ≥ 50 ou séance intense) est « jaune_endurance », même s'il y a aussi de la musculation.
   */
  kind: DayKind;
  cardioTss: number;
  cardioDurationMin: number;
  intense: boolean;
  anyTssEstimated: boolean;
  reasons: string[];
}

/**
 * Journée de sport facile : cardio court, doux, sans séance intense de 30 min ou plus. Un footing continu et un Brick
 * n'en font jamais partie (dépense trop forte pour un Jour Vert) ; une course alternée avec de la marche, si.
 */
function isEasyDay(cardio: readonly SessionEval[], tss: number, durationMin: number): boolean {
  const { maxDurationMin, maxTss, maxTssPerHour } = COLOR_RULES.easyDay;
  if (durationMin > maxDurationMin || tss > maxTss || cardio.some(countsAsIntense)) return false;
  return cardio.every((e) => {
    const w = e.workout;
    if (e.brickId !== null || w.discipline === "brick" || isBrickTitle(w)) return false;
    if (w.discipline === "run" && !isRunWalk(w)) return false;
    return w.durationMin < COLOR_RULES.intenseMinMin || (e.tss / w.durationMin) * 60 <= maxTssPerHour;
  });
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
  const intense = cardio.some(countsAsIntense);
  const anyTssEstimated = cardio.some((e) => e.tssEstimated);
  const reasons: string[] = [];

  let color: DayColor = "vert";
  let endurance = false;
  if (rawTss > COLOR_RULES.rougeAboveTss) reasons.push(`TSS cardio ${cardioTss} > ${COLOR_RULES.rougeAboveTss}`);
  if (cardioDurationMin > COLOR_RULES.rougeAboveDurationMin)
    reasons.push(`Cardio ${cardioDurationMin} min > ${COLOR_RULES.rougeAboveDurationMin} min`);
  if (reasons.length > 0) {
    color = "rouge";
  } else {
    const easy = rawTss >= COLOR_RULES.jauneMinTss && isEasyDay(cardio, rawTss, cardioDurationMin);
    if (rawTss >= COLOR_RULES.jauneMinTss && !easy) reasons.push(`TSS cardio ${cardioTss} ≥ ${COLOR_RULES.jauneMinTss}`);
    if (intense) reasons.push("Séance avec intensité");
    endurance = reasons.length > 0;
    const strengthMin = evals.filter((e) => e.category === "strength").reduce((s, e) => s + e.workout.durationMin, 0);
    if (strengthMin >= COLOR_RULES.strengthJauneMinMin) reasons.push(`Musculation ${strengthMin} min`);
    if (reasons.length > 0) color = "jaune";
    else if (easy) reasons.push(`Sport facile : cardio ${cardioDurationMin} min, TSS ${cardioTss}`);
    else reasons.push(`TSS cardio ${cardioTss} < ${COLOR_RULES.jauneMinTss}, sans intensité`);
  }
  const kind: DayKind = color === "jaune" ? (endurance ? "jaune_endurance" : "jaune_force") : color;
  return { color, kind, cardioTss, cardioDurationMin, intense, anyTssEstimated, reasons };
}

export function upgradeColor(c: DayColor): DayColor {
  return c === "vert" ? "jaune" : "rouge";
}
