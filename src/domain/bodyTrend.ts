import { addDays, type IsoDate } from "./time";

/**
 * Suivi « m'affiner » (avis des nutritionnistes, 17 décembre 2026) : poids chaque matin, lu en moyenne sur 7 jours ;
 * mensurations toutes les 2 semaines, le matin (rappel : `bodyTape.ts`). Le tour de taille bouge en premier (2 tailles ≈ 8 à 10 cm).
 * Jamais de poids cible : seulement des tendances.
 */
export interface BodyMeasure {
  date: IsoDate;
  weightKg: number | null;
  waistCm: number | null;
  hipsCm: number | null;
  /** Cuisse et bras : toujours du même côté (droit). */
  thighCm?: number | null;
  armCm?: number | null;
  /**
   * Rétention d'eau autour des règles (cochée par l'Athlète, précochée en phase lutéale) : la mesure est gardée mais
   * écartée des tendances (« je fais pas mal de rétention d'eau autour de mes règles », 17 décembre 2026).
   */
  retention?: boolean;
  /** Composition corporelle (balance à impédance, importée) : indicative, très sensible à l'hydratation. */
  fatMassKg?: number | null;
  fatPct?: number | null;
  leanMassKg?: number | null;
  muscleKg?: number | null;
  waterKg?: number | null;
  boneKg?: number | null;
}

export const BODY_TREND = {
  windowDays: 7,
  /** Pesées minimales dans chaque fenêtre de 7 jours pour parler de tendance. */
  minWeighIns: 3,
  /** Mensurations : comparées à la mesure d'il y a 4 semaines environ (au moins 21 jours). */
  tapeCompareMinDays: 21,
} as const;

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = (n: number) => Math.round(n * 10) / 10;

function weightsBetween(m: readonly BodyMeasure[], from: IsoDate, to: IsoDate): number[] {
  return m.filter((x) => x.date >= from && x.date <= to && x.weightKg !== null && !x.retention).map((x) => x.weightKg!);
}

export interface WeightTrend {
  /** Moyenne des 7 derniers jours (kg). */
  averageKg: number;
  /** Moyenne des 7 jours précédents (kg), `null` si pas assez de pesées. */
  previousKg: number | null;
  /** Évolution en % par semaine (négatif = perte), `null` sans comparaison possible. */
  pctPerWeek: number | null;
}

/** Poids moyen sur 7 jours jusqu'à `date` incluse, comparé aux 7 jours d'avant. `null` sous 3 pesées. */
export function weightTrend(m: readonly BodyMeasure[], date: IsoDate): WeightTrend | null {
  const last = weightsBetween(m, addDays(date, -(BODY_TREND.windowDays - 1)), date);
  if (last.length < BODY_TREND.minWeighIns) return null;
  const prev = weightsBetween(m, addDays(date, -(2 * BODY_TREND.windowDays - 1)), addDays(date, -BODY_TREND.windowDays));
  const averageKg = avg(last);
  if (prev.length < BODY_TREND.minWeighIns) return { averageKg: round1(averageKg), previousKg: null, pctPerWeek: null };
  const previousKg = avg(prev);
  return { averageKg: round1(averageKg), previousKg: round1(previousKg), pctPerWeek: Math.round(((averageKg - previousKg) / previousKg) * 1000) / 10 };
}

/** Rythme de la perte : la semaine face à celle d'il y a 3 semaines, sinon 4, sinon 2 ; 2 pesées par semaine suffisent. */
export const LOSS_PACE = { weeksBack: [3, 4, 2], minWeighIns: 2 } as const;

/**
 * Rythme de la perte en % par semaine (négatif = perte), pour la pause « perte trop rapide » (24 décembre 2026). D'une
 * semaine à l'autre, l'eau seule fait bouger la balance de plus de 0,5 % : on compare donc à 3 semaines d'écart.
 * `since` : aucune pesée plus ancienne (la baisse du lancement est surtout de l'eau). `null` : trop tôt pour juger.
 */
export function lossPctPerWeek(m: readonly BodyMeasure[], date: IsoDate, since: IsoDate | null = null): number | null {
  const firstDay = (to: IsoDate) => addDays(to, -(BODY_TREND.windowDays - 1));
  const last = weightsBetween(m, firstDay(date), date);
  if (last.length < LOSS_PACE.minWeighIns) return null;
  for (const weeks of LOSS_PACE.weeksBack) {
    const to = addDays(date, -7 * weeks);
    if (since !== null && firstDay(to) < since) continue;
    const then = weightsBetween(m, firstDay(to), to);
    if (then.length >= LOSS_PACE.minWeighIns) return Math.round(((avg(last) - avg(then)) / avg(then) / weeks) * 10_000) / 100;
  }
  return null;
}

export type TapeField = "waistCm" | "hipsCm" | "thighCm" | "armCm";

/** Mensurations au mètre ruban : nom, et où placer le mètre. */
export const TAPES: readonly { field: TapeField; label: string; short: string; where: string }[] = [
  { field: "waistCm", label: "Tour de taille", short: "Taille", where: "au nombril, ventre relâché" },
  { field: "hipsCm", label: "Tour de hanches", short: "Hanches", where: "au plus large des fesses" },
  { field: "thighCm", label: "Tour de cuisse", short: "Cuisse", where: "droite, à mi-hauteur" },
  { field: "armCm", label: "Tour de bras", short: "Bras", where: "droit, relâché, à mi-hauteur" },
];

