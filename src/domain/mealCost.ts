import { normalizeText } from "./text";

/**
 * « Semaine pas chère » (Athlète, 29 décembre 2026) : coût estimé d'une assiette, pour classer les plats entre eux,
 * jamais pour annoncer un budget. Viandes : prix moyens payés par les ménages en 2025 quand ils existent (FranceAgriMer,
 * juillet 2026 : haché de bœuf frais 15,50 €/kg, bœuf à griller 21,73, à braiser 13,84, longe de porc 9,04, jambon 14,73,
 * dinde 11,42). Le reste (filets de poulet, crevettes, légumes, épicerie) : ordres de grandeur, à corriger ici.
 */
interface Price { re: RegExp; kg?: number; piece?: number }

const PRICES: readonly Price[] = [
  // Viandes et poissons
  { re: /crevettes?|gambas/, kg: 24 },
  { re: /rumsteck|bavette|entrecote|faux filet|roti de boeuf/, kg: 21.7 },
  { re: /boeuf a braiser|paleron|joue/, kg: 13.8 },
  { re: /boeuf|steak/, kg: 15.5 },
  { re: /filets? mignons?/, kg: 13 },
  { re: /porc|echine/, kg: 9 },
  { re: /jambon|blanc de (dinde|poulet) en tranches/, kg: 14.7 },
  { re: /cuisses? de poulet|pilons?/, kg: 8.5 },
  { re: /bouillon/, kg: 1 },
  { re: /poulet/, kg: 14 },
  { re: /dinde/, kg: 11.4 },
  { re: /volaille|saucisses?|andouillettes?/, kg: 12 },
  { re: /colin|poisson|cabillaud/, kg: 12 },
  { re: /moules/, kg: 5 },
  { re: /oeufs?/, piece: 0.35, kg: 6 },
  // Laitages
  { re: /whey/, kg: 28 },
  { re: /barre proteinee/, piece: 2 },
  { re: /parmesan/, kg: 20 },
  { re: /mozzarella|feta|emmental|cottage|fromage frais/, kg: 10 },
  { re: /skyr|yaourt|fromage blanc/, kg: 4 },
  { re: /creme/, kg: 4 },
  { re: /lait/, kg: 1.1 },
  // Fruits à coque et graines
  { re: /pistaches?|noisettes?|cerneaux|amandes?/, kg: 18 },
  { re: /cacahuetes?|tahin|sesame/, kg: 9 },
  { re: /huile/, kg: 8 },
  // Légumes secs et féculents
  { re: /lentilles?|haricots? (rouges?|blancs?)|pois chiches?|mais/, kg: 3 },
  { re: /riz|semoule|farine|avoine|pates|muesli/, kg: 2.5 },
  { re: /pain|gnocchi|quenelles?/, kg: 5 },
  { re: /wraps?|galettes?/, piece: 0.35, kg: 6 },
  // Légumes et fruits
  { re: /artichauts?|pois gourmands?|aubergines? grillees?|mache/, kg: 9 },
  { re: /tomates? cerises?|mangue|fruits rouges/, kg: 7 },
  { re: /coulis|tomates? concassees?|concentre/, kg: 2.5 },
  { re: /carottes?|oignons?|pommes? de terre|chou|betteraves?/, kg: 2.5 },
  { re: /persil|basilic|menthe|coriandre|ciboulette|thym|aneth|citronnelle/, piece: 0.8, kg: 25 },
  { re: /ail|echalotes?|citrons?|banane|pomme|poire|kiwi|orange/, piece: 0.4, kg: 3 },
  { re: /concombre|salade/, piece: 1.2, kg: 5 },
  { re: /gingembre/, kg: 8 },
];
/** Aliment sans prix : un légume courant, une petite pièce. */
const DEFAULT = { kg: 4, piece: 0.5 };

const known = new Map<string, Price | undefined>();
/** Prix estimé d'une ligne d'ingrédient, en euros. */
export function lineCost(name: string, quantity: number, unit: string): number {
  if (!known.has(name)) { const n = normalizeText(name); known.set(name, PRICES.find((p) => p.re.test(n))); }
  const p = known.get(name);
  return unit === "piece" ? quantity * (p?.piece ?? DEFAULT.piece) : (quantity / 1000) * (p?.kg ?? DEFAULT.kg);
}

export interface CostRecipe {
  servings_famille?: number;
  yield_athlete_meals?: number;
  base_yield_g?: number | null;
  ingredients?: readonly { name?: string; quantity?: number; unit?: string; scope?: string; base?: string | null }[];
}

/** Coût estimé de l'assiette de l'Athlète : sa part de la fiche (bases comprises) et son supplément. */
export function plateCost(r: CostRecipe, bases: ReadonlyMap<string, CostRecipe>): number {
  const meals = Math.max(1, r.yield_athlete_meals ?? 1);
  const plates = Math.max(1, r.servings_famille ?? 4) + meals - 1;
  let total = 0;
  for (const i of r.ingredients ?? []) {
    const base = i.base ? bases.get(i.base) : undefined;
    const cost = base
      ? ((base.ingredients ?? []).reduce((t, x) => t + lineCost(x.name ?? "", x.quantity ?? 0, x.unit ?? "g"), 0) * (i.quantity ?? 0)) / Math.max(1, base.base_yield_g ?? 1000)
      : lineCost(i.name ?? "", i.quantity ?? 0, i.unit ?? "g");
    total += cost / (i.scope === "athlete" ? meals : plates);
  }
  return total;
}

/** Écart de prix qui compte dans le classement (€ par assiette) : en dessous, la variété départage. */
export const COST_STEP = 0.5;
/** Au-delà (4 € l'assiette), un plat est cher : dernier recours d'une semaine pas chère. */
export const PRICEY_STEPS = 4 / COST_STEP;
