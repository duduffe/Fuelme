import { and, eq, gte, inArray } from "drizzle-orm";
import { takeCooked, type CookedPart } from "@/domain/cooked";
import { intakeExtras } from "@/domain/courses";
import { intakeLogKeys } from "@/domain/dayPlan";
import { fridgeName, goesToFridge, mealUses, servedFresh, type FridgeUse } from "@/domain/fridge";
import { allocateStock, cutOfName, stockByCut, stockFromByCut } from "@/domain/purchases";
import { leftToBuy } from "@/domain/shopping";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { menuStock } from "@/domain/menu";
import type { Db } from "../db/client";
import { fridgeItems, fridgeUses, mealLogs } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { batchDone } from "./batchState";
import { cookedDays, cookedKey, cookedRows, type CookingPart } from "./cooked";
import { foodsForMeal, setCartFood, setMealUses, type StoredFood } from "./fridge";
import { decideMidweek, getWeek, liveWeek, mealNeeds, menuDays, saveStarchBags, toggleNotCooked, toggleShoppingItem, undecideMidweek, type ShoppingMark, type StoredWeek } from "./menu";
import { listPurchases } from "./purchases";
import { listRecipes } from "./recipes";

/** Courses de la semaine faites, ou plus : l'accueil et les réparations du menu s'y fient. */
function closeShopping(db: Db, week: IsoDate, done: boolean, now: LocalNow): void {
  const last = getSetting(db, "shopping_done_week");
  if (done && (last ?? "") < week) setSetting(db, "shopping_done_week", week);
  if (!done && last === week) setSetting(db, "shopping_done_week", null);
  if (batchDone(db, week) || getSetting(db, "batch_run")?.week === week) return;
  if (done) decideMidweek(db, week, now);
  else undecideMidweek(db, week);
}

/**
 * Coche ou décoche un article de la liste. « Dans le chariot », il entre dans « Mon frigo » ou en ressort. Le dernier
 * article coché termine les courses.
 */
export function toggleCart(db: Db, week: IsoDate, key: string, now: LocalNow, list: ShoppingMark = "cart"): boolean {
  const groups = liveWeek(db, week, now)?.shopping.groups ?? [];
  const item = groups.flatMap((g) => g.items).find((i) => i.key === key);
  return db.transaction((raw) => {
    const tx = raw as unknown as Db;
    if (!toggleShoppingItem(tx, week, key, list)) return false;
    const marks = getWeek(tx, week)!.shopping;
    if (list === "cart") setCartFood(tx, week, key, marks.checked.includes(key) && item && goesToFridge(item) ? { name: fridgeName(item.name), quantity: item.quantity, unit: item.unit } : null, { today: now.date, addedBy: "athlete" });
    closeShopping(tx, week, leftToBuy(groups, marks).length === 0, now);
    return true;
  });
}

/**
 * « Tout est acheté » (`on`) : ce qui restait à acheter passe dans le chariot. Sinon (« Je n'ai pas encore fait les
 * courses »), ce qui y est en ressort. Le placard, « Déjà à la maison » et « Pas trouvé » ne bougent pas.
 */
export function cartAll(db: Db, week: IsoDate, now: LocalNow, on: boolean): void {
  const shopping = liveWeek(db, week, now)?.shopping;
  if (!shopping) return;
  const checked = new Set(shopping.checked);
  const items = on ? leftToBuy(shopping.groups, shopping).flatMap((g) => g.items) : shopping.groups.flatMap((g) => g.items).filter((i) => checked.has(i.key));
  db.transaction((raw) => {
    const tx = raw as unknown as Db;
    for (const i of items) {
      toggleShoppingItem(tx, week, i.key);
      setCartFood(tx, week, i.key, on && goesToFridge(i) ? { name: fridgeName(i.name), quantity: i.quantity, unit: i.unit } : null, { today: now.date, addedBy: "athlete" });
    }
    closeShopping(tx, week, on, now);
  });
}

