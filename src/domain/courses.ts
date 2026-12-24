import { clearWheyPowderG, DAIRY_DESSERT_PREFIX } from "./constants";
import type { DayPlan, Intake } from "./dayPlan";
import { FAT_BUDGET, withFats, type FatRecipe } from "./fatBudget";
import type { ShoppingItem, Store } from "./shopping";
import type { MealSlot } from "./types";

/**
 * « Que les repas soient bons et pas composés uniquement d'un plat complet, mais un repas avec entrée ou dessert
 * ou fromage » (Athlète, 12 décembre 2026). Déjeuner et dîner ont toujours au moins deux temps :
 * - l'entrée de crudités (note du plan, cadre Riché), sauf avant un effort ou en anticipation J-1 ;
 * - le laitage en dessert quand la fiche le prévoit pour la leucine (skyr, yaourt, ou fromage) ;
 * - sinon, quand il n'y a ni entrée ni laitage, un fruit mûr ou une compote (digeste avant l'effort).
 * Une seule réponse à chaque fois (24 décembre 2026) : du skyr, ou une compote ; plus de « ou ».
 */
export const ENTREE_PREFIX = "Entrée : crudités";
export const CRUDITES_PER_MEAL_G = 100;
const MAIN: readonly string[] = ["dejeuner", "diner"];

type CourseRecipe = { ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number } | null | undefined;

/** Laitage en dessert de l'Athlète (complément de leucine du catalogue) : grammes par repas, 0 s'il n'y en a pas. */
export function dairyDessertG(r: CourseRecipe): number {
  const i = r?.ingredients?.find((x) => x.name.startsWith(DAIRY_DESSERT_PREFIX));
  return i ? Math.round(i.quantity / Math.max(1, r?.yield_athlete_meals ?? 1)) : 0;
}

export function mealCourses(intake: Pick<Intake, "kind" | "notes">, recipe: CourseRecipe): { entree: boolean; dessert: string | null } {
  if (!MAIN.includes(intake.kind)) return { entree: false, dessert: null };
  const entree = intake.notes.some((n) => n.startsWith(ENTREE_PREFIX));
  const dairy = dairyDessertG(recipe);
  if (dairy > 0) return { entree, dessert: `${dairy} g de skyr` };
  return { entree, dessert: entree ? null : "1 compote sans sucres ajoutés" };
}

export interface ShoppingExtra { name: string; quantity: number; unit: ShoppingItem["unit"]; store: Store; pantry: boolean; source: string }

/**
 * Ce que le plan prescrit en dehors des fiches, à acheter aussi (Athlète : « que j'aurai bien de quoi faire les
 * courses ») : crudités des entrées, huile de colza à cru, noix, compotes des desserts, Clear Whey des tampons et des
 * shakers, compotes et bananes des tampons. Parts de l'Athlète seulement, comme les féculents Lego.
 */
export function weekExtras(days: readonly { plan: Pick<DayPlan, "intakes" | "isTravelDay"> & Partial<Pick<DayPlan, "targets">>; recipes: Partial<Record<MealSlot, CourseRecipe & Partial<NonNullable<FatRecipe>>>> }[]): ShoppingExtra[] {
  let entrees = 0, desserts = 0, wheyG = 0, compotes = 0, bananas = 0, oilMl = 0, nutsG = 0;
  for (const { plan: base, recipes } of days) {
    if (base.isTravelDay) continue;
    const plan = withFats(base, recipes);
    const fats = plan.intakes.flatMap((i) => (i.fat ? [i.fat] : []));
    // Menu incomplet : 2 c. à s. par jour, la dose habituelle.
    oilMl += plan.intakes.every((i) => i.fat === undefined) ? FAT_BUDGET.omega3MinG : fats.reduce((t, f) => t + f.oilTbsp * FAT_BUDGET.tablespoonG, 0);
    nutsG += fats.reduce((t, f) => t + f.nutsG, 0);
    for (const i of plan.intakes) {
      if (MAIN.includes(i.kind)) {
        const c = mealCourses(i, recipes[i.kind as MealSlot]);
        if (c.entree) entrees += 1;
        if (c.dessert && !c.dessert.includes("skyr")) desserts += 1;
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
  if (bananas > 0) out.push({ name: "banane", quantity: Math.ceil(bananas), unit: "piece", store: "grand_frais", pantry: false, source: "Tampons du matin (½ banane)" });
  if (compotes + desserts > 0)
    out.push({
      name: "compote sans sucres ajoutés (gourdes)", quantity: compotes + desserts, unit: "piece", store: "gms", pantry: false,
      source: [compotes > 0 ? `Tampons avant séance : ${compotes}` : null, desserts > 0 ? `Desserts des repas sans entrée : ${desserts}` : null].filter(Boolean).join(" ; "),
    });
  if (oilMl > 0) out.push({ name: "huile de colza vierge (à cru)", quantity: oilMl, unit: "ml", store: "gms", pantry: true, source: "Entrées et assaisonnement de la semaine" });
  if (nutsG > 0) out.push({ name: "cerneaux de noix", quantity: nutsG, unit: "g", store: "gms", pantry: true, source: "Bons lipides de la semaine, à la collation" });
  if (wheyG > 0) out.push({ name: "Clear Whey (tampons et shakers)", quantity: wheyG, unit: "g", store: "en_ligne", pantry: true, source: "Tampons et shakers de la semaine" });
  return out;
}
