import { hrvIsLow } from "./movement";
import { addDays, type IsoDate } from "./time";
import type { WellnessPoint } from "./types";

/** Garde-fou récupération (Jour Vert seulement) : 2 signaux dégradés sur 3 → « Vert entretien ». */
export const RECOVERY_RULES = {
  sleepMinSecs: 6 * 3600,
  sleepScoreMin: 60,
  rhrAboveMeanBpm: 5,
  windowDays: 7,
  minPoints: 4,
  minDegraded: 2,
  /**
   * Dîner encore au niveau Vert porté à 160 g de féculents cuits (au lieu de 110 g ; +50 g comme avant le
   * 17 décembre 2026, où c'était 140 g au lieu de 90 g).
   */
  dinnerStarch: { value: 160, range: [150, 170] as const },
} as const;

export interface RecoveryStatus {
  maintenance: boolean;
  /** Signaux dégradés (libellés) ; un signal absent ne compte pas. */
  degraded: string[];
  available: number;
}

/** FC au repos du jour ≥ moyenne des 7 jours précédents + 5 bpm (au moins 4 points), sinon `null`. */
export function rhrIsHigh(series: readonly WellnessPoint[], date: IsoDate): boolean | null {
  const byDate = new Map(series.map((p) => [p.date, p.restingHr ?? null]));
  const today = byDate.get(date);
  if (today === null || today === undefined) return null;
  const window: number[] = [];
  for (let i = 1; i <= RECOVERY_RULES.windowDays; i++) {
    const v = byDate.get(addDays(date, -i));
    if (v !== null && v !== undefined) window.push(v);
  }
  if (window.length < RECOVERY_RULES.minPoints) return null;
  const mean = window.reduce((s, v) => s + v, 0) / window.length;
  return today >= mean + RECOVERY_RULES.rhrAboveMeanBpm;
}

/** Sommeil < 6 h, ou score < 60 quand il existe ; `null` sans donnée. */
export function sleepIsPoor(point: WellnessPoint | undefined): boolean | null {
  const secs = point?.sleepSecs ?? null;
  const score = point?.sleepScore ?? null;
  if (secs === null && score === null) return null;
  return (secs !== null && secs < RECOVERY_RULES.sleepMinSecs) || (score !== null && score < RECOVERY_RULES.sleepScoreMin);
}

export function recoveryStatus(series: readonly WellnessPoint[], date: IsoDate): RecoveryStatus {
  const signals: [string, boolean | null][] = [
    ["sommeil court ou de mauvaise qualité", sleepIsPoor(series.find((p) => p.date === date))],
    ["VFC basse", hrvIsLow(series, date)],
    ["FC au repos élevée", rhrIsHigh(series, date)],
  ];
  const degraded = signals.filter(([, v]) => v === true).map(([l]) => l);
  return { maintenance: degraded.length >= RECOVERY_RULES.minDegraded, degraded, available: signals.filter(([, v]) => v !== null).length };
}
