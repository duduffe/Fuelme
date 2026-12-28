import {
  BRICK_RULES,
  COMMUTE_RULES,
  EASY_RIDE_RE,
  HIKE_RE,
  INTENSITY_RE,
  NEGATION_RE,
  RUN_WALK_RE,
  MOVEMENT_RULES,
  TSS_ESTIMATE_PER_HOUR,
  OFFICE_UNTIMED_START,
  UNTIMED_DEFAULT_START,
  UNTIMED_START,
  isShortHiit,
} from "./constants";
import { normalizeText } from "./text";
import { fromMinutes, isoWeekday, toMinutes, type HHMM, type IsoDate } from "./time";
import type { Discipline, Workout } from "./types";

/**
 * Catégorie d'une séance vis-à-vis de la couleur glucidique :
 * - `cardio`   : compte dans le TSS cardio
 * - `strength` : musculation (TSS exclu, mais déclenche tampon / shaker)
 * - `commute`  : vélotaf (bruit de fond des jours de Bureau)
 * - `movement` : mouvement quotidien 15–20 min (Run/Walk court)
 * - `skipped`  : séance zappée (n'existe plus pour le moteur)
 */
export type SessionCategory = "cardio" | "strength" | "commute" | "movement" | "skipped";

export interface SessionEval {
  workout: Workout;
  category: SessionCategory;
  tss: number;
  tssEstimated: boolean;
  intense: boolean;
  start: HHMM;
  end: HHMM;
  /** Identifiant du Brick (vélo + course enchaînés) auquel la séance appartient. */
  brickId: string | null;
}

/** Titre + description normalisés, négations retirées (« sans Z4 », « pas de VMA »). */
function searchableText(w: Pick<Workout, "title" | "description">): string {
  return normalizeText(`${w.title} ${w.description ?? ""}`)
    .replace(/[-_/]/g, " ")
    .replace(NEGATION_RE, " ");
}

export function hasIntensity(w: Pick<Workout, "title" | "description" | "isRace">): boolean {
  return w.isRace === true || INTENSITY_RE.test(searchableText(w));
}

/** Heure supposée d'une séance sans heure ni moment choisi : 10h30, sauf Bureau (lundi et mardi 12h30, jeudi 7h45). */
export function assumedStart(date: IsoDate | undefined, isOfficeDay: boolean): HHMM {
  return (isOfficeDay && date ? OFFICE_UNTIMED_START[isoWeekday(date)] : undefined) ?? UNTIMED_DEFAULT_START;
}

export function effectiveStart(w: Pick<Workout, "startTime" | "timingOverride"> & { date?: IsoDate }, isOfficeDay = false): HHMM {
  return w.startTime ?? (w.timingOverride ? UNTIMED_START[w.timingOverride] : assumedStart(w.date, isOfficeDay));
}

/** Séance planifiée sans heure dans intervals.icu et sans moment choisi : son heure est une supposition (10h30). */
export function hasAssumedStart(w: Pick<Workout, "startTime" | "timingOverride" | "status">): boolean {
  return w.startTime === null && !w.timingOverride && w.status === "planned";
}

function within(t: HHMM, [from, to]: readonly [string, string]): boolean {
  return toMinutes(t) >= toMinutes(from) && toMinutes(t) <= toMinutes(to);
}

export function isCommute(w: Workout, isOfficeDay: boolean): boolean {
  if (w.discipline !== "ride") return false;
  if (w.commuteFlag) return true;
  if (COMMUTE_RULES.titleRe.test(normalizeText(w.title))) return true;
  if (w.durationMin > COMMUTE_RULES.maxDurationMin || w.startTime === null) return false;
  // Hors jour de Bureau (Déplacement, Télétravail modifié après coup…) : seul un trajet réalisé SANS séance
  // planifiée est un vélotaf ; une sortie courte planifiée reste une séance.
  if (!isOfficeDay && !(w.unplanned && w.status === "completed")) return false;
  // Un Home-Trainer court et intense au même créneau n'est pas un vélotaf.
  if (hasIntensity(w)) return false;
  return (
    within(w.startTime, COMMUTE_RULES.morningWindow) || within(w.startTime, COMMUTE_RULES.eveningWindow)
  );
}

export function isMovementSession(w: Workout): boolean {
  if (w.discipline === "walk") return w.durationMin <= MOVEMENT_RULES.walkMaxMin;
  if (w.discipline === "run") return w.durationMin <= MOVEMENT_RULES.runMaxMin && !hasIntensity(w);
  return false;
}

/** Marche et course alternées : le titre seul fait foi (une description peut parler de marche à l'échauffement). */
export function isRunWalk(w: Pick<Workout, "title" | "discipline">): boolean {
  return w.discipline === "run" && RUN_WALK_RE.test(searchableText({ title: w.title, description: null }));
}

/**
 * Marche, même rapide (ni randonnée, ni compétition) : effort doux. Elle ne fait pas un Jour Rouge par sa durée, ne
 * renforce pas le dîner de la veille et dépense moins qu'un autre sport (28 décembre 2026).
 */
export function isPlainWalk(w: Pick<Workout, "title" | "discipline" | "isRace">): boolean {
  return w.discipline === "walk" && w.isRace !== true && !HIKE_RE.test(searchableText({ title: w.title, description: null }));
}

function estimatedTssPerHour(w: Workout): number {
  if (hasIntensity(w)) return TSS_ESTIMATE_PER_HOUR.intense;
  const text = searchableText(w);
  if (w.discipline === "walk" && !HIKE_RE.test(text)) return TSS_ESTIMATE_PER_HOUR.walk;
  if (w.discipline === "ride" && EASY_RIDE_RE.test(text)) return TSS_ESTIMATE_PER_HOUR.easyRide;
  return TSS_ESTIMATE_PER_HOUR.endurance;
}

