import { eq, gte } from "drizzle-orm";
import { cookedFoods, type CookedFood, type CookedPart, type CookedRow } from "@/domain/cooked";
import type { Available } from "@/domain/fridge";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { fridgeItems, mealLogs } from "../db/schema";
import { listFridge } from "./fridge";
import { eatNow, eatNowPlan, getWeek, slotOver } from "./menu";
import { listRecipes, type RecipeWithId } from "./recipes";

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
