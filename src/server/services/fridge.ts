import { and, eq } from "drizzle-orm";
import { fridgeMatches, fridgeName, meatCutsOf, parseFridgeText, unusedFoods, type Available, type FridgeItem, type FridgeMatch, type FridgeUse } from "@/domain/fridge";
import { boughtQuantity, isCrumb, keepsLong } from "@/domain/leftovers";
import { cutById, type CutId } from "@/domain/purchases";
import type { ShoppingItem } from "@/domain/shopping";
import { normalizeText } from "@/domain/text";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import type { CookedPart, CookedRow } from "@/domain/cooked";
import type { Db } from "../db/client";
import { fridgeItems, fridgeUses } from "../db/schema";
import { addPurchase, PURCHASE_MAX_G, type PurchaseOverview } from "./purchases";
import type { RecipeWithId } from "./recipes";

/** Aliments acceptés en une fois (liste collée par erreur). */
export const FRIDGE_TEXT_MAX_ITEMS = 60;

export interface StoredFood extends FridgeItem {
  /** Reste après les repas mangés (`null` : quantité inconnue). */
  left: number | null;
  /** Dernier repas qui l'a utilisé sans qu'on connaisse sa quantité : peut-être fini. */
  maybeGone: boolean;
  /** Article coché dans la liste de courses de cette semaine-là. */
  cart: { week: IsoDate; key: string } | null;
  /** Plat ou base déjà cuisiné (voir `cooked.ts`) : jamais un ingrédient cru. */
  cooked: { week: IsoDate; recipeId: number; part: CookedPart } | null;
  /** Article des courses entamé, dont le reste ne fera plus un repas (`isCrumb`). */
  crumb: boolean;
}

/** En dessous de 3 % de la quantité de départ (arrondis), l'aliment est considéré comme fini. */
const EMPTY_SHARE = 0.03;

/**
 * Tous les aliments, finis compris. `planned` : prises pas encore notées, retirées elles aussi (`plannedUses`).
 * `creditWeek` : les repas de cette semaine-là ne sont pas retirés du reste.
 */
function allFoods(db: Db, planned: readonly FridgeUse[] = [], creditWeek?: IsoDate): StoredFood[] {
  const used = new Map<number, { total: number; unknown: boolean }>();
  const noted = db.select().from(fridgeUses).all().filter((u) => !(creditWeek && u.date >= creditWeek && u.date <= addDays(creditWeek, 6)));
  for (const u of [...noted, ...planned]) {
    const prev = used.get(u.itemId) ?? { total: 0, unknown: false };
    used.set(u.itemId, { total: prev.total + (u.quantity ?? 0), unknown: prev.unknown || u.quantity === null });
  }
  return db.select().from(fridgeItems).orderBy(fridgeItems.id).all().map((r) => {
    const u = used.get(r.id);
    const rest = r.quantity === null ? null : r.quantity - (u?.total ?? 0);
    const cart = r.cartWeek && r.cartKey ? { week: r.cartWeek, key: r.cartKey } : null;
    return {
      id: r.id, name: r.name, quantity: r.quantity, unit: r.unit, note: r.note, addedOn: r.addedOn,
      left: rest === null ? null : rest > r.quantity! * EMPTY_SHARE ? rest : 0,
      maybeGone: u?.unknown ?? false,
      cart, crumb: cart !== null && rest !== null && rest < r.quantity! && isCrumb(r.name, r.unit, rest),
      cooked: r.cookedWeek && r.cookedRecipe && r.cookedPart ? { week: r.cookedWeek, recipeId: r.cookedRecipe, part: r.cookedPart } : null,
    };
  });
}

/** Ce qu'il y a dans le frigo maintenant : `quantity` est le reste, les aliments finis sont masqués. */
export const listFridge = (db: Db, planned: readonly FridgeUse[] = []): StoredFood[] =>
  allFoods(db, planned).filter((f) => f.left !== 0).map((f) => ({ ...f, quantity: f.left }));

/**
 * Un reste compte-t-il encore pour cette semaine-là ? Personne ne fait l'inventaire du frigo : une miette ne compte plus,
 * et un produit frais ne compte que jusqu'à la semaine qui suit la sienne. Ce qui est noté à la main compte toujours.
 */
const stillCounts = (f: StoredFood, week: IsoDate): boolean =>
  !f.cart || (!f.crumb && (f.cart.week >= addDays(week, -7) || keepsLong(f.name, f.unit)));

/** « Mon frigo » tel qu'on le montre et qu'on y cherche une idée de repas. */
export const shownFridge = (db: Db, now: LocalNow, passed: readonly FridgeUse[] = []): StoredFood[] =>
  listFridge(db, passed).filter((f) => stillCounts(f, mondayOf(now.date)));

/** Lignes « Cuisiné » encore pleines de « Mon frigo ». */
export const cookedRows = (foods: readonly StoredFood[]): CookedRow[] =>
  foods.flatMap((f) => (f.cooked && f.left ? [{ id: f.id, ...f.cooked, cookedOn: f.addedOn, left: f.left }] : []));

