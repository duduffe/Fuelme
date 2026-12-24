import { COOKED_STARCH_CARB_RATIO } from "./constants";
import type { IntraFueling } from "./dayPlan";

/** Bidon de référence pour traduire la concentration de sodium en quantité concrète. */
export const BOTTLE_ML = 500;

const range = ([a, b]: readonly [number, number]) => (a === b ? `${a}` : `${a}–${b}`);
const fmtMg = (n: number) => n.toLocaleString("fr-FR");

/** « 58 min », « 1 h », « 1 h 30 ». */
export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

/** Féculents cuits qui remplacent les glucides non pris pendant la séance, arrondis à 10 g au-dessus. */
const missedStarchG = (carbsG: number) => Math.ceil(carbsG / COOKED_STARCH_CARB_RATIO / 10) * 10;

/**
 * Consigne de fueling intra-effort en clair. Le sodium est une CONCENTRATION (mg par litre de boisson),
 * pas un total à atteindre : on la traduit par bidon de 500 ml, la quantité à mettre dans chaque bidon
 * bu pendant la séance.
 */
export function fuelingText(f: Pick<IntraFueling, "title" | "carbsPerHour" | "totalCarbsG" | "sodiumMgPerL" | "durationMin" | "neededForEnergy">) {
  const perBottle = [Math.round((f.sodiumMgPerL[0] * BOTTLE_ML) / 1000), Math.round((f.sodiumMgPerL[1] * BOTTLE_ML) / 1000)] as const;
  return {
    title: `Pendant « ${f.title} » (${formatDuration(f.durationMin)})`,
    carbs: `Glucides : ${range(f.carbsPerHour)} g par heure, soit ${range(f.totalCarbsG)} g sur la séance (gels, boisson)`,
    /** Rappel quand ces glucides tiennent la journée au-dessus de la limite d'énergie. */
    energy: f.neededForEnergy
      ? `Ces glucides comptent dans ton énergie du jour. Si tu ne les prends pas, ajoute ${missedStarchG(f.totalCarbsG[0])} g de féculents cuits au repas suivant.`
      : null,
    sodium: `Sodium : ${fmtMg(perBottle[0])}–${fmtMg(perBottle[1])} mg dans chaque bidon de ${BOTTLE_ML} ml (${fmtMg(f.sodiumMgPerL[0])}–${fmtMg(f.sodiumMgPerL[1])} mg par litre)`,
    sodiumHelp:
      "C'est une dose par bidon, pas un total pour la séance : 1 bidon = 1 dose. Regarde sur l'emballage de tes électrolytes combien de mg de sodium contient un comprimé ou un sachet, et mets-en la quantité qui tombe dans la fourchette.",
  };
}
