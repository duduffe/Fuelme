import { COOKED_STARCH_CARB_RATIO } from "./constants";
import type { IntraFueling } from "./dayPlan";

/**
 * La gourde de séance a une seule recette (Athlète, 24 décembre 2026 : ne plus rien avoir à décider) : eau, sirop de
 * citron, sel. Avant : « 50 à 75 g de glucides (gels, boisson) » et « 250 à 375 mg de sodium par bidon », à traduire
 * soi-même. Une c. à soupe (15 ml) de sirop de citron ordinaire = 10 à 11,5 g de glucides (65 à 77 g pour 100 ml, Open
 * Food Facts, 24 décembre 2026) ; une pincée de sel = 0,4 g, soit 155 mg de sodium environ.
 */
export const BOTTLE_ML = 500;
/** Une gourde par tranche de 75 min commencée : au-delà, le sirop y serait trop concentré pour bien passer. */
const BOTTLE_MIN = 75;
export const SYRUP = { spoonMl: 15, spoonCarbsG: 10.5, name: "sirop de citron" } as const;
const PINCH_SODIUM_MG = 155;

type Fueling = Pick<IntraFueling, "totalCarbsG" | "sodiumMgPerL" | "durationMin">;

export interface Bottle { count: number; syrupTbsp: number; saltPinches: number }

/** Sirop : le plus petit nombre entier de cuillères qui atteint le bas de la fourchette de la séance. */
export function bottleOf(f: Fueling): Bottle {
  const count = Math.max(1, Math.ceil(f.durationMin / BOTTLE_MIN));
  const sodiumMg = ((f.sodiumMgPerL[0] + f.sodiumMgPerL[1]) / 2) * (BOTTLE_ML / 1000);
  return { count, syrupTbsp: Math.ceil(f.totalCarbsG[0] / SYRUP.spoonCarbsG / count), saltPinches: Math.round(sodiumMg / PINCH_SODIUM_MG) };
}

/** « ta gourde : 500 ml d'eau, 5 c. à soupe de sirop de citron et 2 pincées de sel ». */
export function bottleText(f: Fueling): string {
  const { count, syrupTbsp, saltPinches } = bottleOf(f);
  const mix = `${BOTTLE_ML} ml d'eau, ${syrupTbsp} c. à soupe de ${SYRUP.name} et ${saltPinches} pincées de sel`;
  return count === 1 ? `ta gourde : ${mix}` : `tes ${count} gourdes, dans chacune : ${mix}`;
}

/** « 58 min », « 1 h », « 1 h 30 ». */
export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

const range = ([a, b]: readonly [number, number]) => (a === b ? `${a}` : `${a} à ${b}`);

/** Féculents cuits qui remplacent les glucides non pris pendant la séance, arrondis à 10 g au-dessus. */
const missedStarchG = (carbsG: number) => Math.ceil(carbsG / COOKED_STARCH_CARB_RATIO / 10) * 10;

/** Consigne de la gourde en clair, avec ce qu'elle apporte pour qui veut le savoir. */
export function fuelingText(f: Pick<IntraFueling, "title" | "carbsPerHour" | "totalCarbsG" | "sodiumMgPerL" | "durationMin" | "neededForEnergy">) {
  const { count, syrupTbsp, saltPinches } = bottleOf(f);
  return {
    title: `Pendant « ${f.title} » (${formatDuration(f.durationMin)})`,
    bottle: `Bois ${bottleText(f)}.`,
    why: `Cela fait ${Math.round(count * syrupTbsp * SYRUP.spoonCarbsG)} g de glucides sur la séance (repère : ${range(f.carbsPerHour)} g par heure) et environ ${saltPinches * PINCH_SODIUM_MG} mg de sodium par gourde.`,
    /** Rappel quand ces glucides tiennent la journée au-dessus de la limite d'énergie. */
    energy: f.neededForEnergy
      ? `Les glucides de la séance comptent dans ton énergie du jour. Sans eux, ajoute ${missedStarchG(f.totalCarbsG[0])} g de féculents cuits au repas suivant.`
      : null,
  };
}