/**
 * Frigo à déduire de la liste de courses d'une semaine : ce qui restera une fois mangés les repas prévus avant elle
 * (`planned`). La liste couvre toute la semaine : ce que ses repas ont déjà mangé compte encore. Un article de cette
 * liste encore marqué (chariot, « déjà à la maison ») y reste affiché, il n'est donc pas déduit.
 */
export function fridgeForWeek(db: Db, week: IsoDate, marked: readonly string[], planned: readonly FridgeUse[]): (FridgeItem & { fromCart: boolean })[] {
  return allFoods(db, planned, week)
    .filter((f) => f.left !== 0 && !f.cooked && stillCounts(f, week) && !(f.cart?.week === week && marked.includes(f.cart.key)))
    .map((f) => ({ ...f, quantity: f.left, fromCart: f.cart !== null }));
}

/** Viande cochée dans la liste d'une semaine, en grammes par morceau (guide « Régénérer » et « Changer »). */
export function cartMeat(db: Db, week: IsoDate): Map<CutId, number> {
  const out = new Map<CutId, number>();
  for (const f of allFoods(db, [], week)) {
    const cuts = f.cart?.week === week && f.unit === "g" && f.left ? meatCutsOf(f.name) : [];
    if (cuts.length === 1) out.set(cuts[0]!, (out.get(cuts[0]!) ?? 0) + f.left!);
  }
  return out;
}

/**
 * Aliments crus qu'un repas de cette date peut utiliser : d'abord ceux achetés pour sa semaine, jamais ceux d'une
 * semaine à venir. Le batch du dimanche ne prend ainsi pas ce que le dîner du soir attend encore.
 */
export function foodsForMeal(foods: readonly StoredFood[], date: IsoDate): StoredFood[] {
  const week = mondayOf(date);
  const own = (f: StoredFood) => f.cart?.week === week;
  const usable = foods.filter((f) => !f.cooked && (!f.cart || f.cart.week <= week));
  return [...usable.filter(own), ...usable.filter((f) => !own(f))];
}

/** Premier jour que nourrit un aliment : celui où il rentre ; coché en cours de semaine, le lundi de sa liste, qui la couvre en entier. */
export const feedsFrom = (f: Pick<StoredFood, "addedOn" | "cart">): IsoDate => (f.cart && f.cart.week < f.addedOn ? f.cart.week : f.addedOn);

/** Article rentré à la maison (`item`) ou non (`null`) : une seule ligne de frigo par article et par semaine. */
export function setCartFood(db: Db, week: IsoDate, key: string, item: Pick<ShoppingItem, "name" | "quantity" | "unit"> | null, ctx: { today: IsoDate; addedBy: AddedBy }): void {
  db.delete(fridgeItems).where(and(eq(fridgeItems.cartWeek, week), eq(fridgeItems.cartKey, key))).run();
  if (item) db.insert(fridgeItems).values({ name: fridgeName(item.name), quantity: boughtQuantity(item), unit: item.unit, note: null, addedOn: ctx.today, addedBy: ctx.addedBy, cartWeek: week, cartKey: key }).run();
}

/** Remplace les prises d'un repas (liste vide : repas annulé, les aliments reviennent). */
export function setMealUses(db: Db, date: IsoDate, slot: string, uses: readonly FridgeUse[]): void {
  db.delete(fridgeUses).where(and(eq(fridgeUses.date, date), eq(fridgeUses.slot, slot))).run();
  if (uses.length) db.insert(fridgeUses).values(uses.map((u) => ({ ...u, date, slot }))).run();
}

type AddedBy = "athlete" | "conjoint";

/**
 * Ajoute une liste libre. La viande crue d'un morceau précis avec son poids devient un achat de la semaine
 * (menu et courses en tiennent compte) ; le reste va au frigo. Un aliment déjà noté est mis à jour.
 */