/** Grammes de viande de ces repas déjà pris sur les achats notés à la main (décomptés d'après le menu). */
function purchasedMeat(db: Db, week: IsoDate, mine: (m: { date: IsoDate; slot: MealSlot; recipeId: number }) => boolean, now: LocalNow): Map<string, number> {
  const list = listPurchases(db, week);
  const menu = getWeek(db, week)?.menu;
  if (!list.length || !menu) return new Map();
  const stock = stockByCut(list, week);
  const plates = menuStock(stock, menuDays(db, week, now))?.plates ?? (() => 1);
  return new Map(allocateStock({ stock, from: stockFromByCut(list, week), menu, recipes: listRecipes(db), plates })
    .map((a) => [a.cut.id, a.meals.filter((m) => mine({ date: m.date, slot: m.slot, recipeId: menu[m.date]?.[m.slot]?.recipeId ?? -1 })).reduce((n, m) => n + m.grams, 0)]));
}

type Need = { name: string; quantity: number; unit: "g" | "ml" | "piece" };

/** Besoins crus, sans la viande déjà décomptée des achats. */
const withoutPurchased = (needs: readonly Need[], bought: Map<string, number>): Need[] =>
  needs.map((n) => {
    const cut = cutOfName(n.name)?.id;
    const covered = cut ? Math.min(bought.get(cut) ?? 0, n.quantity) : 0;
    if (cut) bought.set(cut, (bought.get(cut) ?? 0) - covered);
    return { name: n.name, unit: n.unit, quantity: n.quantity - covered };
  }).filter((n) => n.quantity > 0);

/** Couvert à 80 % ou plus par la base déjà cuite : le reste n'est qu'un arrondi, rien à prendre cru. */
const COVERED_SHARE = 0.8;

/** Crudité, compote ou demi-banane que le plan demande avec cette prise (repas, ou en-cas avant une séance). */
function planExtras(db: Db, date: IsoDate, key: string, recipe: Parameters<typeof intakeExtras>[2], now: LocalNow): Need[] {
  const { intakes } = loadDayPlan(db, date, now);
  const intake = intakes[intakeLogKeys(intakes).indexOf(key)];
  return intake ? intakeExtras(date, intake, recipe) : [];
}

/**
 * Prise mangée comme prévu, ou annulée (`eaten` faux) : ses ingrédients sortent du frigo ou y reviennent. Un plat ou une
 * base déjà « Cuisiné » perd un repas ou ses grammes : ses ingrédients crus sont sortis le jour de la cuisson.
 */
export function syncMealFridge(db: Db, date: IsoDate, slot: string, recipeId: number | null, now: LocalNow, allowed: (food: StoredFood) => boolean = () => true, eaten = recipeId !== null): void {
  setMealUses(db, date, slot, []);
  if (!eaten) return;
  const foods = foodsForMeal(db, date).filter(allowed);
  const cooked = cookedRows(db);
  if (!foods.length && !cooked.length) return;
  const week = mondayOf(date);
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const recipe = recipeId === null ? undefined : byId.get(recipeId);
  const extras = planExtras(db, date, slot, recipe, now);
  if (!recipe || recipeId === null || !(MEAL_SLOTS as readonly string[]).includes(slot)) return setMealUses(db, date, slot, mealUses(extras, foods));
  const dish = takeCooked(cooked, recipe, 1, { date, week });
  const uses: FridgeUse[] = [...dish.uses];
  const needs = mealNeeds(db, date, slot as MealSlot, recipeId, now, {
    dish: dish.taken > 0,
    base: (id, grams, useDate) => {
      const base = byId.get(id);
      const got = base ? takeCooked(cooked, base, grams, { date: useDate, week }) : { taken: 0, uses: [] };
      uses.push(...got.uses);
      return got.taken >= grams * COVERED_SHARE ? grams : got.taken;
    },
  });
  const bought = purchasedMeat(db, week, (m) => m.date === date && m.slot === slot, now);
  setMealUses(db, date, slot, [...uses, ...mealUses([...withoutPurchased(needs, bought), ...extras], foods)]);
}

/** Prises d'une cuisson du batch : rattachées à la semaine du menu, pour que sa liste de courses ne regonfle pas. */
const cookingSlot = (recipeId: number, part: CookingPart) => `cuisson:${part}:${recipeId}`;

/**
 * Change ce qui est « Cuisiné » (`change`) pour ces recettes : leurs repas déjà mangés rendent leurs prises, puis les
 * reprennent sur ce qui est cuisiné ou cru. Un aliment noté après un repas n'est jamais pris pour ce repas.
 */
