import { parseSteps } from "./cookView";
import { OVEN_APPLIANCES, type Appliance, type Protein, STORES, UNITS } from "./recipe.schema";
import { normalizeText } from "./text";

/**
 * « Recette rapide » : la recette est tapée (ou collée) en texte libre, une ligne par ingrédient,
 * et tout ce qui peut l'être est déduit par des règles fixes (aucune IA) : quantités, magasin,
 * protéine principale, appareil, four, temps. Le résultat reste une proposition, relue dans la fiche.
 */

type Unit = (typeof UNITS)[number];
type Store = (typeof STORES)[number];

export interface QuickIngredient {
  name: string;
  quantity: number;
  unit: Unit;
  store: Store;
  pantry: boolean;
}

/** Habitudes tirées des recettes déjà enregistrées : nom normalisé → magasin et placard. */
export type KnownIngredients = Readonly<Record<string, { store: Store; pantry: boolean }>>;

const UNIT_FACTORS: readonly [RegExp, Unit, number][] = [
  [/^(?:kg|kilos?|kilogrammes?)$/, "g", 1000],
  [/^(?:g|gr|grammes?)$/, "g", 1],
  [/^(?:l|litres?)$/, "ml", 1000],
  [/^dl$/, "ml", 100],
  [/^cl$/, "ml", 10],
  [/^ml$/, "ml", 1],
];
const SPOONS: readonly [RegExp, number][] = [
  [/^(?:c\.?\s*a\s*s\.?|cas|cs|c\.?\s*(?:a\s*)?soupe|cuilleres?\s*a\s*soupe)(?![a-z])\.?\s*/, 15],
  [/^(?:c\.?\s*a\s*c\.?|cac|cc|c\.?\s*(?:a\s*)?cafe|cuilleres?\s*a\s*cafe)(?![a-z])\.?\s*/, 5],
];
const NUMBER = String.raw`(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|½|¼|¾)`;
const LEAD_RE = new RegExp(String.raw`^${NUMBER}\s*`);
const TAIL_RE = new RegExp(String.raw`^(.*?)[\s:,(–-]+${NUMBER}\s*(kg|kilos?|g|gr|grammes?|l|litres?|dl|cl|ml)?\)?$`);
const PANTRY_RE = /^(sel|poivre|sel et poivre|sel, poivre|eau|huile(?: d'olive| de colza| de coco)?|herbes de provence|paprika(?: doux| fume)?|cumin|thym|laurier|origan|muscade|cannelle|vinaigre(?: de cidre| balsamique)?|moutarde|sauce soja|levure chimique|fecule de mais|bouillon(?: de volaille| de legumes)?)$/;

const toNumber = (raw: string): number => {
  const s = raw.replace(/\s/g, "");
  if (s === "½") return 0.5;
  if (s === "¼") return 0.25;
  if (s === "¾") return 0.75;
  if (s.includes("/")) {
    const [a, b] = s.split("/").map((x) => Number(x.replace(",", ".")));
    return b ? a! / b : NaN;
  }
  return Number(s.replace(",", "."));
};

const cleanName = (s: string): string =>
  s.replace(/^(?:de |d'|d’|du |des |de la |de l'|de l’)/i, "").replace(/\s+/g, " ").replace(/[.;,:]+$/, "").trim();

/**
 * Lit une ligne d'ingrédient : « 200 g de poulet », « 1,5 kg carottes », « 2 courgettes », « 1/2 citron »,
 * « 1 c. à soupe d'huile d'olive » (15 ml), « poulet : 200 g », « sel » (une pincée, au placard).
 * `null` pour une ligne vide ou un titre de rubrique (« Pour la sauce : »).
 */
export function parseIngredientLine(line: string): { name: string; quantity: number; unit: Unit; noQuantity: boolean } | null {
  let s = line.replace(/^\s*(?:[-*•–]|\d+[.)](?=\s))\s*/, "").trim();
  if (s.length < 2 || /:\s*$/.test(s)) return null;
  const lead = LEAD_RE.exec(s);
  if (lead) {
    let quantity = toNumber(lead[1]!);
    s = s.slice(lead[0].length);
    let unit: Unit = "piece";
    const norm = normalizeText(s);
    const spoon = SPOONS.map(([re, ml]) => [re.exec(norm), ml] as const).find(([m]) => m);
    const word = /^([a-z]+)\.?(?:\s+|$)/.exec(norm);
    const factor = word && UNIT_FACTORS.find(([re]) => re.test(word[1]!));
    if (spoon) {
      quantity *= spoon[1];
      unit = "ml";
      s = s.slice(spoon[0]![0].length);
    } else if (factor) {
      quantity *= factor[2];
      unit = factor[1];
      s = s.slice(word![0].length);
    }
    const name = cleanName(s);
    if (name.length < 2 || !(quantity > 0)) return null;
    return { name, quantity: round(quantity), unit, noQuantity: false };
  }
  const tail = TAIL_RE.exec(s);
  if (tail && tail[1]!.trim().length >= 2) {
    const u = tail[3] ? UNIT_FACTORS.find(([re]) => re.test(tail[3]!.toLowerCase())) : undefined;
    const quantity = toNumber(tail[2]!) * (u ? u[2] : 1);
    if (quantity > 0) return { name: cleanName(tail[1]!), quantity: round(quantity), unit: u ? u[1] : "piece", noQuantity: false };
  }
  return { name: cleanName(s), quantity: 1, unit: "piece", noQuantity: true };
}

const round = (q: number): number => Math.round(q * 100) / 100;

const STORE_RULES: readonly [RegExp, Store][] = [
  [/surgele|picard|crevette|pois gourmand/, "picard"],
  [/jambon|lardon|bacon|bouillon/, "gms"],
  [/poulet|dinde|boeuf|porc|steak|hache|rumsteck|filet mignon|escalope|aiguillette|saucisse|roti|echine|braiser|bavette|volaille|canard/, "ferme_collonges"],
  [/huile|farine|sucre|sel\b|poivre|riz|pates?\b|semoule|quinoa|lentille|coulis|concasse|concentre|conserve|bouillon|moutarde|vinaigre|sauce|epice|paprika|cumin|herbes de provence|levure|fecule|flocon|muesli|lait|creme|yaourt|skyr|fromage blanc|emmental|parmesan|mozzarella|beurre|oeuf|whey|cacao|chocolat|miel|amande|noix|noisette|olive|capre|cornichon|mais|haricots rouges|wrap|pain|vin\b|ananas au naturel/, "gms"],
];

/** Magasin habituel : d'abord celui des recettes déjà enregistrées, sinon des règles par mot-clé, sinon Grand Frais. */
export function guessStore(name: string, known: KnownIngredients = {}): { store: Store; pantry: boolean } {
  const n = normalizeText(name);
  const hit = known[n];
  if (hit) return hit;
  const store = STORE_RULES.find(([re]) => re.test(n))?.[1] ?? "grand_frais";
  return { store, pantry: PANTRY_RE.test(n) };
}

/** Table des habitudes à partir des recettes existantes (magasin le plus fréquent par ingrédient). */
export function knownIngredients(recipes: readonly { ingredients: readonly { name: string; store: Store; pantry: boolean; base?: string | null }[] }[]): KnownIngredients {
  const count = new Map<string, Map<string, number>>();
  for (const r of recipes)
    for (const i of r.ingredients) {
      if (i.base) continue;
      const key = normalizeText(i.name);
      const m = count.get(key) ?? new Map<string, number>();
      const k = `${i.store}|${i.pantry ? 1 : 0}`;
      m.set(k, (m.get(k) ?? 0) + 1);
      count.set(key, m);
    }
  const out: Record<string, { store: Store; pantry: boolean }> = {};
  for (const [key, m] of [...count].sort(([a], [b]) => a.localeCompare(b))) {
    const best = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    const [store, pantry] = best.split("|");
    out[key] = { store: store as Store, pantry: pantry === "1" };
  }
  return out;
}

export interface QuickIngredientsResult {
  ingredients: QuickIngredient[];
  /** Lignes sans quantité lisible (« sel », « un peu de persil ») : mises à 1 pièce, à vérifier. */
  unsure: string[];
}

/** Lit une liste d'ingrédients, une ligne chacun. */
export function parseIngredientList(text: string, known: KnownIngredients = {}): QuickIngredientsResult {
  const ingredients: QuickIngredient[] = [];
  const unsure: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const p = parseIngredientLine(line);
    if (!p) continue;
    const { store, pantry } = guessStore(p.name, known);
    const name = p.name.slice(0, 80);
    // Sans quantité : un fond de placard (sel, poivre) ne demande rien ; le reste est à vérifier.
    if (p.noQuantity && !pantry && !PANTRY_RE.test(normalizeText(name))) unsure.push(name);
    ingredients.push({ name, quantity: p.quantity, unit: p.unit, store, pantry: pantry || (p.noQuantity && PANTRY_RE.test(normalizeText(name))) });
  }
  return { ingredients, unsure };
}

