import { BRICK_RULES, INTAKE_SPACING, UNTIMED_DEFAULT_START, type MealSchedule } from "./constants";
import { fromMinutes, toMinutes, type HHMM } from "./time";
import type { Workout } from "./types";

/**
 * Jours de congés à la maison (Athlète, 28 décembre 2026 : « je ne me lève pas tôt alors je ne devrais pas avoir ces
 * horaires ») : la journée commence au petit-déjeuner, plus tard que d'habitude. Le menu, les séances et leur durée ne
 * changent pas : seules les heures du matin reculent.
 */
export const LEAVE_RULES = {
  /** Comme le week-end (`WEEKEND_BREAKFAST`) ; modifiable dans les Réglages. */
  breakfast: "09:30" as HHMM,
  earliest: "07:00" as HHMM,
  latest: "11:00" as HHMM,
  /** Première séance : une heure après le petit-déjeuner (9 h 30, puis 10 h 30, comme le week-end). */
  sessionAfterBreakfastMin: 60,
  /** Une séance reculée ne finit pas après cette heure ; sinon elle garde la sienne. */
  lastEnd: "21:00" as HHMM,
} as const;

/** Repas d'un jour de congés : petit-déjeuner à l'heure choisie, déjeuner au moins 3 h après. */
export function leaveSchedule(home: MealSchedule, breakfast: HHMM): MealSchedule {
  const lunch = Math.max(toMinutes(home.dejeuner), toMinutes(breakfast) + INTAKE_SPACING.minMin);
  return { ...home, petit_dejeuner: breakfast, dejeuner: fromMinutes(lunch) };
}

const startOf = (w: Workout) => toMinutes(w.startTime ?? UNTIMED_DEFAULT_START);
const lengthOf = (w: Workout) => w.elapsedMin ?? w.durationMin;

/** Heure voulue : compétition, séance déjà faite, ou heure choisie par l'Athlète (« Un imprévu ? », moment forcé). */
const fixed = (w: Workout) => w.isRace === true || w.status === "completed" || w.movedFrom !== undefined || !!w.timingOverride;

/**
 * Séances d'UN jour de congés : le petit-déjeuner passe toujours en premier. Celles prévues avant lui, ou dans l'heure
 * qui suit (il serait repoussé après la séance, 29 décembre 2026), passent une heure après, au premier créneau libre. Des
 * séances enchaînées (vélo puis course) reculent ensemble, dans le même ordre.
 */
export function withLeaveTimes(day: readonly Workout[], breakfast: HHMM): Workout[] {
  const first = toMinutes(breakfast) + LEAVE_RULES.sessionAfterBreakfastMin;
  const blocks: Workout[][] = [];
  let end = -Infinity;
  for (const w of day.filter((x) => !fixed(x)).sort((a, b) => startOf(a) - startOf(b))) {
    if (startOf(w) - end <= BRICK_RULES.maxTransitionMin) blocks.at(-1)!.push(w);
    else blocks.push([w]);
    end = Math.max(end, startOf(w) + lengthOf(w));
  }
  const span = (b: readonly Workout[], delta = 0) => ({ from: startOf(b[0]!) + delta, to: Math.max(...b.map((w) => startOf(w) + lengthOf(w))) + delta });
  const early = blocks.filter((b) => startOf(b[0]!) < first);
  if (early.length === 0) return [...day];
  const taken = [...day.filter((w) => fixed(w)).map((w) => span([w])), ...blocks.filter((b) => !early.includes(b)).map((b) => span(b))];
  const moved = new Map<string, HHMM>();
  for (const block of early) {
    const { from, to } = span(block);
    let at = first;
    for (const t of taken.sort((a, b) => a.from - b.from)) if (at < t.to && t.from < at + to - from) at = t.to;
    if (at + to - from > toMinutes(LEAVE_RULES.lastEnd)) continue;
    for (const w of block) moved.set(w.id, fromMinutes(startOf(w) + at - from));
    taken.push(span(block, at - from));
  }
  return day.map((w) => (moved.has(w.id) ? { ...w, startTime: moved.get(w.id)! } : w));
}
