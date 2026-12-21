import { fridgeName, goesToFridge, mealUses } from "@/domain/fridge";
import { allocateStock, cutOfName, stockByCut, stockFromByCut } from "@/domain/purchases";
import { weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { menuStock } from "@/domain/menu";
import type { Db } from "../db/client";
import { foodsForMeal, setCartFood, setMealUses } from "./fridge";
import { getWeek, liveWeek, mealNeeds, menuDays, toggleShoppingItem } from "./menu";
import { listPurchases } from "./purchases";
import { listRecipes } from "./recipes";

/** Coche ou décoche un article « Dans le chariot » ; il entre dans « Mon frigo » ou en ressort. */
export function toggleCart(db: Db, week: IsoDate, key: string, now: LocalNow): boolean {
  const item = liveWeek(db, week, now)?.shopping.groups.flatMap((g) => g.items).find((i) => i.key === key);
  return db.transaction((raw) => {
    const tx = raw as unknown as Db;
    if (!toggleShoppingItem(tx, week, key)) return false;
    const checked = getWeek(tx, week)!.shopping.checked.includes(key);
    setCartFood(tx, week, key, checked && item && goesToFridge(item) ? { name: fridgeName(item.name), quantity: item.quantity, unit: item.unit } : null, { today: now.date, addedBy: "athlete" });
    return true;
  });
}

/** Grammes de viande de ce repas déjà pris sur les achats notés à la main (décomptés d'après le menu). */
function purchasedMeat(db: Db, date: IsoDate, slot: MealSlot, now: LocalNow): Map<string, number> {
  const week = mondayOf(date);
  const list = listPurchases(db, week);
  const menu = getWeek(db, week)?.menu;
  if (!list.length || !menu) return new Map();
  const stock = stockByCut(list, week);
  const plates = menuStock(stock, menuDays(db, week, now))?.plates ?? (() => 1);
  return new Map(allocateStock({ stock, from: stockFromByCut(list, week), menu, recipes: listRecipes(db), plates })
    .map((a) => [a.cut.id, a.meals.filter((m) => m.date === date && m.slot === slot).reduce((n, m) => n + m.grams, 0)]));
}

/** Repas marqué comme mangé (`recipeId`) ou annulé (`null`) : ses ingrédients sortent du frigo ou y reviennent. */
export function syncMealFridge(db: Db, date: IsoDate, slot: string, recipeId: number | null, now: LocalNow): void {
  setMealUses(db, date, slot, []);
  if (recipeId === null || !(MEAL_SLOTS as readonly string[]).includes(slot)) return;
  const foods = foodsForMeal(db, date);
  if (!foods.length) return;
  const bought = purchasedMeat(db, date, slot as MealSlot, now);
  const needs = mealNeeds(db, date, slot as MealSlot, recipeId, now).map((n) => {
    const cut = cutOfName(n.name)?.id;
    const covered = cut ? Math.min(bought.get(cut) ?? 0, n.quantity) : 0;
    if (cut) bought.set(cut, (bought.get(cut) ?? 0) - covered);
    return { name: n.name, unit: n.unit, quantity: n.quantity - covered };
  }).filter((n) => n.quantity > 0);
  setMealUses(db, date, slot, mealUses(needs, foods));
}