const PROTEIN_RULES: readonly [RegExp, Protein][] = [
  [/\bjambon\b/, "jambon"],
  [/\b(?:boeuf|steak|rumsteck|bavette|hache 5)\b/, "boeuf"],
  [/\b(?:porc|filet mignon|echine|saucisses?)\b/, "porc"],
  [/\b(?:poulet|volaille)\b/, "poulet"],
  [/\bdinde\b/, "dinde"],
  [/\bcrevettes?\b/, "crevettes"],
  [/\bmoules?\b/, "moules"],
  [/\bbulots?\b/, "bulots"],
  [/\b(?:colin|cabillaud|merlu|lieu)\b/, "poisson"],
  [/\bskyr\b/, "skyr"],
  [/\bwhey\b/, "whey"],
  [/\boeufs?\b/, "oeuf"],
];

/**
 * Protéine principale : celle de l'ingrédient le plus lourd qui en porte une. Deux viandes différentes → « mixte ».
 * `null` si rien n'est reconnu (le choix de la fiche est alors laissé tel quel).
 */
export function guessProtein(ingredients: readonly { name: string; quantity: number; unit: string }[]): Protein | null {
  const hits: { protein: Protein; weight: number }[] = [];
  for (const i of ingredients) {
    const n = normalizeText(i.name);
    if (/\bbouillon\b/.test(n)) continue;
    const p = PROTEIN_RULES.find(([re]) => re.test(n))?.[1];
    if (p) hits.push({ protein: p, weight: i.unit === "piece" ? i.quantity * 60 : i.quantity });
  }
  if (hits.length === 0) return null;
  const meats = new Set(hits.map((h) => h.protein).filter((p) => !["oeuf", "skyr", "whey", "jambon"].includes(p)));
  if (meats.size > 1) return "mixte";
  return hits.sort((a, b) => b.weight - a.weight)[0]!.protein;
}

