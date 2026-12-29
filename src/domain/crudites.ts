import { isAvoided } from "./without";
import { isoWeekday, weekStart, type IsoDate } from "./time";

/**
 * L'entrée de crudités est nommée d'avance (Athlète, 24 décembre 2026 : ne plus rien avoir à décider) : une crudité
 * pour les midis, une pour les soirs, la même toute la semaine (deux choses à acheter), et l'autre paire la semaine
 * suivante. À midi, des légumes qui tiennent en boîte jusqu'au bureau. Saisons météorologiques, comme les recettes.
 */
export interface Crudite {
  /** Dans l'assiette : « carottes râpées ». */
  name: string;
  /** Sur la liste de courses : « carottes ». */
  buy: string;
  /** Portion d'une entrée. */
  grams: number;
}

const CAROTTES: Crudite = { name: "carottes râpées", buy: "carottes", grams: 100 };
const BETTERAVES: Crudite = { name: "betteraves en dés", buy: "betteraves cuites sous vide", grams: 100 };
const ENDIVES: Crudite = { name: "endives", buy: "endives", grams: 80 };
const MACHE: Crudite = { name: "mâche", buy: "mâche", grams: 50 };
const RADIS: Crudite = { name: "radis", buy: "radis", grams: 80 };
const CONCOMBRE: Crudite = { name: "concombre", buy: "concombre", grams: 100 };
const SALADE: Crudite = { name: "salade verte", buy: "salade verte", grams: 50 };
const TOMATES: Crudite = { name: "tomates", buy: "tomates", grams: 100 };

export const CRUDITES_BY_SEASON = {
  hiver: { dejeuner: [CAROTTES, BETTERAVES], diner: [ENDIVES, MACHE] },
  printemps: { dejeuner: [CAROTTES, RADIS], diner: [SALADE, CONCOMBRE] },
  ete: { dejeuner: [TOMATES, CONCOMBRE], diner: [SALADE, TOMATES] },
  automne: { dejeuner: [CAROTTES, BETTERAVES], diner: [SALADE, MACHE] },
} as const satisfies Record<string, Record<"dejeuner" | "diner", readonly [Crudite, Crudite]>>;

const seasonOf = (date: IsoDate): keyof typeof CRUDITES_BY_SEASON =>
  (["hiver", "printemps", "ete", "automne"] as const)[Math.floor((Number(date.slice(5, 7)) % 12) / 3)]!;

/** Crudité d'un déjeuner ou d'un dîner ; « semaine sans » : l'autre de la paire, à défaut celles de l'autre repas. La saison est celle du lundi : la semaine de courses ne change pas en route. */
export function cruditeFor(date: IsoDate, slot: "dejeuner" | "diner"): Crudite;
export function cruditeFor(date: IsoDate, slot: "dejeuner" | "diner", without: readonly string[] | undefined): Crudite | null;
export function cruditeFor(date: IsoDate, slot: "dejeuner" | "diner", without: readonly string[] = []): Crudite | null {
  const monday = isoWeekday(date) === 1 ? date : weekStart(date);
  const week = Math.round(Date.parse(`${monday}T12:00:00Z`) / (7 * 86_400_000));
  const season = CRUDITES_BY_SEASON[seasonOf(monday)];
  const first = (week + 1) % 2;
  const pair = season[slot];
  return [pair[first]!, pair[1 - first]!, ...season[slot === "diner" ? "dejeuner" : "diner"]].find((c) => !isAvoided(c.name, without)) ?? null;
}

/** « 100 g de carottes râpées », « 80 g d'endives ». */
export const cruditeText = (c: Pick<Crudite, "name" | "grams">): string => `${c.grams} g ${/^[aeiouyhéèêœ]/i.test(c.name) ? "d'" : "de "}${c.name}`;
