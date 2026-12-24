import { eq, gte } from "drizzle-orm";
import { cookedFoods, type CookedFood, type CookedPart, type CookedRow } from "@/domain/cooked";
import type { Available } from "@/domain/fridge";
import { rawFoods, type RawFood, type RawSource } from "@/domain/rawFood";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "../db/client";
import { fridgeItems, mealLogs } from "../db/schema";
import { listFridge } from "./fridge";
import { eatNowPlan, getWeek, liveWeek, menuDays, slotOver } from "./menu";
import { purchaseOverview } from "./purchases";
import { listRecipes, type RecipeWithId } from "./recipes";
import { eatNow } from "./repair";

/** Lignes « Cuisiné » encore pleines de « Mon frigo ». */
export const cookedRows = (db: Db): CookedRow[] =>
  listFridge(db).flatMap((f) => (f.cooked && f.left ? [{ id: f.id, ...f.cooked, cookedOn: f.addedOn, left: f.left }] : []));

export type ReadyFood = CookedFood<RecipeWithId>;

/** Plats et bases déjà cuisinés, avec les repas de cette semaine et de la suivante qui comptent dessus. */
export function readyFoods(db: Db, now: LocalNow): ReadyFood[] {
  const rows = cookedRows(db);
  if (!rows.length) return [];
  const week = mondayOf(now.date);
  return cookedFoods({
    rows, recipes: listRecipes(db), menu: { ...getWeek(db, week)?.menu, ...getWeek(db, addDays(week, 7))?.menu }, today: now.date,
    over: (date, slot) => slotOver(date, slot, now), logged: loggedSince(db, week),
  });
}

export const isDish = (f: ReadyFood) => f.recipe.kind !== "base";

const loggedSince = (db: Db, from: IsoDate) => {
  const keys = new Set(db.select().from(mealLogs).where(gte(mealLogs.date, from)).all().map((l) => `${l.date}#${l.slot}`));
  return (date: IsoDate, slot: string) => keys.has(`${date}#${slot}`);
};

/** Plats déjà cuisinés à avancer au prochain repas d'aujourd'hui (« Ce soir »). */
export function eatNowDishes(db: Db, foods: readonly ReadyFood[], now: LocalNow): Set<number> {
  const logged = loggedSince(db, now.date);
  return new Set(foods.filter((f) => isDish(f) && !f.expired && eatNowPlan(db, f.recipe.id, now, logged)).map((f) => f.recipe.id));
}

/** « Ce soir » : seulement un plat vraiment cuisiné et encore bon. */
export function eatCookedNow(db: Db, recipeId: number, now: LocalNow) {
  if (!readyFoods(db, now).some((f) => f.recipe.id === recipeId && isDish(f) && !f.expired)) return null;
  return eatNow(db, recipeId, now, loggedSince(db, now.date));
}

/** Bases cuites encore bonnes, pour les recettes possibles : le plat d'assemblage devient faisable. */
export const readyBases = (foods: readonly ReadyFood[]): Available[] =>
  foods.filter((f) => !isDish(f) && !f.expired).map((f) => ({ label: f.recipe.title.replace(/ \(base\)$/, ""), quantity: f.left, unit: "g" as const, base: f.recipe.slug }));

/** Jour de cuisson de chaque plat ou base « Cuisiné » de la semaine, par `cookedKey` (même si tout est mangé). */
export function cookedDays(db: Db, week: IsoDate): Map<string, IsoDate> {
  return new Map(db.select().from(fridgeItems).where(eq(fridgeItems.cookedWeek, week)).all()
    .map((r) => [cookedKey(r.cookedRecipe!, r.cookedPart === "midweek" ? "midweek" : "batch"), r.addedOn]));
}
export type CookingPart = Exclude<CookedPart, "freezer">;
export const cookedKey = (recipeId: number, part: CookingPart) => `${recipeId}:${part}`;