export function addFoods(db: Db, text: string, ctx: { weekStart: IsoDate; today: IsoDate; addedBy: AddedBy }): { added: string[]; meat: string[] } {
  const added: string[] = [];
  const meat: string[] = [];
  const known = new Map(listFridge(db).filter((i) => !i.cart && !i.cooked).map((i) => [normalizeText(i.name), i.id]));
  for (const f of parseFridgeText(text).slice(0, FRIDGE_TEXT_MAX_ITEMS)) {
    const cuts = meatCutsOf(f.name);
    if (cuts.length === 1 && f.unit === "g" && f.quantity !== null && addPurchase(db, { cut: cuts[0]!, grams: f.quantity, weekStart: ctx.weekStart, boughtOn: ctx.today, addedBy: ctx.addedBy })) {
      meat.push(cutById(cuts[0]!)!.label);
      continue;
    }
    const key = normalizeText(f.name);
    const prev = known.get(key);
    // La quantité tapée est celle d'aujourd'hui : les repas déjà mangés sont ajoutés, puisqu'ils seront retirés.
    const eaten = prev === undefined ? [] : db.select().from(fridgeUses).where(eq(fridgeUses.itemId, prev)).all();
    const sameUnit = prev !== undefined && db.select().from(fridgeItems).where(eq(fridgeItems.id, prev)).get()?.unit === f.unit;
    const quantity = f.quantity !== null && sameUnit ? f.quantity + eaten.reduce((n, u) => n + (u.quantity ?? 0), 0) : f.quantity;
    if (prev !== undefined && !sameUnit) db.delete(fridgeUses).where(eq(fridgeUses.itemId, prev)).run();
    else if (prev !== undefined) for (const u of eaten.filter((x) => x.quantity === null)) db.delete(fridgeUses).where(and(eq(fridgeUses.itemId, prev), eq(fridgeUses.date, u.date), eq(fridgeUses.slot, u.slot))).run();
    const values = { quantity, unit: f.unit, note: f.note, addedOn: ctx.today, addedBy: ctx.addedBy };
    if (prev !== undefined) db.update(fridgeItems).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(fridgeItems.id, prev)).run();
    else {
      const id = db.insert(fridgeItems).values({ name: f.name, ...values }).returning({ id: fridgeItems.id }).get().id;
      known.set(key, id);
    }
    added.push(f.name);
  }
  return { added, meat };
}

/**
 * Retire un aliment. S'il a servi à des repas, la ligne reste comme « finie » (masquée) : la liste de courses de
 * la semaine ne redemande pas ce qui a déjà été mangé.
 */
export function deleteFood(db: Db, id: number): boolean {
  const eaten = db.select().from(fridgeUses).where(eq(fridgeUses.itemId, id)).all().reduce((n, u) => n + (u.quantity ?? 0), 0);
  // Plat cuisiné jeté ou donné : la ligne reste, le batch le montre toujours « Cuisiné ».
  const cooked = db.select().from(fridgeItems).where(eq(fridgeItems.id, id)).get()?.cookedRecipe != null;
  if (eaten > 0 || cooked) return db.update(fridgeItems).set({ quantity: eaten }).where(eq(fridgeItems.id, id)).run().changes > 0;
  return db.delete(fridgeItems).where(eq(fridgeItems.id, id)).run().changes > 0;
}
export const clearFridge = (db: Db): number => listFridge(db).filter((f) => deleteFood(db, f.id)).length;

/** Viande notée sans poids : le morceau et le poids en font un achat de la semaine. */
export function weighMeat(db: Db, id: number, cut: CutId, grams: number, ctx: { weekStart: IsoDate; addedBy: AddedBy }): boolean {
  const item = listFridge(db).find((i) => i.id === id);
  if (!item || !meatCutsOf(item.name).includes(cut) || !(grams > 0 && grams <= PURCHASE_MAX_G)) return false;
  return db.transaction((tx) => {
    const ok = addPurchase(tx as unknown as Db, { cut, grams, weekStart: ctx.weekStart, boughtOn: item.addedOn, addedBy: ctx.addedBy });
    if (ok) tx.delete(fridgeItems).where(eq(fridgeItems.id, id)).run();
    return ok;
  });
}

/** Reste d'un achat en dessous duquel on ne propose plus de recette (g). */
const MEAT_MIN_LEFT_G = 100;

export interface FridgeView {
  items: (StoredFood & { cuts: readonly CutId[]; unused: boolean })[];
  main: FridgeMatch<RecipeWithId>[];
  small: FridgeMatch<RecipeWithId>[];
}

/**
 * Aliments et recettes possibles : la viande déjà prévue au menu n'est plus proposée pour un autre plat. `cooked` : bases
 * déjà cuites ; `passed` : repas passés pas encore notés (`passedUses`).
 */
export function fridgeView(db: Db, now: LocalNow, purchases: PurchaseOverview, recipes: readonly RecipeWithId[], cooked: readonly Available[] = [], passed: readonly FridgeUse[] = []): FridgeView {
  const items = shownFridge(db, now, passed).filter((i) => !i.cooked);
  const available: Available[] = [
    ...cooked,
    ...items.map((i) => ({ label: i.name, quantity: i.quantity, unit: i.unit })),
    ...purchases.cuts.filter((c) => c.left >= MEAT_MIN_LEFT_G).map((c) => ({ label: c.cut.label, quantity: c.left, unit: "g" as const, cut: c.cut.id })),
  ];
  const unused = unusedFoods(items, recipes);
  const matches = available.length ? fridgeMatches(available, recipes) : [];
  const isMain = (r: RecipeWithId) => r.slots.includes("dejeuner") || r.slots.includes("diner");
  return {
    items: items.map((i) => ({ ...i, cuts: meatCutsOf(i.name), unused: unused.has(i.id) })),
    main: matches.filter((m) => isMain(m.recipe)),
    small: matches.filter((m) => !isMain(m.recipe)),
  };
}
