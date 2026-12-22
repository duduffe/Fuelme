import { and, eq } from "drizzle-orm";
import { menuStock } from "@/domain/menu";
import { allocateStock, basesBySlug, cutById, MEAT_CUTS, recipeCuts, stockByCut, stockFromByCut, type CutId, type MeatCut, type Purchase, type StockAllocation } from "@/domain/purchases";
import type { IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { purchases } from "../db/schema";
import { listRecipes } from "./recipes";

/** Poids maximal d'un achat (g) : au-delà, faute de frappe probable. */
export const PURCHASE_MAX_G = 10_000;

export function listPurchases(db: Db, weekStart: IsoDate): Purchase[] {
  return db
    .select()
    .from(purchases)
    .where(eq(purchases.weekStartDate, weekStart))
    .orderBy(purchases.id)
    .all()
    .map((p) => ({ id: p.id, cut: p.cut, grams: p.grams, weekStart: p.weekStartDate, boughtOn: p.boughtOn }));
}

/** Achats de la semaine, en grammes par morceau (générateur du menu, liste de courses). */
export function weekStock(db: Db, weekStart: IsoDate): Map<CutId, number> {
  return stockByCut(listPurchases(db, weekStart), weekStart);
}

/** Jour d'achat par morceau (les repas d'avant ne le consomment pas). */
export function weekStockFrom(db: Db, weekStart: IsoDate): Map<CutId, IsoDate> {
  return stockFromByCut(listPurchases(db, weekStart), weekStart);
}

export function addPurchase(db: Db, p: { cut: CutId; grams: number; weekStart: IsoDate; boughtOn: IsoDate; addedBy: "athlete" | "conjoint" }): boolean {
  if (!cutById(p.cut) || !(p.grams > 0 && p.grams <= PURCHASE_MAX_G)) return false;
  db.insert(purchases).values({ cut: p.cut, grams: Math.round(p.grams), weekStartDate: p.weekStart, boughtOn: p.boughtOn, addedBy: p.addedBy }).run();
  return true;
}

export function deletePurchase(db: Db, id: number, weekStart: IsoDate): boolean {
  return db.delete(purchases).where(and(eq(purchases.id, id), eq(purchases.weekStartDate, weekStart))).run().changes > 0;
}

export interface PurchaseOverview {
  purchases: (Purchase & { label: string })[];
  /** Par morceau acheté : repas prévus au menu, grammes non prévus, recettes disponibles. */
  cuts: (StockAllocation & { recipes: number; left: number })[];
}

/** Vue de la page « J'ai acheté » : où chaque achat est prévu dans le menu de la semaine. */
export function purchaseOverview(
  db: Db,
  weekStart: IsoDate,
  menu: Parameters<typeof allocateStock>[0]["menu"] | null,
  days: Parameters<typeof menuStock>[1],
): PurchaseOverview {
  const list = listPurchases(db, weekStart);
  const stock = stockByCut(list, weekStart);
  const recipes = listRecipes(db);
  const bases = basesBySlug(recipes);
  const usable = recipes.filter((r) => r.kind !== "base" && !r.is_sos && !r.retired && (r.slots.includes("dejeuner") || r.slots.includes("diner")));
  const recipeCount = (cut: MeatCut) => usable.filter((r) => recipeCuts(r, bases).some((c) => c.id === cut.id)).length;
  const plates = menuStock(stock, days)?.plates ?? (() => 1);
  const allocations = menu ? allocateStock({ stock, from: stockFromByCut(list, weekStart), menu, recipes, plates }) : [...stock].flatMap(([id, g]) => {
    const cut = cutById(id);
    return cut ? [{ cut, bought: g, used: 0, meals: [] }] : [];
  });
  return {
    purchases: list.map((p) => ({ ...p, label: cutById(p.cut)?.label ?? p.cut })),
    cuts: allocations.map((a) => ({ ...a, recipes: recipeCount(a.cut), left: Math.max(0, a.bought - a.used) })),
  };
}

export { MEAT_CUTS };