export interface QuickCooking {
  appliance: Appliance;
  oven_temp_c: number | null;
  prep_active_min: number;
  temps_cuisson_autonome_min: number;
}

const APPLIANCE_RULES: readonly [RegExp, Appliance][] = [
  [/\b(?:doufeu|cocotte|mijoteuse)\b/, "cocotte_doufeu"],
  [/\b(?:air ?fry(?:er)?|friteuse a air)\b/, "air_fry"],
  [/\b(?:four|enfourner|gratiner)\b/, "four_180"],
  [/\b(?:monsieur cuisine|thermomix|varoma|sens inverse)\b/, "monsieur_cuisine"],
  [/\bwok\b/, "wok_inox"],
  [/\b(?:poele|saisir|revenir|dorer)\b/, "poele_fonte"],
  [/\bpapillotes?\b/, "papillote"],
  [/\b(?:blender|mixer|mixeur)\b/, "blender"],
  [/\b(?:kitchenaid|robot patissier|petrir)\b/, "kitchenaid"],
];
/** Appareils qui cuisent sans surveillance : la plus longue durée citée est le temps « cuit tout seul ». */
const AUTONOMOUS: readonly Appliance[] = ["cocotte_doufeu", "four_basse_temp", "four_180", "air_fry", "monsieur_cuisine", "papillote"];

/**
 * Appareil, four et temps lus dans les étapes. L'appareil retenu est celui de l'étape la plus longue
 * (à défaut, le premier cité). Temps actif : 5 min par étape sans durée + les autres durées, entre 5 et 60 min.
 * `null` si les étapes sont vides.
 */
export function guessCooking(stepsMd: string): QuickCooking | null {
  const steps = parseSteps(stepsMd);
  if (steps.length === 0) return null;
  const applianceOf = (text: string): Appliance | null => APPLIANCE_RULES.find(([re]) => re.test(normalizeText(text)))?.[1] ?? null;
  let longest = -1;
  let longestMin = 0;
  steps.forEach((s, i) => {
    const m = Math.max(0, ...s.timers);
    if (m > longestMin) { longest = i; longestMin = m; }
  });
  let appliance: Appliance =
    (longest >= 0 ? applianceOf(steps[longest]!.text) : null) ?? steps.map((s) => applianceOf(s.text)).find(Boolean) ?? "aucun";
  const temps = [...normalizeText(stepsMd).matchAll(/(\d{2,3})\s*°\s*c?/g)].map((m) => Number(m[1])).filter((t) => t >= 50 && t <= 250);
  let oven_temp_c: number | null = null;
  if (OVEN_APPLIANCES.includes(appliance)) {
    oven_temp_c = temps[0] ?? null;
    if (appliance === "four_180" && oven_temp_c !== null && oven_temp_c <= 120) appliance = "four_basse_temp";
  }
  const autonomous = AUTONOMOUS.includes(appliance) ? longestMin : 0;
  let active = 0;
  steps.forEach((s, i) => {
    const own = s.timers.reduce((a, b) => a + b, 0);
    if (i === longest && autonomous > 0) active += own - longestMin;
    else active += own > 0 ? own : 5;
  });
  return {
    appliance,
    oven_temp_c,
    prep_active_min: Math.min(60, Math.max(5, active)),
    temps_cuisson_autonome_min: Math.min(720, autonomous),
  };
}

export interface QuickRecipeGuess {
  ingredients: QuickIngredient[];
  unsure: string[];
  protein_main: Protein | null;
  cooking: QuickCooking | null;
}

/** Tout ce que la saisie rapide déduit d'une liste d'ingrédients et d'étapes en texte libre. */
export function quickRecipe(ingredientsText: string, stepsMd: string, known: KnownIngredients = {}): QuickRecipeGuess {
  const { ingredients, unsure } = parseIngredientList(ingredientsText, known);
  return { ingredients, unsure, protein_main: guessProtein(ingredients), cooking: guessCooking(stepsMd) };
}
