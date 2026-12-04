import { BRICK_RULES, COMMUTE_RULES } from "./constants";
import { normalizeText } from "./text";
import { toMinutes, type HHMM, type IsoDate } from "./time";
import type { Discipline } from "./types";

/** Séance planifiée (/events), normalisée. */
export interface SyncEvent {
  id: string;
  date: IsoDate;
  startTime: HHMM | null;
  title: string;
  description: string | null;
  discipline: Discipline;
  durationMin: number;
  load: number | null;
  /** Event de catégorie RACE_A/B/C. */
  isRace?: boolean;
  /** Priorité de la compétition (A = objectif de la saison). */
  raceCategory?: RaceCategory | null;
}

export type RaceCategory = "A" | "B" | "C";

/** Activité réalisée (/activities), normalisée. */
export interface SyncActivity {
  id: string;
  date: IsoDate;
  startTime: HHMM;
  title: string;
  description: string | null;
  discipline: Discipline;
  durationMin: number;
  /** Durée écoulée (arrêts compris). */
  elapsedMin?: number | null;
  load: number | null;
  kcal: number | null;
  commute: boolean;
  pairedEventId: string | null;
}

export interface MergedWorkout {
  eventId: string | null;
  activityId: string | null;
  date: IsoDate;
  startTime: HHMM | null;
  title: string;
  description: string | null;
  discipline: Discipline;
  durationMin: number;
  elapsedMin: number | null;
  isRace: boolean;
  raceCategory: RaceCategory | null;
  tssPlanned: number | null;
  tssActual: number | null;
  kcalActive: number | null;
  commuteFlag: boolean;
  status: "planned" | "completed";
}

const TYPE_MAP: Record<string, Discipline> = {
  ride: "ride", virtualride: "ride", gravelride: "ride", mountainbikeride: "ride", ebikeride: "ride",
  emountainbikeride: "ride", velomobile: "ride", handcycle: "ride", trackride: "ride",
  run: "run", trailrun: "run", virtualrun: "run", treadmillrun: "run",
  swim: "swim", openwaterswim: "swim",
  walk: "walk", hike: "walk",
  weighttraining: "strength", crossfit: "strength", workout: "strength", hiit: "strength",
};

/**
 * Type intervals.icu (Ride, VirtualRide, Run, WeightTraining…) → discipline du moteur.
 * Un titre « Brick » ne remplace la discipline que si le type n'est pas vélo / course
 * (sinon les deux parties d'un Brick saisi en deux séances ne pourraient plus être reliées).
 */
export function mapIntervalsType(type: string | null | undefined, title: string): Discipline {
  const mapped = TYPE_MAP[(type ?? "").toLowerCase().replace(/[^a-z]/g, "")];
  if (mapped === "ride" || mapped === "run") return mapped;
  if (BRICK_RULES.titleRe.test(normalizeText(title))) return "brick";
  return mapped ?? "other";
}

/** Un event Brick planifié peut être réalisé en vélo ou en course (deux activités). */
function compatible(event: Discipline, activity: Discipline): boolean {
  if (event === activity) return true;
  if (event === "brick") return activity === "ride" || activity === "run" || activity === "brick";
  return false;
}

function looksLikeCommute(a: SyncActivity): boolean {
  return a.commute || COMMUTE_RULES.titleRe.test(normalizeText(a.title));
}

function merge(e: SyncEvent | null, a: SyncActivity | null): MergedWorkout {
  if (a) {
    const descriptions = [e?.description, a.description].filter((d): d is string => !!d && d.trim() !== "");
    return {
      eventId: e?.id ?? null,
      activityId: a.id,
      date: a.date,
      startTime: a.startTime,
      // Le titre planifié porte l'intention (mots-clés d'intensité) ; l'activité porte les mesures.
      title: e?.title ?? a.title,
      description: descriptions.length ? [...new Set(descriptions)].join("\n") : null,
      discipline: a.discipline,
      durationMin: a.durationMin,
      elapsedMin: a.elapsedMin ?? null,
      isRace: e?.isRace ?? false,
      raceCategory: e?.raceCategory ?? null,
      tssPlanned: e?.load ?? null,
      tssActual: a.load,
      kcalActive: a.kcal,
      commuteFlag: a.commute,
      status: "completed",
    };
  }
  if (!e) throw new Error("merge: event ou activité requis");
  return {
    eventId: e.id,
    activityId: null,
    date: e.date,
    startTime: e.startTime,
    title: e.title,
    description: e.description,
    discipline: e.discipline,
    durationMin: e.durationMin,
    elapsedMin: null,
    isRace: e.isRace ?? false,
    raceCategory: e.raceCategory ?? null,
    tssPlanned: e.load,
    tssActual: null,
    kcalActive: null,
    commuteFlag: false,
    status: "planned",
  };
}

/**
 * Déduplication /events vs /activities : une activité réalisée fusionne et écrase la séance
 * planifiée correspondante (même jour, même discipline).
 * 1. Appariement explicite intervals.icu (`paired_event_id`).
 * 2. Sinon appariement 1-1 par jour + discipline compatible, au plus près de l'heure prévue
 *    (event sans heure : la première activité du jour).
 * 3. Activité sans event → séance réalisée non planifiée ; event sans activité → séance planifiée.
 */
export function dedupe(events: readonly SyncEvent[], activities: readonly SyncActivity[]): MergedWorkout[] {
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const pairedEvents = new Set<string>();
  const pairedActivities = new Set<string>();
  const out: MergedWorkout[] = [];

  for (const a of activities) {
    const e = a.pairedEventId ? eventsById.get(a.pairedEventId) : undefined;
    if (e && !pairedEvents.has(e.id)) {
      pairedEvents.add(e.id);
      pairedActivities.add(a.id);
      out.push(merge(e, a));
    }
  }

  const candidates: { e: SyncEvent; a: SyncActivity; distance: number }[] = [];
  for (const e of events) {
    if (pairedEvents.has(e.id)) continue;
    for (const a of activities) {
      if (pairedActivities.has(a.id) || a.pairedEventId || a.date !== e.date || !compatible(e.discipline, a.discipline)) continue;
      // Un vélotaf ne réalise jamais une séance planifiée (sauf event lui-même intitulé vélotaf).
      if (looksLikeCommute(a) && !COMMUTE_RULES.titleRe.test(normalizeText(e.title))) continue;
      // Event sans heure : on retient l'activité de durée la plus proche ; sinon l'heure la plus proche.
      const distance =
        e.startTime === null
          ? Math.abs(a.durationMin - e.durationMin)
          : Math.abs(toMinutes(a.startTime) - toMinutes(e.startTime));
      candidates.push({ e, a, distance });
    }
  }
  candidates.sort((x, y) => x.distance - y.distance || x.e.id.localeCompare(y.e.id) || x.a.id.localeCompare(y.a.id));
  for (const { e, a } of candidates) {
    if (pairedEvents.has(e.id) || pairedActivities.has(a.id)) continue;
    pairedEvents.add(e.id);
    pairedActivities.add(a.id);
    out.push(merge(e, a));
  }

  for (const a of activities) if (!pairedActivities.has(a.id)) out.push(merge(null, a));
  for (const e of events) if (!pairedEvents.has(e.id)) out.push(merge(e, null));

  return out.sort(
    (x, y) => x.date.localeCompare(y.date) || (x.startTime ?? "").localeCompare(y.startTime ?? "") || x.title.localeCompare(y.title),
  );
}