/** Un repas prêt en plus ou en moins (mangé hors menu, donné, erreur de compte). Plats seulement. */
export function adjustCooked(db: Db, id: number, delta: 1 | -1): boolean {
  const row = listFridge(db).find((f) => f.id === id);
  if (!row?.cooked || row.unit !== "piece") return false;
  const item = db.select().from(fridgeItems).where(eq(fridgeItems.id, id)).get()!;
  return db.update(fridgeItems).set({ quantity: item.quantity! + delta, updatedAt: new Date().toISOString() }).where(eq(fridgeItems.id, id)).run().changes > 0;
}

/**
 * « Reste à cuisiner » : viande et poisson crus encore là. Un achat pesé baisse des repas mangés et des plats « Cuisiné »
 * qui l'utilisent ; ce qui vient des courses cochées suit « Mon frigo ».
 */
export function rawInFridge(db: Db, now: LocalNow): RawFood[] {
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const idBySlug = new Map(recipes.map((r) => [r.slug, r.id]));
  const logs = new Map(db.select().from(mealLogs).where(gte(mealLogs.date, addDays(mondayOf(now.date), -7))).all().map((l) => [`${l.date}#${l.slot}`, l]));
  const sources: RawSource[] = listFridge(db).filter((f) => !f.cooked).map((f) => ({ kind: "food", id: f.id, name: f.name, quantity: f.quantity, unit: f.unit, since: f.addedOn }));
  const meals: { date: IsoDate; slot: MealSlot; recipe: RecipeWithId }[] = [];
  for (const week of [mondayOf(now.date), addDays(mondayOf(now.date), 7)]) {
    const live = liveWeek(db, week, now);
    const done = cookedDays(db, week);
    /** Viande de ce repas déjà cuite : plat du batch, ou base (celle du mercredi à part). */
    const cooked = (date: IsoDate, r: RecipeWithId) => done.has(cookedKey(r.id, "batch")) || r.ingredients.some((i) => {
      const id = i.base ? idBySlug.get(i.base) : undefined;
      if (id === undefined || byId.get(id)?.base_type !== "proteine") return false;
      const midweek = live?.batch.midweek?.items.some((m) => m.slug === i.base && m.dates.includes(date));
      return done.has(cookedKey(id, midweek ? "midweek" : "batch"));
    });
    const eaten = (date: IsoDate, slot: MealSlot, r: RecipeWithId) => {
      const l = logs.get(`${date}#${slot}`);
      return !!l && l.status !== "hors_plan" && l.recipeId === r.id;
    };
    for (const [date, day] of Object.entries(live?.menu ?? {}).sort(([a], [b]) => a.localeCompare(b)))
      for (const slot of MEAL_SLOTS) {
        const recipe = byId.get(day[slot]?.recipeId ?? -1);
        if (recipe && !slotOver(date, slot, now) && !logs.has(`${date}#${slot}`) && !cooked(date, recipe)) meals.push({ date, slot, recipe });
      }
    const overview = purchaseOverview(db, week, live?.menu ?? null, menuDays(db, week, now));
    const gone = new Map(overview.cuts.map((c) => [c.cut.id, c.meals.reduce((n, m) => {
      const r = byId.get(m.recipeId);
      return r && (eaten(m.date, m.slot, r) || cooked(m.date, r)) ? n + m.grams : n;
    }, 0)]));
    // Le plus ancien achat d'un morceau est pris en premier.
    for (const p of [...overview.purchases].sort((a, b) => a.boughtOn.localeCompare(b.boughtOn) || a.id - b.id)) {
      const used = Math.min(p.grams, gone.get(p.cut) ?? 0);
      gone.set(p.cut, (gone.get(p.cut) ?? 0) - used);
      // Quelques grammes d'arrondi : fini.
      if (p.grams - used > p.grams * 0.03) sources.push({ kind: "purchase", id: p.id, name: p.label, cut: p.cut, quantity: p.grams - used, unit: "g", since: p.boughtOn, week });
    }
  }
  return rawFoods({ sources, meals, recipes, today: now.date });
}