export interface TapeTrend {
  lastCm: number;
  lastDate: IsoDate;
  /** Écart avec la mesure d'environ 4 semaines plus tôt (cm, négatif = baisse), `null` sans mesure assez ancienne. */
  deltaCm: number | null;
  /** Écart depuis la première mesure. */
  sinceStartCm: number | null;
}

export function tapeTrend(m: readonly BodyMeasure[], date: IsoDate, field: TapeField): TapeTrend | null {
  const w = m.filter((x) => x[field] != null && !x.retention && x.date <= date).sort((a, b) => a.date.localeCompare(b.date));
  const last = w.at(-1);
  if (!last) return null;
  const limit = addDays(last.date, -BODY_TREND.tapeCompareMinDays);
  const ref = [...w].reverse().find((x) => x.date <= limit);
  const first = w[0]!;
  return {
    lastCm: last[field]!,
    lastDate: last.date,
    deltaCm: ref ? round1(last[field]! - ref[field]!) : null,
    sinceStartCm: first.date < last.date ? round1(last[field]! - first[field]!) : null,
  };
}

export const waistTrend = (m: readonly BodyMeasure[], date: IsoDate) => tapeTrend(m, date, "waistCm");

export type CompositionField = "fatMassKg" | "fatPct" | "leanMassKg" | "muscleKg" | "waterKg" | "boneKg";

/** Moyenne sur 7 jours d'une mesure de composition (hors rétention), et écart avec la moyenne d'il y a 4 semaines. */
export function compositionTrend(m: readonly BodyMeasure[], date: IsoDate, field: CompositionField): { average: number; delta4w: number | null } | null {
  const window = (to: IsoDate) => m.filter((x) => x.date > addDays(to, -BODY_TREND.windowDays) && x.date <= to && !x.retention && x[field] != null).map((x) => x[field]!);
  const now = window(date);
  if (now.length < BODY_TREND.minWeighIns) return null;
  const then = window(addDays(date, -28));
  return { average: round1(avg(now)), delta4w: then.length >= BODY_TREND.minWeighIns ? round1(avg(now) - avg(then)) : null };
}

/** Lignes « composition » de la carte Suivi : masse grasse d'abord (c'est elle qu'on veut voir baisser), puis muscle, eau, os. */
export function compositionLines(m: readonly BodyMeasure[], date: IsoDate): string[] {
  const fr = (n: number) => String(n).replace(".", ",");
  const line = (label: string, field: CompositionField, unit: string): string | null => {
    const t = compositionTrend(m, date, field);
    return t ? `${label} : ${fr(t.average)} ${unit}${t.delta4w !== null ? ` (${signed(t.delta4w, unit)} en 4 semaines)` : ""}` : null;
  };
  const fat = line("Masse grasse", "fatMassKg", "kg");
  const pct = compositionTrend(m, date, "fatPct");
  return [
    fat && pct ? fat.replace(" kg", ` kg, ${fr(pct.average)} %`) : fat,
    line("Masse maigre", "leanMassKg", "kg"),
    line("Muscle", "muscleKg", "kg"),
    line("Eau", "waterKg", "kg"),
    line("Os", "boneKg", "kg"),
  ].filter((l): l is string => l !== null);
}

/** Une mesure marquée « rétention d'eau » dans les 7 derniers jours. */
export function retentionRecent(m: readonly BodyMeasure[], date: IsoDate): boolean {
  const from = addDays(date, -(BODY_TREND.windowDays - 1));
  return m.some((x) => x.retention && x.date >= from && x.date <= date);
}

const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${String(Math.abs(n)).replace(".", ",")} ${unit}`;

/** Lignes de suivi (« Mes progrès », bilan du dimanche) ; `tapeDue` : mensurations à prendre. */
export function bodyTrendLines(m: readonly BodyMeasure[], date: IsoDate, tapeDue: boolean): string[] {
  const lines: string[] = [];
  const wt = weightTrend(m, date);
  if (wt)
    lines.push(
      wt.pctPerWeek === null
        ? `Poids moyen sur 7 jours : ${String(wt.averageKg).replace(".", ",")} kg`
        : `Poids moyen sur 7 jours : ${String(wt.averageKg).replace(".", ",")} kg (${signed(wt.pctPerWeek, "%")} en une semaine)`,
    );
  for (const t of TAPES) {
    const ws = tapeTrend(m, date, t.field);
    if (!ws) continue;
    const parts = [`${t.label} : ${String(ws.lastCm).replace(".", ",")} cm`];
    if (ws.deltaCm !== null) parts.push(`${signed(ws.deltaCm, "cm")} en 4 semaines environ`);
    else if (ws.sinceStartCm !== null) parts.push(`${signed(ws.sinceStartCm, "cm")} depuis la première mesure`);
    lines.push(parts.join(", "));
  }
  if (retentionRecent(m, date)) lines.push("Mesures en rétention d'eau (autour des règles) écartées des tendances");
  if (tapeDue) lines.push("À mesurer le matin : taille, hanches, cuisse et bras");
  return lines;
}
