import { normalizeText } from "./text";

/**
 * Variété des légumes (Athlète, 17 décembre 2026 : « la variété des légumes dans la semaine et a minima entre
 * semaines »). Fonctions pures : légumes d'une recette, légume principal, compteur de la semaine. Le menu préfère
 * les plats dont le légume principal n'est pas déjà servi 2 fois dans la semaine, ni servi la semaine d'avant.
 */
export interface Vegetable { id: string; label: string; re: RegExp }

/** Légumes reconnus dans un nom d'ingrédient normalisé. Aromates (oignon, ail, herbes) et sauces tomate exclus. */
export const VEGETABLES: readonly Vegetable[] = [
  { id: "courgette", label: "courgette", re: /\bcourgettes?\b/ },
  { id: "brocoli", label: "brocoli", re: /\bbrocolis?\b/ },
  { id: "chou_fleur", label: "chou-fleur", re: /\bchoux?[- ]fleurs?\b/ },
  { id: "carotte", label: "carotte", re: /\bcarottes?\b/ },
  { id: "haricot_vert", label: "haricots verts", re: /\bharicots? verts?\b/ },
  { id: "poivron", label: "poivron", re: /\bpoivrons?\b/ },
  { id: "champignon", label: "champignon", re: /\bchampignons?\b/ },
  { id: "pois_gourmand", label: "pois gourmands", re: /\bpois gourmands?\b/ },
  { id: "petit_pois", label: "petits pois", re: /\bpetits? pois\b/ },
  { id: "tomate", label: "tomate", re: /^tomates?( cerises?| fraiches?| en grappes?| grappes?| anciennes?)?$/ },
  { id: "aubergine", label: "aubergine", re: /\baubergines?\b/ },
  { id: "poireau", label: "poireau", re: /\bpoireaux?\b/ },
  { id: "epinard", label: "épinards", re: /\bepinards?\b/ },
  { id: "chou", label: "chou", re: /\bchoux?( rouge| blanc| vert| chinois| kale)?\b(?![- ]fleur)/ },
  { id: "fenouil", label: "fenouil", re: /\bfenouils?\b/ },
  { id: "courge", label: "courge", re: /\b(courges?|butternuts?|potimarrons?|potirons?)\b/ },
  { id: "betterave", label: "betterave", re: /\bbetteraves?\b/ },
  { id: "concombre", label: "concombre", re: /\bconcombres?\b/ },
  { id: "salade", label: "salade", re: /\b(salades?|mache|roquette|laitue|endives?)\b/ },
  { id: "asperge", label: "asperge", re: /\basperges?\b/ },
  { id: "navet", label: "navet", re: /\bnavets?\b/ },
  { id: "celeri", label: "céleri", re: /\bceleris?\b/ },
  { id: "artichaut", label: "artichaut", re: /\bartichauts?\b/ },
  { id: "panais", label: "panais", re: /\bpanais\b/ },
  { id: "pousse_soja", label: "pousses de soja", re: /\bpousses? de soja\b/ },
  { id: "soupe", label: "soupe de légumes", re: /\b(soupes?|veloutes?|potages?)\b/ },
];
const BY_ID = new Map(VEGETABLES.map((v) => [v.id, v]));
export const vegetableLabel = (id: string) => BY_ID.get(id)?.label ?? id;

export function vegetableOfName(name: string): Vegetable | null {
  const n = normalizeText(name);
  return VEGETABLES.find((v) => v.re.test(n)) ?? null;
}

interface VegRecipe { ingredients?: readonly { name?: string; quantity?: number; base?: string | null }[] }
export type VegBases = ReadonlyMap<string, VegRecipe>;

/**
 * Légumes d'une recette avec leur poids (fiche, et bases « légumes » d'un plat d'assemblage, au prorata des
 * grammes pris sur la base), du plus lourd au plus léger.
 */
export function recipeVegetables(r: VegRecipe | undefined, bases?: VegBases): { id: string; grams: number }[] {
  const out = new Map<string, number>();
  const add = (id: string, g: number) => out.set(id, (out.get(id) ?? 0) + g);
  for (const i of r?.ingredients ?? []) {
    if (i.base) {
      const b = bases?.get(i.base);
      const inBase = (b?.ingredients ?? []).flatMap((x) => {
        const v = x.name && !x.base ? vegetableOfName(x.name) : null;
        return v ? [{ id: v.id, g: x.quantity ?? 0 }] : [];
      });
      const total = inBase.reduce((s, x) => s + x.g, 0);
      for (const x of inBase) if (total > 0) add(x.id, ((i.quantity ?? 0) * x.g) / total);
      continue;
    }
    const v = i.name ? vegetableOfName(i.name) : null;
    if (v) add(v.id, i.quantity ?? 0);
  }
  return [...out.entries()].map(([id, grams]) => ({ id, grams })).sort((a, b) => b.grams - a.grams || a.id.localeCompare(b.id));
}

/** Légume principal d'une recette (le plus lourd), `null` sans légume reconnu. */
export const mainVegetable = (r: VegRecipe | undefined, bases?: VegBases): string | null => recipeVegetables(r, bases)[0]?.id ?? null;

/** Au-delà de ce nombre de plats différents avec le même légume principal dans la semaine, les autres passent devant. */
export const VEGETABLE_WEEK_SOFT_MAX = 2;

/** Légumes différents servis sur un ensemble de plats (compteur de la page Menu), par nombre de plats décroissant. */
export function weekVegetables(recipes: readonly (VegRecipe | undefined)[], bases?: VegBases): { id: string; label: string; dishes: number }[] {
  const n = new Map<string, number>();
  for (const r of recipes) for (const v of recipeVegetables(r, bases)) n.set(v.id, (n.get(v.id) ?? 0) + 1);
  return [...n.entries()].map(([id, dishes]) => ({ id, label: vegetableLabel(id), dishes })).sort((a, b) => b.dishes - a.dishes || a.id.localeCompare(b.id));
}
