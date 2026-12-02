import type { MealSlot } from "./types";

/** Budget lipidique quotidien des plats planifiés (part athlète). */
export const FAT_BUDGET = {
  /** Cible pour la marge « huile crue ». */
  target: 70,
  /** Plafond journalier des plats planifiés. */
  dailyCap: 75,
  /** Repas « dense en lipides » : au plus un par jour. */
  denseAbove: 14,
  /** Créneau « lipides allégés » (avant grosse séance en Jour Rouge, dîner J-1). */
  lowFatSlotMax: 12,
  /** 1 c. à soupe d'huile crue ≈ 10 g de lipides. */
  tablespoonG: 10,
} as const;

export type OilStatus = "huile" | "quota" | "surplus";

export interface OilAdvice {
  sumFatG: number;
  marginG: number;
  status: OilStatus;
  tablespoons: number | null;
  slots: ("dejeuner" | "diner")[];
  text: string;
}

const fmt = (n: number) => String(n).replace(".", ",");

/**
 * « Marge Huile Crue » : 70 g − lipides des plats planifiés du jour, traduite en cuillères à soupe
 * d'huile crue (arrondi à la demi-cuillère inférieure), à répartir sur les repas non allégés.
 * `null` si aucun plat n'est planifié ce jour-là.
 */
export function oilMargin(fatBySlot: Partial<Record<MealSlot, number>>, lowFatSlots: Iterable<MealSlot>): OilAdvice | null {
  const values = Object.values(fatBySlot).filter((v): v is number => typeof v === "number");
  // Sans déjeuner ET dîner planifiés, la marge serait gonflée : pas de consigne.
  if (values.length === 0 || fatBySlot.dejeuner === undefined || fatBySlot.diner === undefined) return null;
  const sum = Math.round(values.reduce((s, v) => s + v, 0) * 10) / 10;
  const margin = Math.round((FAT_BUDGET.target - sum) * 10) / 10;
  const low = new Set(lowFatSlots);
  const slots = (["dejeuner", "diner"] as const).filter((s) => !low.has(s));
  const base = { sumFatG: sum, marginG: margin, slots };

  if (sum > FAT_BUDGET.dailyCap)
    return { ...base, status: "surplus", tablespoons: null, slots: [], text: `Surplus lipides (+${fmt(Math.round((sum - FAT_BUDGET.dailyCap) * 10) / 10)} g)` };
  if (margin >= FAT_BUDGET.tablespoonG && slots.length === 0)
    return { ...base, status: "quota", tablespoons: null, slots: [], text: "Repas allégés aujourd'hui (grosse séance) → pas d'huile ajoutée" };
  if (margin >= FAT_BUDGET.tablespoonG) {
    const tbsp = Math.floor((margin / FAT_BUDGET.tablespoonG) * 2) / 2;
    const where = slots.length === 2 ? "à répartir midi/soir" : slots[0] === "dejeuner" ? "au déjeuner" : "au dîner";
    return { ...base, status: "huile", tablespoons: tbsp, text: `Marge bons lipides : +${fmt(margin)} g → ajouter ~${fmt(tbsp)} c. à s. d'huile crue (colza/olive) ${where}` };
  }
  return { ...base, status: "quota", tablespoons: null, slots: [], text: "Quota lipides atteint via les plats → pas d'huile ajoutée" };
}

/**
 * Part de l'huile crue conseillée revenant à un repas (g de lipides) : la consigne du jour répartie
 * à parts égales sur les repas non allégés. 0 hors déjeuner / dîner, ou sans consigne d'huile.
 * Figée à la validation du repas pour l'estimation de l'apport (EA).
 */
export function oilShareG(advice: OilAdvice | null, slot: string): number {
  if (!advice || advice.status !== "huile" || advice.tablespoons === null) return 0;
  if (!(advice.slots as readonly string[]).includes(slot)) return 0;
  return Math.round(((advice.tablespoons * FAT_BUDGET.tablespoonG) / advice.slots.length) * 10) / 10;
}