export function estimateTss(w: Workout): number {
  return Math.round((w.durationMin / 60) * estimatedTssPerHour(w));
}

/** TSS effectif : réel si réalisé, sinon prévu ; estimé si absent. */
export function sessionTss(w: Workout): { tss: number; estimated: boolean } {
  const known = w.status === "completed" ? (w.tssActual ?? w.tssPlanned) : w.tssPlanned;
  // TSS à 0 sur une séance de durée non nulle = charge non renseignée → estimation.
  if (known !== null && known !== undefined && Number.isFinite(known) && (known > 0 || w.durationMin === 0))
    return { tss: known, estimated: false };
  return { tss: estimateTss(w), estimated: true };
}

export function categorize(w: Workout, isOfficeDay: boolean): SessionCategory {
  if (w.status === "skipped") return "skipped";
  if (w.discipline === "strength") return "strength";
  if (isCommute(w, isOfficeDay)) return "commute";
  if (isMovementSession(w)) return "movement";
  return "cardio";
}

export function evaluateSession(w: Workout, isOfficeDay: boolean): SessionEval {
  const category = categorize(w, isOfficeDay);
  const { tss, estimated } = sessionTss(w);
  const start = effectiveStart(w, isOfficeDay);
  return {
    workout: w,
    category,
    tss,
    tssEstimated: estimated,
    intense: hasIntensity(w),
    start,
    end: fromMinutes(toMinutes(start) + (w.elapsedMin ?? w.durationMin)),
    brickId: null,
  };
}

export function isBrickTitle(w: Pick<Workout, "title">): boolean {
  return BRICK_RULES.titleRe.test(normalizeText(w.title));
}

/**
 * Détecte les Bricks saisis en deux séances (vélo puis course) :
 * - heures connues : la course démarre ≤ 20 min après la fin réelle du vélo (durée écoulée) ;
 * - course sans heure, vélo au même moment (Matin/Midi/Soir) ou déjà à l'heure, et l'une des deux intitulée
 *   « Brick » / « Enchaînement » → la course est placée juste après le vélo.
 * La course d'un Brick n'est jamais du « mouvement quotidien ».
 */
function linkBricks(evals: SessionEval[]): void {
  for (const ride of evals) {
    if (ride.workout.discipline !== "ride" || ride.category !== "cardio" || ride.brickId !== null) continue;
    const rideEnd = toMinutes(ride.end);
    const rideTimed = ride.workout.startTime !== null;
    const run = evals.find((e) => {
      if (e.workout.discipline !== "run" || e.brickId !== null) return false;
      if (e.category !== "cardio" && e.category !== "movement") return false;
      if (rideTimed && e.workout.startTime !== null)
        return toMinutes(e.start) >= rideEnd - 5 && toMinutes(e.start) - rideEnd <= BRICK_RULES.maxTransitionMin;
      // Vélo à son heure habituelle et course sans heure : la course suit aussi.
      return (
        e.workout.startTime === null &&
        (rideTimed || (ride.workout.timingOverride ?? "matin") === (e.workout.timingOverride ?? "matin")) &&
        (isBrickTitle(ride.workout) || isBrickTitle(e.workout))
      );
    });
    if (!run) continue;
    const id = `${ride.workout.id}+${run.workout.id}`;
    ride.brickId = id;
    run.brickId = id;
    run.category = "cardio";
    if (run.workout.startTime === null) {
      run.start = ride.end;
      run.end = fromMinutes(rideEnd + (run.workout.elapsedMin ?? run.workout.durationMin));
    }
  }
}

export function evaluateSessions(workouts: readonly Workout[], isOfficeDay: boolean): SessionEval[] {
  const evals = workouts
    .map((w) => evaluateSession(w, isOfficeDay))
    .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  linkBricks(evals);
  return evals.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
}

/** Bloc d'effort cardio : une séance seule, ou les deux parties d'un Brick. */
export interface EffortBlock {
  id: string;
  workoutIds: string[];
  title: string;
  start: HHMM;
  end: HHMM;
  durationMin: number;
  tss: number;
  intense: boolean;
  isBrick: boolean;
  /** Marche seule (`isPlainWalk`). */
  plainWalk: boolean;
  /** HIIT court (`isShortHiit`) : pas de gourde sucrée. */
  shortHiit: boolean;
  disciplines: Discipline[];
}

export function cardioBlocks(evals: readonly SessionEval[]): EffortBlock[] {
  const blocks = new Map<string, EffortBlock>();
  for (const e of evals) {
    if (e.category !== "cardio") continue;
    const key = e.brickId ?? e.workout.id;
    const b = blocks.get(key);
    if (!b) {
      blocks.set(key, {
        id: key,
        workoutIds: [e.workout.id],
        title: e.workout.title,
        start: e.start,
        end: e.end,
        durationMin: e.workout.durationMin,
        tss: e.tss,
        intense: e.intense,
        isBrick: e.brickId !== null || e.workout.discipline === "brick" || isBrickTitle(e.workout),
        plainWalk: isPlainWalk(e.workout),
        shortHiit: isShortHiit(e),
        disciplines: [e.workout.discipline],
      });
    } else {
      b.workoutIds.push(e.workout.id);
      b.title = `Brick : ${b.title} + ${e.workout.title}`;
      if (toMinutes(e.end) > toMinutes(b.end)) b.end = e.end;
      b.durationMin += e.workout.durationMin;
      b.tss += e.tss;
      b.intense ||= e.intense;
      b.plainWalk &&= isPlainWalk(e.workout);
      b.shortHiit = false;
      b.disciplines.push(e.workout.discipline);
    }
  }
  return [...blocks.values()].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
}
