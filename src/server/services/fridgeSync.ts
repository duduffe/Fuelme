import { and, eq, gte, inArray } from "drizzle-orm";
import type { CookedPart } from "@/domain/cooked";
import { goesToFridge, mealUses, servedFresh, type FridgeNeed } from "@/domain/fridge";
import { packSize } from "@/domain/leftovers";
import { allocateStock, cutOfName, stockByCut, stockFromByCut } from "@/domain/purchases";
import { leftToBuy, type ShoppingItem } from "@/domain/shopping";
import { STEP_RULES } from "@/domain/steps";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { menuStock } from "@/domain/menu";
import type { Db } from "../db/client";
import { fridgeItems, fridgeUses, mealLogs } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { familyAte } from "../partner";
import { batchDone, shoppingClosed } from "./batchState";
import { cookedDays, cookedKey, type CookingPart } from "./cooked";
import { cookedRows, feedsFrom, foodsForMeal, listFridge, setCartFood, setMealUses, type StoredFood } from "./fridge";
import { decideMidweek, getWeek, intakeDraw, liveWeek, menuDays, saveStarchBags, toggleNotCooked, toggleShoppingItem, undecideMidweek, unnoted, type PlannedIntake, type ShoppingMark, type StoredWeek } from "./menu";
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
 * Coche ou décoche un article de la liste. « Dans le chariot », il entre dans « Mon frigo » ou en ressort ; « déjà à la
 * maison » aussi s'il se garde, et la liste ne le redemande qu'une fois fini. Le dernier article coché termine les courses.
 */
