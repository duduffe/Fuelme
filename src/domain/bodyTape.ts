import { waistTrend, type BodyMeasure } from "./bodyTrend";
import { seasonPhaseOn, type SeasonSetting } from "./season";
import { addDays, type IsoDate } from "./time";

/**
 * Rappel des mensurations (24 décembre 2026) : le premier jour du plan de saison, puis toutes les 2 semaines à partir du
 * lundi du lancement. Le point des 4 semaines tombe ainsi un jour de mesure, et la fin du lancement aussi.
 * Le rappel tient jusqu'à ce que le tour de taille soit noté (hors rétention d'eau) : c'est la mesure de référence.
 */
export const TAPE_REMINDER = {
  everyDays: 14,
  /** Mesure prise un peu en avance : elle compte pour la date prévue. */
  earlyDays: 3,
} as const;

export interface TapeReminder {
  due: boolean;
  /** Date prévue en cours, `null` avant la première. */
  slot: IsoDate | null;
  /** Prochaine date prévue, `null` si la première mesure reste à faire hors du plan de saison. */
  next: IsoDate | null;
}

/** Dates prévues par le plan jusqu'à la première après `date`. Aucune pendant la course ni la récupération (jambes gonflées). */
function seasonSlots(s: SeasonSetting, date: IsoDate): IsoDate[] {
  const out: IsoDate[] = s.start < s.launch ? [s.start] : [];
  for (let d = s.launch; out.length === 0 || out.at(-1)! <= date; d = addDays(d, TAPE_REMINDER.everyDays)) {
    const phase = seasonPhaseOn({ ...s, enabled: true }, d)?.id;
    if (phase !== "course" && phase !== "recuperation") out.push(d);
  }
  return out;
}

export function tapeReminder(m: readonly BodyMeasure[], season: SeasonSetting, date: IsoDate): TapeReminder {
  const last = waistTrend(m, date)?.lastDate ?? null;
  if (!season.enabled) {
    const next = last && addDays(last, TAPE_REMINDER.everyDays);
    return next && next > date ? { due: false, slot: last, next } : { due: true, slot: next ?? date, next: null };
  }
  const done = (slot: IsoDate) => last !== null && last >= addDays(slot, -TAPE_REMINDER.earlyDays);
  const slots = seasonSlots(season, date);
  const slot = slots.filter((d) => d <= date).at(-1) ?? null;
  const upcoming = slots.at(-1)!;
  return {
    due: slot !== null && !done(slot),
    slot,
    // Déjà mesurée en avance : la suivante est celle d'après.
    next: done(upcoming) ? seasonSlots(season, upcoming).at(-1)! : upcoming,
  };
}
