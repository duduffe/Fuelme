import type { Recipe } from "./recipe.schema";
import { isoWeekday, type IsoDate } from "./time";

/** Le batch du dimanche reste au frigo jusqu'à ce jour-là (2 = mardi) ; pour la suite de la semaine, il est congelé. */
export const FRIDGE_UNTIL_WEEKDAY = { dish: 2, starch: 3 } as const;

type Stored = Partial<Pick<Recipe, "storage" | "batch_cooking">>;

/** Plat rangé au congélateur, ou à sortir à l'avance : à décongeler avant le repas. */
export const isFrozenDish = (r: Pick<Stored, "storage">) => r.storage?.mode === "congelateur" || (r.storage?.thaw_lead_h ?? 0) > 0;

/**
 * Ce plat sort-il du congélateur pour ce jour-là ? Un plat du batch mangé le lundi ou le mardi est resté au frigo ; la
 * viande, les crevettes ou le poisson d'une cuisson du jour, jamais.
 */
export const needsThaw = (d: Stored, date: IsoDate): boolean =>
  isFrozenDish(d) && !(d.batch_cooking !== false && isoWeekday(date) <= FRIDGE_UNTIL_WEEKDAY.dish);
