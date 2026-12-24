import type { Recipe } from "./recipe.schema";
import type { StarchKind } from "./starchPortion";
import { isoWeekday, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/** Le batch du dimanche reste au frigo jusqu'à ce jour-là (2 = mardi) ; pour la suite de la semaine, il est congelé. */
export const FRIDGE_UNTIL_WEEKDAY = { dish: 2, starch: 3 } as const;

/** Les féculents pesés ce jour-là sortent-ils d'un sachet congelé ? */
export const starchFrozenOn = (date: IsoDate): boolean => isoWeekday(date) > FRIDGE_UNTIL_WEEKDAY.starch;

/** Féculents cuits au batch, par repas (`mealKey`) : ce qui attend vraiment dans les boîtes et les sachets. */
export type StarchBags = Record<string, StarchKind>;
export const mealKey = (date: IsoDate, slot: MealSlot): string => `${date}:${slot}`;

/** Un repas changé après le batch garde le féculent déjà cuit pour lui ; un plat de placard ou complet a le sien. */
export function withBag<T extends { starch_included?: boolean; sos_kind?: unknown; lego: { starch_options: readonly StarchKind[] } }>(dish: T, kind: StarchKind | undefined): T {
  if (!kind || ownStarch(dish) || dish.lego.starch_options[0] === kind) return dish;
  return { ...dish, lego: { ...dish.lego, starch_options: [kind, ...dish.lego.starch_options.filter((k) => k !== kind)] } };
}
export const ownStarch = (d: { starch_included?: boolean; sos_kind?: unknown }): boolean => !!d.starch_included || !!d.sos_kind;

/** Un sachet de féculent se réchauffe sans décongeler (Panasonic, 600 W : 150 g en 2 à 3 min, 300 g en 4 à 5). */
export const frozenStarchText = (grams: number): string => `au congélateur : ${Math.max(2, Math.ceil(grams / 60))} min au micro-ondes`;

type Stored = Partial<Pick<Recipe, "storage" | "batch_cooking">>;

/** Plat rangé au congélateur, ou à sortir à l'avance : à décongeler avant le repas. */
export const isFrozenDish = (r: Pick<Stored, "storage">) => r.storage?.mode === "congelateur" || (r.storage?.thaw_lead_h ?? 0) > 0;

/**
 * Ce plat sort-il du congélateur pour ce jour-là ? Un plat du batch mangé le lundi ou le mardi est resté au frigo ; la
 * viande, les crevettes ou le poisson d'une cuisson du jour, jamais.
 */
export const needsThaw = (d: Stored, date: IsoDate): boolean =>
  isFrozenDish(d) && !(d.batch_cooking !== false && isoWeekday(date) <= FRIDGE_UNTIL_WEEKDAY.dish);
