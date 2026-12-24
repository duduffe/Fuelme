import { isAthleteDessert } from "./ingredientText";
import { isProteinLine, lineFactor, type Preparation, type ShoppingItem } from "./shopping";
import { mealKey } from "./storage";
import { normalizeText } from "./text";
import { addDays } from "./time";

/**
 * Ce qui se cuisine et se sert à un repas (24 décembre 2026). La fiche donne ses quantités pour quatre parts ; on n'achète
 * que ce que mangent les présents. La consigne donne donc les quantités de ce repas-là, la part à garder pour le
 * lendemain, et la part de l'Athlète, dont l'assiette compte plus de viande que les autres.
 */
export interface Serving {
  /** Quantités de cette cuisson, déjeuner du lendemain compris quand il en vient. */
  ingredients: { name: string; quantity: number; unit: ShoppingItem["unit"] }[];
  /** Part du plat à garder pour le lendemain midi, avant de servir. */
  aside: number | null;
  /** Sa part de ce qui est servi ; `null` : elle mange seule, tout est pour elle. */
  mine: number | null;
  /** « 2 wraps » : un plat qui se compte, à la place d'une fraction. */
  count: string | null;
}

type Meal = NonNullable<Preparation["meals"]>[number];
type R = Preparation["recipe"];

const FRACTIONS: readonly (readonly [value: number, text: string])[] = [
  [1 / 8, "un huitième"], [1 / 6, "un sixième"], [1 / 5, "un cinquième"], [1 / 4, "un quart"], [1 / 3, "un tiers"],
  [2 / 5, "un gros tiers"], [1 / 2, "la moitié"], [3 / 5, "un peu plus de la moitié"], [2 / 3, "deux tiers"], [3 / 4, "trois quarts"], [4 / 5, "quatre cinquièmes"],
];
/** La fraction simple la plus proche, celle qu'on sait couper à l'œil. */
export const fractionText = (share: number): string => FRACTIONS.reduce((a, b) => (Math.abs(b[0] - share) < Math.abs(a[0] - share) ? b : a))[1];

/** Ce que chaque ligne de la fiche met dans ce repas, pour tous ceux qui le mangent : la viande suit les portions de viande. */
function mealContent(p: Preparation, m: Meal): number[] {
  const meals = p.meals ?? [];
  const sum = (f: (x: Meal) => number) => meals.reduce((s, x) => s + f(x), 0) || 1;
  const parts = { all: sum((x) => x.weight), meat: sum((x) => x.meat ?? x.weight), athlete: sum((x) => Number(x.athlete ?? true)) };
  return p.recipe.ingredients.map((ing) => {
    const part = ing.scope === "athlete" ? Number(m.athlete ?? true) / parts.athlete : isProteinLine(p.recipe, ing) ? (m.meat ?? m.weight) / parts.meat : m.weight / parts.all;
    return ing.quantity * lineFactor(p, ing) * part;
  });
}

const total = (values: readonly number[], keep: (i: number) => boolean) => values.reduce((s, v, i) => s + (keep(i) ? v : 0), 0);
/** Au poids seulement : les pièces suivent le reste du plat, et le dessert se sert à part. */
const weighed = (p: Preparation) => (i: number) => p.recipe.ingredients[i]!.unit !== "piece" && !isAthleteDessert(p.recipe.ingredients[i]!.name);

/** Part de chaque repas dans le plat. */
export function mealShares(p: Preparation): number[] {
  const meals = p.meals ?? [];
  const got = meals.map((m) => total(mealContent(p, m), weighed(p)));
  const all = got.reduce((s, g) => s + g, 0);
  return all > 0 ? got.map((g) => g / all) : meals.map((m) => m.weight / (meals.reduce((s, x) => s + x.weight, 0) || 1));
}

/** « Part Athlète : 1/5 des pizzas », « 2 wraps garnis » : la fiche le dit elle-même. */
const STATED_RE = /\b(?:part|portion) athl[eè]te\s*:\s*(?:environ\s*)?1\/(\d)\b/i;
const COUNT_RE = /^\d+ wraps?\b/i;

/**
 * Sa part d'un repas partagé. Son assiette est celle de la fiche : une des parts de la famille, plus son supplément. Elle
 * se mesure sur la viande, qui fait ses 40 g de protéines ; sur tout le plat s'il contient déjà son féculent.
 */
