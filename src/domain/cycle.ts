import { addDays, type IsoDate } from "./time";

/**
 * Cycle lu dans Garmin Connect (clé personnelle, 17 décembre 2026) : sert à repérer les jours de rétention d'eau
 * « autour des règles », pour précocher la case du suivi et écarter ces mesures des tendances.
 * Le dernier cycle connu est prolongé par prédiction (même longueur) pendant 2 cycles au plus.
 */
export interface CycleInfo {
  /** Premier jour des règles du cycle lu. */
  startDate: IsoDate;
  periodLengthDays: number;
  cycleLengthDays: number;
}

export const CYCLE_RULES = {
  /** Rétention probable les 5 jours avant les règles, puis pendant les règles. */
  beforePeriodDays: 5,
  defaultPeriodDays: 5,
  minCycleDays: 15,
  maxCycleDays: 60,
  maxPeriodDays: 12,
  /** Au-delà de 2 cycles sans nouvelle lecture, on ne prédit plus rien. */
  predictCycles: 2,
} as const;

const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Jour du cycle (1 = premier jour des règles), prolongé par prédiction ; `null` avant le cycle lu ou trop loin après. */
export function cycleDay(info: CycleInfo, date: IsoDate): number | null {
  const d = daysBetween(info.startDate, date);
  if (d < 0 || d >= info.cycleLengthDays * (1 + CYCLE_RULES.predictCycles)) return null;
  return (d % info.cycleLengthDays) + 1;
}

/** Rétention d'eau probable : pendant les règles ou dans les 5 jours qui les précèdent. `null` sans donnée. */
export function retentionFromCycle(info: CycleInfo | null | undefined, date: IsoDate): boolean | null {
  if (!info) return null;
  const day = cycleDay(info, date);
  if (day === null) return null;
  return day <= info.periodLengthDays || day > info.cycleLengthDays - CYCLE_RULES.beforePeriodDays;
}

/** Prochaines règles prévues à partir de `date` (pour l'affichage). */
export function nextPeriodStart(info: CycleInfo, date: IsoDate): IsoDate | null {
  const day = cycleDay(info, date);
  return day === null ? null : day === 1 ? date : addDays(date, info.cycleLengthDays - day + 1);
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null);
const first = (o: Record<string, unknown>, keys: readonly string[]): number | null => {
  for (const k of keys) {
    const n = num(o[k]);
    if (n !== null) return n;
  }
  return null;
};

/**
 * Lecture tolérante de la réponse Garmin (`menstrualcycle/dayview`) : on cherche, à n'importe quelle profondeur, un
 * objet qui porte la date de début du cycle et sa longueur. Les noms exacts ne sont pas documentés publiquement :
 * plusieurs variantes sont acceptées, et une réponse sans ces champs donne `null` (jamais d'erreur).
 */
export function parseGarminCycle(json: unknown, depth = 0): CycleInfo | null {
  if (!json || typeof json !== "object" || depth > 4) return null;
  if (Array.isArray(json)) {
    for (const x of json) {
      const r = parseGarminCycle(x, depth + 1);
      if (r) return r;
    }
    return null;
  }
  const o = json as Record<string, unknown>;
  const start = [o.startDate, o.cycleStartDate, o.periodStartDate].find((v): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v));
  const cycle = first(o, ["predictedCycleLength", "cycleLength", "durationInDays", "cycleLengthInDays"]);
  if (start && cycle !== null && cycle >= CYCLE_RULES.minCycleDays && cycle <= CYCLE_RULES.maxCycleDays) {
    const period = first(o, ["periodLength", "periodLengthInDays", "predictedPeriodLength"]);
    return {
      startDate: start.slice(0, 10),
      cycleLengthDays: Math.round(cycle),
      periodLengthDays: period !== null && period >= 1 && period <= CYCLE_RULES.maxPeriodDays ? Math.round(period) : CYCLE_RULES.defaultPeriodDays,
    };
  }
  // `daySummary` d'abord (jour demandé), puis le reste.
  for (const k of ["daySummary", ...Object.keys(o).filter((k) => k !== "daySummary")]) {
    const r = parseGarminCycle(o[k], depth + 1);
    if (r) return r;
  }
  return null;
}
