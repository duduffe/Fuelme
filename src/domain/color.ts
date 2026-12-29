import { COLOR_RULES, countsAsIntense, isShortHiit, type DayKind } from "./constants";
import { isBrickTitle, isPlainWalk, isRunWalk, type SessionEval } from "./sessions";
import type { DayColor } from "./types";

export interface DayClassification {
  color: DayColor;
  /**
   * Type de journée : un Jour Jaune venu de la seule musculation (ou d'une raison de `light`) est « jaune_force », un Jaune
   * venu du cardio (TSS ≥ 50 ou séance intense) est « jaune_endurance », même s'il y a aussi de la musculation.
   */
  kind: DayKind;
  /** Déficit léger sans 30 min de musculation. Ces jours étaient Verts : le garde-fou récupération y retire toujours le déficit. */
  light?: "hiit" | "course" | "lendemain";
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
 * exclus). La musculation ne compte pas dans le TSS, mais 30 min ou plus font passer le jour en Jaune ; un HIIT court
 * le même jour s'ajoute à ces minutes. `afterLongRide` : lendemain d'une longue sortie vélo, déficit léger au plus.
 * `strengthStaysGreen` : semaine légère sans vélotaf ce jour-là ; la musculation seule laisse alors le jour en Vert.
 */
export function classifyDay(evals: readonly SessionEval[], afterLongRide = false, strengthStaysGreen = false): DayClassification {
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
  let light: DayClassification["light"];
  if (rawTss > COLOR_RULES.rougeAboveTss) reasons.push(`TSS cardio ${cardioTss} > ${COLOR_RULES.rougeAboveTss}`);
  // La marche est douce : elle compte par sa charge, pas dans les 2 h du Jour Rouge.
  const hardMin = cardio.filter((e) => !isPlainWalk(e.workout)).reduce((s, e) => s + e.workout.durationMin, 0);
  if (hardMin > COLOR_RULES.rougeAboveDurationMin)
    reasons.push(`Cardio ${hardMin} min > ${COLOR_RULES.rougeAboveDurationMin} min`);
  if (reasons.length > 0) {
    color = "rouge";
  } else {
    const easy = rawTss >= COLOR_RULES.jauneMinTss && isEasyDay(cardio, rawTss, cardioDurationMin);
    if (rawTss >= COLOR_RULES.jauneMinTss && !easy) reasons.push(`TSS cardio ${cardioTss} ≥ ${COLOR_RULES.jauneMinTss}`);
    if (intense) reasons.push("Séance avec intensité");
    endurance = reasons.length > 0;
    const strengthMin = evals.filter((e) => e.category === "strength").reduce((s, e) => s + e.workout.durationMin, 0);
    // Un HIIT court ne compte pas seul (Jour Vert), mais il s'ajoute à la musculation du même jour.
    const shortHiitMin = strengthMin > 0 ? cardio.filter((e) => e.intense && !countsAsIntense(e)).reduce((s, e) => s + e.workout.durationMin, 0) : 0;
    // Course à pied, seule ou alternée avec de la marche : déficit léger, pour les os (Athlète, 26 décembre 2026).
    const run = cardio.some((e) => e.workout.discipline === "run");
    // 30 min ou plus avec l'échauffement : déficit léger, même sans musculation.
    const hiitMin = cardio.filter((e) => isShortHiit(e) && e.workout.durationMin >= COLOR_RULES.intenseMinMin).reduce((s, e) => s + e.workout.durationMin, 0);
    const hiit = hiitMin > 0 || strengthMin + shortHiitMin >= COLOR_RULES.strengthJauneMinMin;
    if (!endurance && strengthMin < COLOR_RULES.strengthJauneMinMin) light = hiit ? "hiit" : run ? "course" : afterLongRide ? "lendemain" : undefined;
    if (run && !endurance) reasons.push("Course à pied");
    if (hiit)
      reasons.push(strengthMin === 0 ? `HIIT ${hiitMin} min` : `Musculation ${strengthMin} min${shortHiitMin > 0 ? ` et séance intense ${shortHiitMin} min` : ""}`);
    if (afterLongRide) reasons.push(`Lendemain d'un vélo de ${COLOR_RULES.dayAfterRideMinMin / 60} h ou plus`);
    const onlyStrength = strengthMin >= COLOR_RULES.strengthJauneMinMin && !endurance && !run && !afterLongRide && hiitMin + shortHiitMin === 0;
    if (strengthStaysGreen && onlyStrength) reasons.splice(0, reasons.length, `Semaine légère : musculation ${strengthMin} min, sans vélotaf`);
    else if (reasons.length > 0) color = "jaune";
    else if (easy) reasons.push(`Sport facile : cardio ${cardioDurationMin} min, TSS ${cardioTss}`);
    else reasons.push(`TSS cardio ${cardioTss} < ${COLOR_RULES.jauneMinTss}, sans intensité`);
  }
  const kind: DayKind = color === "jaune" ? (endurance ? "jaune_endurance" : "jaune_force") : color;
  return { color, kind, ...(light ? { light } : {}), cardioTss, cardioDurationMin, intense, anyTssEstimated, reasons };
}

/** Une sortie vélo (ou un home trainer) assez longue pour alléger le déficit du lendemain. */
export const hasLongRide = (evals: readonly SessionEval[], minMin: number = COLOR_RULES.dayAfterRideMinMin): boolean =>
  evals.some((e) => e.category === "cardio" && e.workout.discipline === "ride" && e.workout.durationMin >= minMin);

export function upgradeColor(c: DayColor): DayColor {
  return c === "vert" ? "jaune" : "rouge";
}
