import type { MealSlot } from "./types";

/** Budget lipidique quotidien des plats planifiés (part athlète). */
export const FAT_BUDGET = {
  /** Cible journalière par défaut (Jour Rouge, 70–80 g) ; sinon milieu de la plage du type de journée (`DAY_TARGETS`). */
  target: 75,
  /** Plafond journalier par défaut, huile crue comprise ; sinon haut de la plage du type de journée. */
  dailyCap: 80,
  /** Oméga-3 sans poisson gras : au moins 2 c. à s. d'huile de colza / lin / noix crue par jour. */
  omega3MinG: 20,
  /** Plats planifiés : au plus plafond − oméga-3 (place pour les 2 c. à s. d'huile crue). */
  dishesCap: 60,
  /** Repas « dense en lipides » : au plus un par jour. */
  denseAbove: 14,
  /** Créneau « lipides allégés » (avant grosse séance en Jour Rouge, dîner J-1). */
  lowFatSlotMax: 12,
  /** 1 c. à soupe d'huile crue ≈ 10 g de lipides. */
  tablespoonG: 10,
} as const;

/** Noix, amandes : environ 65 g de lipides pour 100 g. */
const NUTS_FAT_RATIO = 0.65;

export type OilStatus = "huile" | "noix" | "quota" | "surplus";

export interface OilAdvice {
  sumFatG: number;
  marginG: number;
  status: OilStatus;
  tablespoons: number | null;
  slots: MealSlot[];
  /** Rattrapage en fruits à coque (g de lipides) quand le déjeuner ET le dîner sont allégés. */
  nutsFatG?: number;
  text: string;
}

const fmt = (n: number) => String(n).replace(".", ",");

/**
 * « Marge Huile Crue » (cadre Riché) : huile de colza / lin / noix, à cru uniquement (oméga-3), à
 * ajouter aux plats planifiés du jour pour viser 75 g de lipides, au moins 2 c. à s. (20 g) tant que
 * le plafond de 80 g n'est pas atteint ; arrondi à la demi-cuillère la plus proche sous le plafond, réparti sur les
 * repas non allégés (rattrapage au dîner quand le déjeuner précède la séance).
 * `null` si le déjeuner ou le dîner n'est pas planifié.
 */
export function oilMargin(
  fatBySlot: Partial<Record<MealSlot, number>>,
  lowFatSlots: Iterable<MealSlot>,
  /** Plage de lipides du jour (type de journée, 60 à 80 g) : milieu visé, haut = plafond. Défaut : 70–80 g. */
  dayRange: readonly [number, number] = [70, 80],
): OilAdvice | null {
  const target = (dayRange[0] + dayRange[1]) / 2;
  const cap = dayRange[1];
  const values = Object.values(fatBySlot).filter((v): v is number => typeof v === "number");
  // Sans déjeuner ET dîner planifiés, la marge serait gonflée : pas de consigne.
  if (values.length === 0 || fatBySlot.dejeuner === undefined || fatBySlot.diner === undefined) return null;
  const sum = Math.round(values.reduce((s, v) => s + v, 0) * 10) / 10;
  const margin = Math.round((target - sum) * 10) / 10;
  const low = new Set(lowFatSlots);
  const slots: MealSlot[] = (["dejeuner", "diner"] as const).filter((s) => !low.has(s));
  const base = { sumFatG: sum, marginG: margin, slots };

  if (sum > cap)
    return { ...base, status: "surplus", tablespoons: null, slots: [], text: `Surplus lipides (+${fmt(Math.round((sum - cap) * 10) / 10)} g)` };
  // Déjeuner ET dîner allégés (grosse séance l'après-midi, puis une autre le lendemain matin) : sans rattrapage,
  // la journée perd 30 à 50 g de lipides et passe sous le seuil d'énergie. Les lipides manquants se prennent
  // loin de la séance, en noix ou amandes (≈ 65 g de lipides pour 100 g), au petit-déjeuner ou à la collation.
  const away = (["petit_dejeuner", "collation"] as const).filter((s) => !low.has(s) && typeof fatBySlot[s] === "number");
  if (slots.length === 0 && away.length > 0) {
    const fat = Math.min(Math.round(Math.max(margin, FAT_BUDGET.omega3MinG) / 5), Math.floor((cap - sum) / 5)) * 5;
    if (fat >= 5) {
      const nuts = Math.round(fat / NUTS_FAT_RATIO / 5) * 5;
      const where = away.length === 2 ? "au petit-déjeuner et à la collation" : away[0] === "petit_dejeuner" ? "au petit-déjeuner" : "à la collation";
      return { ...base, status: "noix", tablespoons: null, slots: [...away], nutsFatG: fat, text: `Repas allégés aujourd'hui (grosse séance) : ~${nuts} g de noix ou d'amandes ${where}, pour garder les lipides du jour` };
    }
  }
  if (slots.length === 0)
    return { ...base, status: "quota", tablespoons: null, slots: [], text: "Repas allégés aujourd'hui (grosse séance) → pas d'huile ajoutée" };
  const grams = Math.min(Math.max(margin, FAT_BUDGET.omega3MinG), cap - sum);
  // Demi-cuillère la plus proche, sans dépasser le plafond du jour (la plage d'un Jour Vert ne fait que 5 g).
  const tbsp = Math.min(Math.round((grams / FAT_BUDGET.tablespoonG) * 2), Math.floor(((cap - sum) / FAT_BUDGET.tablespoonG) * 2)) / 2;
  if (tbsp >= 0.5) {
    const where = slots.length === 2 ? "à répartir midi/soir" : slots[0] === "dejeuner" ? "au déjeuner" : "au dîner";
    const short = tbsp * FAT_BUDGET.tablespoonG < FAT_BUDGET.omega3MinG ? " (plats déjà riches : oméga-3 incomplets)" : "";
    return {
      ...base, status: "huile", tablespoons: tbsp,
      // Au-delà de 2 c. à s. (oméga-3), le reste se prend au choix : fromage, avocat, noix (« on peut aussi prendre
      // du fromage », Athlète, 12 décembre 2026) plutôt que 4 à 5 cuillerées d'huile par jour.
      text: tbsp > 2
        ? `Bons lipides : 2 c. à s. d'huile de colza, lin ou noix, à cru (oméga-3), ${where} ; puis ~${fmt((tbsp - 2) * FAT_BUDGET.tablespoonG)} g de lipides au choix : 30 g de fromage (9 g), ½ avocat (15 g), 20 g de noix (13 g) ou 1 c. à s. d'huile (10 g)`
        : `Bons lipides : ~${fmt(tbsp)} c. à s. d'huile de colza, lin ou noix, à cru (oméga-3), ${where}${short}`,
    };
  }
  return { ...base, status: "quota", tablespoons: null, slots: [], text: "Plafond lipides atteint via les plats → pas d'huile ajoutée" };
}

/**
 * Part de l'huile crue conseillée revenant à un repas (g de lipides) : la consigne du jour répartie
 * à parts égales sur les repas non allégés. 0 hors déjeuner / dîner, ou sans consigne d'huile.
 * Figée à la validation du repas pour l'estimation de l'apport (EA).
 */
export function oilShareG(advice: OilAdvice | null, slot: string): number {
  if (!advice || !(advice.slots as readonly string[]).includes(slot)) return 0;
  if (advice.status === "noix" && advice.nutsFatG) return Math.round((advice.nutsFatG / advice.slots.length) * 10) / 10;
  if (advice.status !== "huile" || advice.tablespoons === null) return 0;
  return Math.round(((advice.tablespoons * FAT_BUDGET.tablespoonG) / advice.slots.length) * 10) / 10;
}
