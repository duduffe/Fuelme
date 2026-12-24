import { STARCH_INFO } from "./constants";
import type { Recipe } from "./recipe.schema";
import type { StarchKind } from "./starchPortion";
import { addDays, daysBetween, weekStart, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/** Jours au frigo après le batch ; ce qui se mange plus tard dans la semaine est congelé. */
export const FRIDGE_DAYS = { dish: 2, starch: 3 } as const;
/** Le batch des repas de ce jour-là : le dimanche d'avant, sauf s'il a été déplacé. */
export const usualBatchDay = (date: IsoDate): IsoDate => addDays(weekStart(date), -1);

/** Les féculents pesés ce jour-là sortent-ils d'un sachet congelé ? */
export const starchFrozenOn = (date: IsoDate, batchDay: IsoDate = usualBatchDay(date)): boolean => daysBetween(batchDay, date) > FRIDGE_DAYS.starch;

/** Féculents cuits au batch, par repas (`mealKey`) : ce qui attend vraiment dans les boîtes et les sachets. */
export type StarchBags = Record<string, StarchKind>;
export const mealKey = (date: IsoDate, slot: MealSlot): string => `${date}:${slot}`;

/** Un repas changé après le batch garde le féculent déjà cuit pour lui ; un plat de placard ou complet a le sien. */
export function withBag<T extends { starch_included?: boolean; sos_kind?: unknown; lego: { starch_options: readonly StarchKind[] } }>(dish: T, kind: StarchKind | undefined): T {
  if (!kind || ownStarch(dish) || dish.lego.starch_options[0] === kind) return dish;
  return { ...dish, lego: { ...dish.lego, starch_options: [kind, ...dish.lego.starch_options.filter((k) => k !== kind)] } };
}
export const ownStarch = (d: { starch_included?: boolean; sos_kind?: unknown }): boolean => !!d.starch_included || !!d.sos_kind;

/** Où attend le féculent d'un repas : au frigo, dans son sachet au congélateur, ou à cuire parce que le batch n'est pas encore fait. */
export type StarchSource = "frigo" | "congelateur" | "a_cuire";
export type StarchSources = ReadonlyMap<string, StarchSource>;

/**
 * Ce qu'il faut en dire au repas `key`. Celui du frigo se réchauffe dans l'assiette, avec le plat du batch : on n'en parle
 * que si le plat, lui, sort de la poêle (`cookedNow`) et se mange chaud.
 */
export function starchSourceAt(d: { starch_included?: boolean; sos_kind?: unknown; eaten_cold?: boolean }, key: string, sources: StarchSources | undefined, cookedNow: boolean): StarchSource | undefined {
  const source = ownStarch(d) ? undefined : sources?.get(key);
  return source === "frigo" && (!cookedNow || d.eaten_cold) ? undefined : source;
}

/**
 * Comment le servir. Un sachet se réchauffe sans décongeler (Panasonic, 600 W : 150 g en 2 à 3 min, 300 g en 4 à 5) ; à
 * cuire, la durée compte l'eau qui chauffe.
 */
export function starchSourceText(source: StarchSource, grams: number, kind: StarchKind = "riz_basmati"): string {
  if (source === "frigo") return "au frigo : 1 min 30 au micro-ondes";
  if (source === "congelateur") return `au congélateur : ${Math.max(2, Math.ceil(grams / 60))} min au micro-ondes`;
  const { cookedPerRaw, cookMin } = STARCH_INFO[kind];
  return `à cuire : ${Math.round(grams / cookedPerRaw / 5) * 5} g avant cuisson, ${cookMin} min`;
}

type Stored = Partial<Pick<Recipe, "storage" | "batch_cooking">>;

/** Plat rangé au congélateur, ou à sortir à l'avance : à décongeler avant le repas. */
export const isFrozenDish = (r: Pick<Stored, "storage">) => r.storage?.mode === "congelateur" || (r.storage?.thaw_lead_h ?? 0) > 0;

/**
 * Ce plat sort-il du congélateur pour ce jour-là ? Un plat mangé dans les deux jours après le batch est resté au frigo ;
 * la viande, les crevettes ou le poisson d'une cuisson du jour, jamais.
 */
export const needsThaw = (d: Stored, date: IsoDate, batchDay: IsoDate = usualBatchDay(date)): boolean =>
  isFrozenDish(d) && !(d.batch_cooking !== false && daysBetween(batchDay, date) <= FRIDGE_DAYS.dish);

/** Le plat tel qu'il attend ce jour-là, quand le batch a été déplacé : encore au frigo, il n'y a rien à sortir la veille. */
export const storedFor = <T extends Pick<Recipe, "storage" | "batch_cooking">>(d: T, date: IsoDate, batchDay: IsoDate): T =>
  isFrozenDish(d) && !needsThaw(d, date, batchDay) ? { ...d, storage: { ...d.storage!, mode: "frigo", thaw_lead_h: 0 } } : d;