function athleteShare(p: Preparation, m: Meal, content: readonly number[]): number | null {
  if (m.athlete === false || m.weight <= 1 + 1e-9) return null;
  const { ingredients: lines, servings_famille, yield_athlete_meals, starch_included, steps_md } = p.recipe;
  const stated = STATED_RE.exec(steps_md);
  const parts = stated ? Number(stated[1]) : Math.max(1, servings_famille) + Math.max(1, yield_athlete_meals) - 1;
  const plate = lines.map((ing, i) => (ing.scope === "athlete" ? content[i]! : ing.quantity / parts));
  const meat = (i: number) => isMeat(p.recipe, lines[i]!);
  const basis = !starch_included && total(content, meat) > 0 ? meat : weighed(p);
  const all = total(content, basis);
  return all > 0 ? Math.min(1, total(plate, basis) / all) : 1 / m.weight;
}
/** La viande du plat, et le supplément de l'Athlète qui porte le même nom. */
const isMeat = (r: R, line: R["ingredients"][number]): boolean =>
  line.scope === "famille" ? isProteinLine(r, line) : r.ingredients.some((o) => o.scope === "famille" && normalizeText(o.name) === normalizeText(line.name));

/** Une quantité qui se pèse : par 10 g au-dessus de 100, par 5 g au-dessus de 20, sinon au gramme ; les pièces, entières. */
const kitchen = (q: number, unit: ShoppingItem["unit"]): number => {
  if (unit === "piece") return Math.ceil(q - 1e-9);
  const step = q >= 100 ? 10 : q >= 20 ? 5 : 1;
  return Math.max(1, Math.round(q / step) * step);
};

/** `next` : le déjeuner du lendemain, quand il sort de cette même cuisson ; le lundi, il vient du menu suivant. */
export function servingOf(p: Preparation, m: Meal, next: { p: Preparation; m: Meal } | null = null): Serving {
  const [now, later] = [mealContent(p, m), next ? mealContent(next.p, next.m) : null];
  const merged = new Map<string, Serving["ingredients"][number] & { written: number }>();
  p.recipe.ingredients.forEach((ing, i) => {
    if (isAthleteDessert(ing.name)) return;
    const quantity = now[i]! + (later?.[i] ?? 0);
    if (quantity <= 1e-9) return;
    const key = `${ing.name}|${ing.unit}`;
    const same = merged.get(key);
    if (same) Object.assign(same, { quantity: same.quantity + quantity, written: same.written + ing.quantity });
    else merged.set(key, { name: ing.name, quantity, unit: ing.unit, written: ing.quantity });
  });
  const [mass, massLater] = [total(now, weighed(p)), later ? total(later, weighed(p)) : 0];
  return {
    // Toute la fiche : ses quantités, telles quelles.
    ingredients: [...merged.values()].map(({ written, ...i }) => ({ ...i, quantity: Math.abs(i.quantity - written) < 1e-6 ? written : kitchen(i.quantity, i.unit) })),
    aside: next ? (mass + massLater > 0 ? massLater / (mass + massLater) : next.m.weight / (m.weight + next.m.weight)) : null,
    mine: athleteShare(p, m, now),
    count: COUNT_RE.exec(p.recipe.lego.instructions)?.[0] ?? null,
  };
}

/** « Avant de servir, mets un quart du plat de côté : c'est ta boîte de demain. » */
export const asideText = (aside: number, forWhat: "ta boîte" | "sa boîte" | "le déjeuner"): string => `Avant de servir, mets ${fractionText(aside)} du plat de côté : c'est ${forWhat} de demain.`;
/** Ce qui est déjà gardé quand on se sert, pour la page du jour : « une fois un quart du plat gardé pour demain midi ». */
export const keptText = (s: Pick<Serving, "aside"> | undefined): string | null => (s?.aside ? `une fois ${fractionText(s.aside)} du plat gardé pour demain midi` : null);
/** « un tiers du plat », « un tiers du reste » une fois la boîte mise de côté ; `null` : tout est pour elle. */
export const shareText = (s: Omit<Serving, "ingredients"> | undefined): string | null => (s?.mine ? (s.count ?? `${fractionText(s.mine)} du ${s.aside ? "reste" : "plat"}`) : null);

/** Ce que sert chaque repas, par `mealKey`. */
export type Servings = ReadonlyMap<string, Serving>;

/**
 * Tous les repas d'une ou de plusieurs semaines. Un plat cuit le jour même et repris le lendemain midi se cuisine en une
 * fois, la veille au soir (le dîner du dimanche fait la boîte du lundi) ; ceux du batch ont chacun leur boîte.
 */
export function weekServings(preparations: readonly Preparation[]): Map<string, Serving> {
  const all = preparations.flatMap((p) => (p.meals ?? []).map((m) => ({ p, m })));
  const nextLunch = (p: Preparation, m: Meal) => all.find((x) => x.p.recipe.id === p.recipe.id && x.m.slot === "dejeuner" && x.m.date === addDays(m.date, 1)) ?? null;
  return new Map(all.map(({ p, m }) => [mealKey(m.date, m.slot), servingOf(p, m, p.recipe.batch_cooking === false && m.slot === "diner" ? nextLunch(p, m) : null)]));
}
