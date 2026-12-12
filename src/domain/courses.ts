import { clearWheyPowderG } from "./constants";
import { dairyDessertG } from "./daySummary";
import type { DayPlan, Intake } from "./dayPlan";
import type { ShoppingItem, Store } from "./shopping";
import type { MealSlot } from "./types";

/**
 * « Que les repas soient bons et pas composés uniquement d'un plat complet, mais un repas avec entrée ou dessert
 * ou fromage » (Athlète, 12 décembre 2026). Déjeuner et dîner ont toujours au moins deux temps :
 * - l'entrée de crudités (note du plan, cadre Riché), sauf avant un effort ou en anticipation J-1 ;
 * - le laitage en dessert quand la fiche le prévoit pour la leucine (skyr, yaourt, ou fromage) ;
 * - sinon, quand il n'y a ni entrée ni laitage, un fruit mûr ou une compote (digeste avant l'effort).
 * Le fromage se prend aussi sur la marge de bons lipides du jour (`oilMargin`).
 */
export const ENTREE_PREFIX = "Entrée : crudités";
export const CRUDITES_PER_MEAL_G = 100;
const MAIN: readonly string[] = ["dejeuner", "diner"];

type CourseRecipe = { ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number } | null | undefined;

export function mealCourses(intake: Pick<Intake, "kind" | "notes">, recipe: CourseRecipe): { entree: boolean; dessert: string | null } {
  if (!MAIN.includes(intake.kind)) return { entree: false, dessert: null };
  const entree = intake.notes.some((n) => n.startsWith(ENTREE_PREFIX));
  const dairy = dairyDessertG(recipe);
  if (dairy > 0) return { entree, dessert: `Dessert : ${dairy} g de skyr ou de fromage blanc (ou 1 yaourt, ou 20 g de fromage), pour la leucine` };
  return { entree, dessert: entree ? null : "Dessert : 1 fruit mûr ou 1 compote sans sucres ajoutés" };
}

export interface ShoppingExtra { name: string; quantity: number; unit: ShoppingItem["unit"]; store: Store; pantry: boolean; source: string }

/**
 * Ce que le plan prescrit en dehors des fiches, à acheter aussi (Athlète : « que j'aurai bien de quoi faire les
 * courses ») : crudités des entrées, huile de colza à cru, fruits des desserts, Clear Whey des tampons et des
 * shakers, compotes et bananes des tampons. Parts de l'Athlète seulement, comme les féculents Lego.
 */
export function weekExtras(days: readonly { plan: Pick<DayPlan, "intakes" | "isTravelDay">; recipes: Partial<Record<MealSlot, CourseRecipe>> }[]): ShoppingExtra[] {
  let entrees = 0, fruits = 0, wheyG = 0, compotes = 0, bananas = 0, oilDays = 0;
  for (const { plan, recipes } of days) {
    if (plan.isTravelDay) continue;
    oilDays += 1;
    for (const i of plan.intakes) {
      if (MAIN.includes(i.kind)) {
        const c = mealCourses(i, recipes[i.kind as MealSlot]);
        if (c.entree) entrees += 1;
        if (c.dessert && !c.dessert.includes("skyr")) fruits += 1;
      } else if (i.kind === "tampon" || i.kind === "tampon_seance") {
        wheyG += clearWheyPowderG(i.protein.value);
        // Tampon du matin avec glucides : ½ banane + compote ; mini-tampon avant du cardio : 1 compote.
        if (i.carbsG > 0) compotes += 1;
        if (i.kind === "tampon" && i.carbsG > 0) bananas += 0.5;
      } else if (i.kind === "shaker") wheyG += clearWheyPowderG(i.protein.value);
    }
  }
  const out: ShoppingExtra[] = [];
  if (entrees > 0) out.push({ name: "crudités pour les entrées (salade, carottes, tomates, concombre, endives)", quantity: entrees * CRUDITES_PER_MEAL_G, unit: "g", store: "grand_frais", pantry: false, source: `Entrées de l'Athlète : ${entrees} repas × ${CRUDITES_PER_MEAL_G} g (compter plus pour la famille)` });
  if (fruits > 0) out.push({ name: "fruits mûrs ou compotes (desserts)", quantity: fruits, unit: "piece", store: "grand_frais", pantry: false, source: `Desserts des repas sans entrée : ${fruits}` });
  if (bananas > 0) out.push({ name: "banane", quantity: Math.ceil(bananas), unit: "piece", store: "grand_frais", pantry: false, source: "Tampons du matin (½ banane)" });
  if (compotes > 0) out.push({ name: "compote sans sucres ajoutés (gourdes)", quantity: compotes, unit: "piece", store: "gms", pantry: false, source: `Tampons avant séance : ${compotes}` });
  if (oilDays > 0) out.push({ name: "huile de colza vierge (à cru)", quantity: oilDays * 20, unit: "ml", store: "gms", pantry: true, source: "Entrées et assaisonnement : 2 c. à s. par jour" });
  if (wheyG > 0) out.push({ name: "Clear Whey (tampons et shakers)", quantity: wheyG, unit: "g", store: "en_ligne", pantry: true, source: "Tampons et shakers de la semaine" });
  return out;
}
