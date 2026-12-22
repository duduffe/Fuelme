import { BODY_TREND, type BodyMeasure } from "./bodyTrend";
import { CHECKPOINT, type Progress } from "./checkpoint";
import type { GoalMode } from "./goal";
import { addDays, type IsoDate } from "./time";

/**
 * Écran « Mes progrès » : courbe du poids moyen, rythme, victoires hors balance. Jamais de poids cible.
 */
export interface WeightPoint {
  date: IsoDate;
  /** Pesée du jour (hors rétention d'eau). */
  weightKg: number | null;
  /** Moyenne des 7 jours jusqu'à cette date, `null` sous 3 pesées. */
  averageKg: number | null;
}

/** Un point par jour de `from` à `to` ; les mesures en rétention d'eau sont écartées, comme dans les tendances. */
export function weightSeries(measures: readonly BodyMeasure[], from: IsoDate, to: IsoDate): WeightPoint[] {
  const byDate = new Map(measures.filter((m) => m.weightKg !== null && !m.retention).map((m) => [m.date, m.weightKg!]));
  const out: WeightPoint[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const window: number[] = [];
    for (let i = 0; i < BODY_TREND.windowDays; i++) {
      const w = byDate.get(addDays(date, -i));
      if (w !== undefined) window.push(w);
    }
    out.push({
      date,
      weightKg: byDate.get(date) ?? null,
      averageKg: window.length >= BODY_TREND.minWeighIns ? window.reduce((a, b) => a + b, 0) / window.length : null,
    });
  }
  return out;
}

export interface Pace {
  tone: "ok" | "neutral" | "warn";
  label: string;
  detail: string;
}

/**
 * Rythme sur 4 semaines, avec les seuils du point des 4 semaines : perte utile dès 0,25 % par semaine ou 1 cm de
 * taille, trop rapide au-delà de 0,5 % par semaine. En entretien, on ne juge pas le rythme.
 */
export function pace(progress: Progress, phase: GoalMode): Pace {
  if (phase === "entretien") return { tone: "neutral", label: "Entretien", detail: "Pas de déficit en ce moment : ton poids n'a pas à baisser." };
  const p = progress.weightPctPerWeek;
  if (p !== null && p < -CHECKPOINT.maxLossPctPerWeek)
    return { tone: "warn", label: "Trop rapide", detail: "Tu perds plus de 0,5 % par semaine : mange à ta faim, tes muscles en ont besoin." };
  if (progress.status === "perte") return { tone: "ok", label: "Dans le rythme", detail: "Perte régulière sur 4 semaines : on ne change rien." };
  if (progress.status === "stagnation") return { tone: "neutral", label: "Plus lent que prévu", detail: "Peu de changement sur 4 semaines. C'est fréquent, et ça s'ajuste au point des 4 semaines." };
  if (progress.status === "retention") return { tone: "neutral", label: "En attente", detail: "Rétention d'eau autour des règles : on attend des mesures comparables." };
  return { tone: "neutral", label: "Pas encore de tendance", detail: "Il faut 4 semaines de mesures : 3 pesées par semaine, ou le tour de taille chaque semaine." };
}

// ---------------------------------------------------------------------------------------------
// Vêtement repère
// ---------------------------------------------------------------------------------------------

export const GARMENT_FITS = ["ne_ferme_pas", "ferme_serre", "a_l_aise"] as const;
export type GarmentFit = (typeof GARMENT_FITS)[number];
export const GARMENT_FIT_LABEL: Record<GarmentFit, string> = { ne_ferme_pas: "Ne ferme pas", ferme_serre: "Ferme, serré", a_l_aise: "À l'aise" };
/** Un essai par mois : assez espacé pour voir un changement. */
export const GARMENT_EVERY_DAYS = 28;

export interface GarmentCheck {
  date: IsoDate;
  fit: GarmentFit;
}

/** Prochain essai du vêtement repère : 4 semaines après le dernier, tout de suite s'il n'y en a pas. */
export function nextGarmentCheck(checks: readonly GarmentCheck[], today: IsoDate): { due: boolean; on: IsoDate } {
  const last = [...checks].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const on = last ? addDays(last.date, GARMENT_EVERY_DAYS) : today;
  return { due: on <= today, on };
}

// ---------------------------------------------------------------------------------------------
// Victoires hors balance
// ---------------------------------------------------------------------------------------------

export interface Victory {
  date: IsoDate;
  icon: string;
  text: string;
}

export const VICTORY_RULES = {
  /** Une victoire tous les 2 cm de tour de taille en moins depuis la première mesure. */
  waistStepCm: 2,
} as const;

/** Victoires déjà acquises, de la plus récente à la plus ancienne. Jamais liées au poids. */
export function victories(a: {
  measures: readonly BodyMeasure[];
  /** Paliers de la série « Repas » déjà félicités. */
  streaks: readonly { date: IsoDate; at: number }[];
  garment: { label: string; checks: readonly GarmentCheck[] };
}): Victory[] {
  const out: Victory[] = [];
  const waist = a.measures.filter((m) => m.waistCm !== null && !m.retention).sort((x, y) => x.date.localeCompare(y.date));
  const first = waist[0]?.waistCm ?? null;
  if (first !== null) {
    let step = 0;
    for (const m of waist) {
      const reached = Math.floor((first - m.waistCm! + 1e-9) / VICTORY_RULES.waistStepCm);
      if (reached > step) {
        step = reached;
        out.push({ date: m.date, icon: "📏", text: `Tour de taille : −${step * VICTORY_RULES.waistStepCm} cm` });
      }
    }
  }
  for (const s of a.streaks) out.push({ date: s.date, icon: "🔥", text: `Série repas : ${s.at} jours` });
  for (const [fit, text] of [["ferme_serre", "il ferme !"], ["a_l_aise", "à l'aise dedans !"]] as const) {
    const c = [...a.garment.checks].sort((x, y) => x.date.localeCompare(y.date)).find((x) => x.fit === fit);
    if (c) out.push({ date: c.date, icon: "👖", text: `${a.garment.label} : ${text}` });
  }
  return out.sort((x, y) => y.date.localeCompare(x.date));
}

