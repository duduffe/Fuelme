import { J1_RULES, countsAsIntense } from "./constants";
import { cardioBlocks, evaluateSessions, hasAssumedStart, type SessionEval } from "./sessions";
import { toMinutes, type IsoDate } from "./time";
import type { Workout } from "./types";

/**
 * Séances de J+1 à prendre en compte pour le dîner de J.
 * Une séance zappée AVANT 19h00 le jour J disparaît ; zappée après, le dîner est
 * considéré comme déjà engagé et la séance compte encore pour l'anticipation.
 */
export function workoutsForTonightsDinner(tomorrow: readonly Workout[], today: IsoDate): Workout[] {
  return tomorrow.map((w) => {
    if (w.status !== "skipped") return w;
    const s = w.skippedAt;
    const lateZap =
      s !== null &&
      s !== undefined &&
      (s.date > today || (s.date === today && toMinutes(s.time) >= toMinutes(J1_RULES.zapCutoff)));
    return lateZap ? { ...w, status: "planned" as const } : w;
  });
}

export interface J1Result {
  active: boolean;
  reason: string | null;
  triggerWorkoutId: string | null;
}

/** Règle d'anticipation J-1 : deux déclencheurs indépendants, appliqués au dîner seulement. */
export function computeJ1(tomorrowEvals: readonly SessionEval[]): J1Result {
  const early = tomorrowEvals.find(
    // Sans heure ni moment choisi, l'heure est inconnue : par prudence, la séance intense reste traitée comme
    // matinale pour le dîner de la veille (même si les repas du jour la placent à 10h30).
    (e) => e.category === "cardio" && countsAsIntense(e) && (toMinutes(e.start) < toMinutes(J1_RULES.intenseBefore) || hasAssumedStart(e.workout)),
  );
  if (early) {
    const when = early.workout.startTime
      ? `à ${early.start}`
      : early.workout.timingOverride
        ? `(${early.workout.timingOverride})`
        : "sans heure (peut-être matinale)";
    return {
      active: true,
      reason: `Demain : séance intense ${when} — « ${early.workout.title} »`,
      triggerWorkoutId: early.workout.id,
    };
  }
  const long = cardioBlocks(tomorrowEvals).find((b) => !b.plainWalk && b.durationMin > J1_RULES.longCardioAboveMin);
  if (long) {
    return {
      active: true,
      reason: `Demain : ${long.isBrick ? "Brick" : "sortie"} de ${long.durationMin} min — « ${long.title} »`,
      triggerWorkoutId: long.workoutIds[0] ?? null,
    };
  }
  return { active: false, reason: null, triggerWorkoutId: null };
}

export function computeJ1ForToday(
  tomorrow: readonly Workout[],
  tomorrowIsOfficeDay: boolean,
  today: IsoDate,
): J1Result {
  return computeJ1(evaluateSessions(workoutsForTonightsDinner(tomorrow, today), tomorrowIsOfficeDay));
}
