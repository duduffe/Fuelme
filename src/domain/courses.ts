import { clearWheyPowderG, DAIRY_DESSERT_PREFIX, PRE_EFFORT_BUFFER, PRE_SESSION_BUFFER, RIDE_SWIM_CHAIN } from "./constants";
import { cruditeFor } from "./crudites";
import type { DayPlan, Intake } from "./dayPlan";
import { FAT_BUDGET, isReadyLunch, withFats, type FatRecipe } from "./fatBudget";
import { bottleOf, RIDE_DRINK, rideBananas, rideDrink, SYRUP } from "./fuelingText";
import type { ShoppingItem, Store } from "./shopping";
import type { IsoDate } from "./time";
import type { MealSlot } from "./types";

/**
 * « Que les repas soient bons et pas composés uniquement d'un plat complet, mais un repas avec entrée ou dessert
 * ou fromage » (Athlète, 12 décembre 2026). Déjeuner et dîner ont toujours au moins deux temps :
 * - l'entrée de crudités (`Intake.starter`, cadre Riché), sauf avant un effort ou en anticipation J-1 ;
 * - le laitage en dessert quand la fiche le prévoit pour la leucine (skyr, yaourt, ou fromage) ;
 * - sinon, quand il n'y a ni entrée ni laitage, un fruit mûr ou une compote (digeste avant l'effort).
 * Une seule réponse à chaque fois (24 décembre 2026) : du skyr, ou une compote ; plus de « ou ».
 */
const MAIN: readonly string[] = ["dejeuner", "diner"];

type CourseRecipe = { ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number; sos_kind?: string | null } | null | undefined;

/** Laitage en dessert de l'Athlète (complément de leucine du catalogue) : grammes par repas, 0 s'il n'y en a pas. */
export function dairyDessertG(r: CourseRecipe): number {
  const i = r?.ingredients?.find((x) => x.name.startsWith(DAIRY_DESSERT_PREFIX));
  return i ? Math.round(i.quantity / Math.max(1, r?.yield_athlete_meals ?? 1)) : 0;
}

export function mealCourses(intake: Pick<Intake, "kind" | "starter">, recipe: CourseRecipe): { entree: boolean; dessert: string | null } {
  if (!MAIN.includes(intake.kind) || isReadyLunch(recipe)) return { entree: false, dessert: null };
  const entree = intake.starter !== undefined;
  const dairy = dairyDessertG(recipe);
  if (dairy > 0) return { entree, dessert: `${dairy} g de skyr` };
  return { entree, dessert: entree ? null : "1 compote sans sucres ajoutés" };
}

const COMPOTE = "compote sans sucres ajoutés (gourdes)";
/** Les noix que le plan ajoute à une prise. */
export const NUTS = "cerneaux de noix";
export interface IntakeExtra { name: string; quantity: number; unit: "g" | "piece" }

/**
 * Le frais qu'une prise demande en dehors de sa fiche : la crudité de l'entrée, la compote ou la demi-banane. Une
 * seule source pour les deux bouts : acheté par `weekExtras`, sorti de « Mon frigo » quand la prise est mangée.
 */
export function intakeExtras(date: IsoDate, i: Pick<Intake, "kind" | "starter"> & Partial<Pick<Intake, "carbsG">>, recipe: CourseRecipe, without: readonly string[] = []): IntakeExtra[] {
  const out: IntakeExtra[] = [];
  const compotes = (quantity: number) => { if (quantity > 0) out.push({ name: COMPOTE, quantity, unit: "piece" }); };
  if (i.kind === "dejeuner" || i.kind === "diner") {
    const { entree, dessert } = mealCourses(i, recipe);
    const crudite = entree ? cruditeFor(date, i.kind, without) : null;
    if (crudite) out.push({ name: crudite.buy, quantity: crudite.grams, unit: "g" });
    compotes(dessert && !dessert.includes("skyr") ? 1 : 0);
  } else if ((i.kind === "tampon" || i.kind === "tampon_seance") && i.carbsG) {
    // Avant une séance à jeun : ½ banane et 1 compote ; avant du cardio dans la journée : 1 compote (2 en phase lutéale).
    const usual = i.kind === "tampon" ? PRE_EFFORT_BUFFER.carbs.carbsG : PRE_SESSION_BUFFER.cardio.carbsG;
    if (i.kind === "tampon") out.push({ name: "banane", quantity: 0.5, unit: "piece" });
    compotes(i.carbsG > usual ? 2 : 1);
  }
  return out;
}

/** Les bananes des longues sorties vélo du jour : achetées par `weekExtras`, sorties du frigo avec le dîner. */
export function rideExtras(plan: Partial<Pick<DayPlan, "intraFueling">>): IntakeExtra[] {
  const quantity = (plan.intraFueling ?? []).reduce((t, f) => t + rideBananas(f), 0);
  return quantity > 0 ? [{ name: "banane", quantity, unit: "piece" }] : [];
}

export interface ShoppingExtra { name: string; quantity: number; unit: ShoppingItem["unit"]; store: Store; pantry: boolean; source: string }