function recook(db: Db, week: IsoDate, recipeIds: readonly number[], now: LocalNow, change: () => void): void {
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const slugs = new Set(recipeIds.map((id) => byId.get(id)?.slug));
  const logs = db.select().from(mealLogs).where(gte(mealLogs.date, week)).orderBy(mealLogs.date, mealLogs.id).all()
    .filter((l) => l.status !== "hors_plan" && l.recipeId !== null && (recipeIds.includes(l.recipeId) || byId.get(l.recipeId)?.ingredients.some((i) => i.base && slugs.has(i.base))))
    .map((l) => ({ ...l, used: new Set(db.select().from(fridgeUses).where(and(eq(fridgeUses.date, l.date), eq(fridgeUses.slot, l.slot))).all().map((u) => u.itemId)) }));
  for (const l of logs) setMealUses(db, l.date, l.slot, []);
  change();
  for (const l of logs) syncMealFridge(db, l.date, l.slot, l.recipeId, now, (f) => f.addedOn <= l.date || l.used.has(f.id));
}

export interface CookingTask { recipeId: number; part: CookingPart }

/** Ce que le batch d'une semaine donne à cuire : ingrédients crus et quantité prête, par plat ou base. */
function cookings(db: Db, week: IsoDate, now: LocalNow) {
  const plan = liveWeek(db, week, now)?.batch;
  const idBySlug = new Map(listRecipes(db).map((r) => [r.slug, r.id]));
  const of = (slug: string, part: CookingPart, rest: { ingredients: readonly Need[]; share: number; made: { part: CookedPart; quantity: number; unit: "g" | "piece" }[] }) => {
    const recipeId = idBySlug.get(slug);
    const made = rest.made.filter((m) => m.quantity > 0);
    return recipeId !== undefined && made.length ? [{ recipeId, slug, part, ...rest, made }] : [];
  };
  return [
    ...(plan?.dishes ?? []).filter((d) => d.batch !== false).flatMap((d) => of(d.slug, "batch", {
      ingredients: d.ingredients, share: d.base ? d.base.cookedG / Math.max(1, d.base.cookedG + (d.base.midweekG ?? 0)) : 1,
      made: d.base
        ? [{ part: "batch", quantity: d.base.fridgeG, unit: "g" }, { part: "freezer", quantity: d.base.freezerG, unit: "g" }]
        : [{ part: "batch", quantity: d.meals ?? 0, unit: "piece" }],
    })),
    ...(plan?.midweek?.items ?? []).flatMap((m) => {
      const sunday = plan!.dishes?.find((d) => d.slug === m.slug)?.base?.cookedG ?? 0;
      return of(m.slug, "midweek", { ingredients: m.ingredients, share: m.cookedG / Math.max(1, m.cookedG + sunday), made: [{ part: "midweek", quantity: m.cookedG, unit: "g" }] });
    }),
  ];
}

/**
 * « Cuisiné » : les ingrédients crus de toute la préparation sortent du frigo, et les repas prêts (ou les grammes de
 * la base) y entrent. Ignore ce qui est déjà marqué ou n'est plus au batch de la semaine. Renvoie le nombre de marques.
 */
export function markCooked(db: Db, week: IsoDate, tasks: readonly CookingTask[] | "all", now: LocalNow): number {
  return db.transaction((raw) => {
    const tx = raw as unknown as Db;
    const done = cookedDays(tx, week);
    const skipped = new Set(getWeek(tx, week)?.shopping.notCooked ?? []);
    const todo = cookings(tx, week, now).filter((c) => !done.has(cookedKey(c.recipeId, c.part))
      // « Tout est cuisiné » : le batch du dimanche, sans ce qui est noté « Pas cuisiné ».
      && (tasks === "all" ? c.part === "batch" && !skipped.has(c.recipeId) : tasks.some((t) => t.recipeId === c.recipeId && t.part === c.part)));
    const byId = new Map(listRecipes(tx).map((r) => [r.id, r]));
    if (todo.length) recook(tx, week, todo.map((c) => c.recipeId), now, () => {
      for (const c of todo) {
        if (skipped.has(c.recipeId)) toggleNotCooked(tx, week, c.recipeId);
        const uses = (id: number) => id === c.recipeId || !!byId.get(id)?.ingredients.some((i) => i.base === c.slug);
        const bought = purchasedMeat(tx, week, (m) => uses(m.recipeId), now);
        for (const [cut, g] of bought) bought.set(cut, g * c.share);
        const needs = withoutPurchased(c.ingredients.filter((i) => !servedFresh(i.name)), bought);
        setMealUses(tx, week, cookingSlot(c.recipeId, c.part), mealUses(needs, foodsForMeal(tx, week)));
        for (const m of c.made)
          tx.insert(fridgeItems).values({
            name: byId.get(c.recipeId)!.title.slice(0, 120), quantity: m.quantity, unit: m.unit, note: null, addedOn: now.date, addedBy: "athlete",
            cookedWeek: week, cookedRecipe: c.recipeId, cookedPart: m.part,
          }).run();
      }
    });
    return todo.length;
  });
}

