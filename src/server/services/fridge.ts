import { eq } from "drizzle-orm";
import { fridgeMatches, meatCutsOf, parseFridgeText, unusedFoods, type Available, type FridgeItem, type FridgeMatch } from "@/domain/fridge";
import { cutById, type CutId } from "@/domain/purchases";
import { normalizeText } from "@/domain/text";
import type { IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { fridgeItems } from "../db/schema";
import { addPurchase, PURCHASE_MAX_G, type PurchaseOverview } from "./purchases";
import type { RecipeWithId } from "./recipes";

/** Aliments acceptés en une fois (liste collée par erreur). */
export const FRIDGE_TEXT_MAX_ITEMS = 60;

export function listFridge(db: Db): FridgeItem[] {
  return db.select().from(fridgeItems).orderBy(fridgeItems.id).all()
    .map((r) => ({ id: r.id, name: r.name, quantity: r.quantity, unit: r.unit, note: r.note, addedOn: r.addedOn }));
}

type AddedBy = "athlete" | "conjoint";

/**
 * Ajoute une liste libre. La viande crue d'un morceau précis avec son poids devient un achat de la semaine
 * (menu et courses en tiennent compte) ; le reste va au frigo. Un aliment déjà noté est mis à jour.
 */
export function addFoods(db: Db, text: string, ctx: { weekStart: IsoDate; today: IsoDate; addedBy: AddedBy }): { added: string[]; meat: string[] } {
  const added: string[] = [];
  const meat: string[] = [];
  const known = new Map(listFridge(db).map((i) => [normalizeText(i.name), i]));
  for (const f of parseFridgeText(text).slice(0, FRIDGE_TEXT_MAX_ITEMS)) {
    const cuts = meatCutsOf(f.name);
    if (cuts.length === 1 && f.unit === "g" && f.quantity !== null && addPurchase(db, { cut: cuts[0]!, grams: f.quantity, weekStart: ctx.weekStart, boughtOn: ctx.today, addedBy: ctx.addedBy })) {
      meat.push(cutById(cuts[0]!)!.label);
      continue;
    }
    const key = normalizeText(f.name);
    const prev = known.get(key);
    const values = { quantity: f.quantity, unit: f.unit, note: f.note, addedOn: ctx.today, addedBy: ctx.addedBy };
    if (prev) db.update(fridgeItems).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(fridgeItems.id, prev.id)).run();
    else {
      const id = db.insert(fridgeItems).values({ name: f.name, ...values }).returning({ id: fridgeItems.id }).get().id;
      known.set(key, { id, name: f.name, quantity: f.quantity, unit: f.unit, note: f.note, addedOn: ctx.today });
    }
    added.push(f.name);
  }
  return { added, meat };
}

export const deleteFood = (db: Db, id: number): boolean => db.delete(fridgeItems).where(eq(fridgeItems.id, id)).run().changes > 0;
export const clearFridge = (db: Db): number => db.delete(fridgeItems).run().changes;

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
  items: (FridgeItem & { cuts: readonly CutId[]; unused: boolean })[];
  main: FridgeMatch<RecipeWithId>[];
  small: FridgeMatch<RecipeWithId>[];
}

/** Aliments et recettes possibles : la viande déjà prévue au menu n'est plus proposée pour un autre plat. */
export function fridgeView(db: Db, purchases: PurchaseOverview, recipes: readonly RecipeWithId[]): FridgeView {
  const items = listFridge(db);
  const available: Available[] = [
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