/**
 * Ce que le plan prescrit en dehors des fiches, à acheter aussi (Athlète : « que j'aurai bien de quoi faire les
 * courses ») : crudités des entrées, huile de colza à cru, noix, compotes des desserts, Clear Whey des tampons et des
 * shakers, compotes et bananes des tampons, sirop des gourdes de séance. Parts de l'Athlète seulement, comme les féculents Lego.
 */
export function weekExtras(days: readonly { plan: Pick<DayPlan, "date" | "intakes" | "isTravelDay"> & Partial<Pick<DayPlan, "targets" | "intraFueling" | "without">>; recipes: Partial<Record<MealSlot, CourseRecipe & Partial<NonNullable<FatRecipe>>>> }[]): ShoppingExtra[] {
  /** Crudités et bananes par nom ; compotes à part, avec leur moment. */
  const fresh = new Map<string, { total: number; each: number }>();
  const compotes = { seances: 0, desserts: 0 };
  let rideBananaCount = 0, drinkCarbsG = 0;
  let wheyG = 0, oilMl = 0, nutsG = 0, syrupTbsp = 0;
  for (const { plan: base, recipes } of days) {
    if (base.isTravelDay) continue;
    const plan = withFats(base, recipes);
    const fats = plan.intakes.flatMap((i) => (i.fat ? [i.fat] : []));
    // Menu incomplet : 2 c. à s. par jour, la dose habituelle.
    oilMl += plan.intakes.every((i) => i.fat === undefined) ? FAT_BUDGET.omega3MinG : fats.reduce((t, f) => t + f.oilTbsp * FAT_BUDGET.tablespoonG, 0);
    nutsG += fats.reduce((t, f) => t + f.nutsG, 0);
    for (const f of plan.intraFueling ?? []) {
      const drink = rideDrink(f);
      if (drink) {
        drinkCarbsG += drink.carbsG;
        continue;
      }
      const b = bottleOf(f);
      syrupTbsp += b.count * b.syrupTbsp;
    }
    for (const x of rideExtras(plan)) rideBananaCount += x.quantity;
    for (const i of plan.intakes) {
      for (const x of intakeExtras(plan.date, i, recipes[i.kind as MealSlot], plan.without)) {
        if (x.name === COMPOTE) compotes[MAIN.includes(i.kind) ? "desserts" : "seances"] += x.quantity;
        else fresh.set(x.name, { total: (fresh.get(x.name)?.total ?? 0) + x.quantity, each: x.quantity });
      }
      if (i.kind === "tampon" || i.kind === "tampon_seance" || i.kind === "shaker") wheyG += clearWheyPowderG(i.protein.value);
      else if (i.kind === "pont") syrupTbsp += RIDE_SWIM_CHAIN.bridgeSyrupTbsp;
    }
  }
  const out: ShoppingExtra[] = [];
  const morning = Math.ceil(fresh.get("banane")?.total ?? 0);
  if (morning + rideBananaCount > 0)
    out.push({
      name: "banane", quantity: morning + rideBananaCount, unit: "piece", store: "grand_frais", pantry: false,
      source: [morning > 0 ? "Avant les séances du matin (½ banane)" : null, rideBananaCount > 0 ? `Pendant les longues sorties vélo : ${rideBananaCount}` : null].filter(Boolean).join(" ; "),
    });
  for (const [name, n] of fresh)
    if (name !== "banane")
      out.push({ name, quantity: n.total, unit: "g", store: "grand_frais", pantry: false, source: `Entrées de l'Athlète : ${n.total / n.each} repas × ${n.each} g (compter plus pour la famille)` });
  if (compotes.seances + compotes.desserts > 0)
    out.push({
      name: COMPOTE, quantity: compotes.seances + compotes.desserts, unit: "piece", store: "gms", pantry: false,
      source: [compotes.seances > 0 ? `Avant les séances : ${compotes.seances}` : null, compotes.desserts > 0 ? `Desserts des repas sans entrée : ${compotes.desserts}` : null].filter(Boolean).join(" ; "),
    });
  if (oilMl > 0) out.push({ name: "huile de colza vierge (à cru)", quantity: oilMl, unit: "ml", store: "gms", pantry: true, source: "Entrées et assaisonnement de la semaine" });
  if (nutsG > 0) out.push({ name: NUTS, quantity: nutsG, unit: "g", store: "gms", pantry: true, source: "Bons lipides de la semaine, à la collation" });
  if (drinkCarbsG > 0) out.push({ name: `${RIDE_DRINK} en poudre (en grammes de glucides)`, quantity: drinkCarbsG, unit: "g", store: "en_ligne", pantry: true, source: "Longues sorties vélo" });
  if (syrupTbsp > 0) out.push({ name: `${SYRUP.name} (avec sucre, pas « zéro »)`, quantity: syrupTbsp * SYRUP.spoonMl, unit: "ml", store: "gms", pantry: true, source: "Gourdes des séances" });
  if (wheyG > 0) out.push({ name: "Clear Whey", quantity: wheyG, unit: "g", store: "en_ligne", pantry: true, source: "En-cas et shakers des séances" });
  return out;
}