export function toggleCart(db: Db, week: IsoDate, key: string, now: LocalNow, list: ShoppingMark = "cart"): boolean {
  const groups = liveWeek(db, week, now)?.shopping.groups ?? [];
  const item = groups.flatMap((g) => g.items).find((i) => i.key === key);
  return db.transaction((raw) => {
    const tx = raw as unknown as Db;
    if (!toggleShoppingItem(tx, week, key, list)) return false;
    const marks = getWeek(tx, week)!.shopping;
    const inCart = marks.checked.includes(key);
    const owned = item && goesToFridge(item) && (inCart || (packSize(item.name, item.unit) !== null && marks.home?.includes(key)));
    // Déjà dans le chariot : « déjà à la maison » n'y change rien, ses prises non plus.
    if (list === "cart" || (list === "home" && !inCart)) stockCart(tx, week, [{ key, item: owned ? item : null }], now);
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
    for (const i of items) toggleShoppingItem(tx, week, i.key);
    stockCart(tx, week, items.map((i) => ({ key: i.key, item: on && goesToFridge(i) ? i : null })), now);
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

/** Besoins crus, sans la viande déjà décomptée des achats. */
const withoutPurchased = (needs: readonly FridgeNeed[], bought: Map<string, number>): FridgeNeed[] =>
  needs.map((n) => {
    const cut = cutOfName(n.name)?.id;
    const covered = cut ? Math.min(bought.get(cut) ?? 0, n.quantity) : 0;
    if (cut) bought.set(cut, (bought.get(cut) ?? 0) - covered);
    return { name: n.name, unit: n.unit, quantity: n.quantity - covered };
  }).filter((n) => n.quantity > 0);

/** Ce qui a été mangé d'une prise : tout, son plat seul (la famille, sans elle), ou rien. */
export type Eaten = "tout" | "plat" | "rien";

/**
 * Met « Mon frigo » d'accord avec une prise : ce qui a été mangé en sort, le reste y revient. Un plat ou une base déjà
 * « Cuisiné » perd un repas ou ses grammes : ses ingrédients crus sont sortis le jour de la cuisson.
 */
export function syncMealFridge(db: Db, intake: PlannedIntake, now: LocalNow, eaten: Eaten = "tout", allowed: (food: StoredFood) => boolean = () => true): void {
  const { date, key } = intake;
  setMealUses(db, date, key, []);
  if (eaten === "rien") return;
  const all = listFridge(db);
  const foods = foodsForMeal(all, date).filter(allowed);
  const cooked = cookedRows(all);
  if (!foods.length && !cooked.length) return;
  const { ready, raw, extras } = intakeDraw(db, intake, cooked, now);
  const bought = purchasedMeat(db, mondayOf(date), (m) => m.date === date && m.slot === key, now);
  setMealUses(db, date, key, [...ready, ...mealUses([...withoutPurchased(raw, bought), ...(eaten === "tout" ? extras : [])], foods)]);
}

/** Au-delà, une prise jamais notée ne change plus rien au frigo. */
const SETTLE_BACK_DAYS = 28;

/**
 * « Fait » est facultatif : une journée qu'on ne corrige plus (le lendemain à midi) sort du frigo comme prévu, sauf ce
 * qui a été noté autrement. Seuls le frigo et la liste de courses s'en servent, jamais l'énergie ni les séries.
 */
export function settleFridge(db: Db, now: LocalNow): void {
  const to = addDays(now.date, now.time >= STEP_RULES.yesterdayUntil ? -1 : -2);
  const settled = getSetting(db, "fridge_settled");
  if (settled && settled >= to) return;
  // Rien à sortir avant l'arrivée du plus ancien aliment.
  const oldest = listFridge(db).map(feedsFrom).sort()[0] ?? now.date;
  const from = [oldest, addDays(to, 1 - SETTLE_BACK_DAYS), settled ? addDays(settled, 1) : oldest].sort().at(-1)!;
  db.transaction((raw) => {
    const tx = raw as unknown as Db;
    for (const i of unnoted(tx, from, to, now)) syncMealFridge(tx, i, now, "tout", (f) => feedsFrom(f) <= i.date);
    setSetting(tx, "fridge_settled", to);
  });
}

/**
 * Plat raté, oublié ou incomplet : ce qu'il devait prendre en cru ne compte plus au frigo. Dans le doute, la prochaine
 * liste le rachète : un aliment en trop se garde, un aliment qui manque est un imprévu de plus. Une boîte déjà cuisinée reste.
 */
export function loseDish(db: Db, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow): void {
  const all = listFridge(db);
  const { boxed, raw } = intakeDraw(db, { date, key: slot, recipeId }, cookedRows(all), now);
  if (!boxed) setMealUses(db, date, `perdu:${slot}:${recipeId}`, mealUses(raw, foodsForMeal(all, date)));
}

/** Prises d'une cuisson du batch : rattachées à la semaine du menu, pour que sa liste de courses ne regonfle pas. */
const cookingSlot = (recipeId: number, part: CookingPart) => `cuisson:${part}:${recipeId}`;

/**
 * Change ce qui est au frigo (`change`) : les repas de la semaine déjà mangés, ceux que `wanted` retient, rendent leurs
 * prises, puis les reprennent sur ce qui est cuisiné ou cru. Un aliment noté après un repas n'est jamais pris pour ce repas.
 */
function redraw(db: Db, week: IsoDate, wanted: (recipeId: number | null) => boolean, now: LocalNow, change: () => void): void {
  const settled = getSetting(db, "fridge_settled");
  const meals = [
    ...db.select().from(mealLogs).where(gte(mealLogs.date, week)).orderBy(mealLogs.date, mealLogs.id).all().map((l) => ({ date: l.date, key: l.slot, recipeId: l.recipeId, other: l.status === "hors_plan" })),
    ...(settled ? unnoted(db, week, settled, now) : []).map((i) => ({ ...i, other: false })),
  ]
    // « Autre chose » : seulement si la famille a mangé le plat.
    .filter((m) => wanted(m.recipeId) && (!m.other || familyAte(db, m.date, m.key)))
    .map((m) => ({ ...m, used: new Set(db.select().from(fridgeUses).where(and(eq(fridgeUses.date, m.date), eq(fridgeUses.slot, m.key))).all().map((u) => u.itemId)) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const m of meals) setMealUses(db, m.date, m.key, []);
  change();
  for (const m of meals) syncMealFridge(db, m, now, m.other ? "plat" : "tout", (f) => feedsFrom(f) <= m.date || m.used.has(f.id));
}

/** Change ce qui est « Cuisiné » (`change`) : les repas de ces recettes, et ceux qui se servent de ces bases, sont recomptés. */
function recook(db: Db, week: IsoDate, recipeIds: readonly number[], now: LocalNow, change: () => void): void {
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const slugs = new Set(recipeIds.map((id) => byId.get(id)?.slug));
  redraw(db, week, (id) => id !== null && (recipeIds.includes(id) || !!byId.get(id)?.ingredients.some((i) => i.base && slugs.has(i.base))), now, change);
}

/**
 * Des articles de la liste entrent au frigo, ou en ressortent (`item` nul). Cochés après coup, ils ont déjà nourri le batch
 * et les premiers jours de la semaine : sans cela, la liste suivante les croirait encore là.
 */
function stockCart(db: Db, week: IsoDate, entries: readonly { key: string; item: ShoppingItem | null }[], now: LocalNow): void {
  redraw(db, week, () => true, now, () => {
    for (const { key, item } of entries) setCartFood(db, week, key, item, { today: now.date, addedBy: "athlete" });
    const done = cookedDays(db, week);
    if (done.size) for (const c of cookings(db, week, now)) if (done.has(cookedKey(c.recipeId, c.part))) drawCooking(db, week, c, now);
  });
}

export interface CookingTask { recipeId: number; part: CookingPart }

/** Ce que le batch d'une semaine donne à cuire : ingrédients crus et quantité prête, par plat ou base. */
function cookings(db: Db, week: IsoDate, now: LocalNow) {
  const plan = liveWeek(db, week, now)?.batch;
  const idBySlug = new Map(listRecipes(db).map((r) => [r.slug, r.id]));
  const of = (slug: string, part: CookingPart, rest: { ingredients: readonly FridgeNeed[]; share: number; made: { part: CookedPart; quantity: number; unit: "g" | "piece" }[] }) => {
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

/** Ce que cette cuisson prend en cru au frigo, sans la viande déjà décomptée des achats notés. */
function drawCooking(db: Db, week: IsoDate, c: ReturnType<typeof cookings>[number], now: LocalNow): void {
  const slot = cookingSlot(c.recipeId, c.part);
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const uses = (id: number) => id === c.recipeId || !!byId.get(id)?.ingredients.some((i) => i.base === c.slug);
  const bought = purchasedMeat(db, week, (m) => uses(m.recipeId), now);
  for (const [cut, g] of bought) bought.set(cut, g * c.share);
  const needs = withoutPurchased(c.ingredients.filter((i) => !servedFresh(i.name)), bought);
  setMealUses(db, week, slot, []);
  setMealUses(db, week, slot, mealUses(needs, foodsForMeal(listFridge(db), week)));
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
        drawCooking(tx, week, c, now);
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
  // Cuisiné, donc acheté : une liste jamais cochée l'est d'un coup.
  if (!shoppingClosed(db, week) && !getWeek(db, week)?.shopping.checked.length) cartAll(db, week, now, true);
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