const cookingRows = (week: IsoDate, { recipeId, part }: CookingTask) =>
  and(eq(fridgeItems.cookedWeek, week), eq(fridgeItems.cookedRecipe, recipeId), inArray(fridgeItems.cookedPart, part === "midweek" ? ["midweek"] : ["batch", "freezer"]));

/** « Tout est cuisiné » : plats et bases du dimanche entrent dans « Mon frigo » ; le déroulé est refermé. */
export function finishBatch(db: Db, week: IsoDate, now: LocalNow): number {
  decideMidweek(db, week, now);
  if ((getSetting(db, "batch_done_week") ?? "") < week) setSetting(db, "batch_done_week", week);
  saveStarchBags(db, week, now);
  return markCooked(db, week, "all", now);
}

/** La suite du mercredi : ses bases, avec leur recette. */
const midweekTasks = (db: Db, { batch }: Pick<StoredWeek, "batch">): CookingTask[] => {
  const idBySlug = new Map(listRecipes(db).map((r) => [r.slug, r.id]));
  return (batch.midweek?.items ?? []).flatMap((m) => { const recipeId = idBySlug.get(m.slug); return recipeId === undefined ? [] : [{ recipeId, part: "midweek" as const }]; });
};
/** Tout ce que le mercredi devait cuire est noté : cuisiné, ou pas cuisiné. */
export function midweekDone(db: Db, stored: StoredWeek): boolean {
  const [cooked, skipped] = [cookedDays(db, stored.weekStart), new Set(stored.shopping.notCooked ?? [])];
  return midweekTasks(db, stored).every((t) => cooked.has(cookedKey(t.recipeId, t.part)) || skipped.has(t.recipeId));
}
/** « Tout est cuisiné », le mercredi ; `on` faux : la dernière étape se rouvre. */
export function markMidweek(db: Db, week: IsoDate, now: LocalNow, on = true): void {
  const stored = liveWeek(db, week, now);
  if (!stored) return;
  if (on) markCooked(db, week, midweekTasks(db, stored), now);
  else for (const t of midweekTasks(db, stored)) unmarkCooked(db, week, t, now);
}

/** « Cuisiné » annulé : les ingrédients reviennent, les repas prêts disparaissent. */
export function unmarkCooked(db: Db, week: IsoDate, task: CookingTask, now: LocalNow): void {
  db.transaction((raw) => {
    const tx = raw as unknown as Db;
    if (!cookedDays(tx, week).has(cookedKey(task.recipeId, task.part))) return;
    recook(tx, week, [task.recipeId], now, () => {
      tx.delete(fridgeItems).where(cookingRows(week, task)).run();
      setMealUses(tx, week, cookingSlot(task.recipeId, task.part), []);
    });
  });
}

/** Corrige le jour de cuisson (marqué après coup) : la date limite en dépend. Jamais dans le futur. */
export function setCookedDay(db: Db, week: IsoDate, task: CookingTask, day: IsoDate, now: LocalNow): boolean {
  if (day > now.date || day < addDays(now.date, -COOKED_DAY_BACK)) return false;
  return db.update(fridgeItems).set({ addedOn: day, updatedAt: new Date().toISOString() }).where(cookingRows(week, task)).run().changes > 0;
}
/** Jours proposés pour corriger la date de cuisson : aujourd'hui et les 4 précédents. */
export const COOKED_DAY_BACK = 4;

/** « Pas cuisiné » : annule d'abord un « Cuisiné » du même plat. */
export function toggleSkipped(db: Db, week: IsoDate, recipeId: number, now: LocalNow): void {
  for (const part of ["batch", "midweek"] as const) unmarkCooked(db, week, { recipeId, part }, now);
  toggleNotCooked(db, week, recipeId);
}
