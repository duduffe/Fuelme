import { canonicalLine, canonicalName } from "./ingredientCanon";
import { basesBySlug, cutOfName, STOCK_MIN_SHARE, type CutId } from "./purchases";
import type { Recipe } from "./recipe.schema";
import { roundUp, type ShoppingGroup, type Starch } from "./shopping";
import { normalizeText } from "./text";
import type { IsoDate } from "./time";
import { vegetableOfName } from "./vegetables";

/**
 * « Mon frigo » : l'Athlète tape ce qu'elle a, l'appli montre les recettes possibles et ce qui manque.
 * Fonctions pures : lecture de la liste, correspondance avec les ingrédients des fiches, classement des
 * recettes, et retrait de la liste de courses. La viande pesée reste dans les achats (`purchases.ts`).
 */

export type FridgeUnit = "g" | "ml" | "piece";

export interface ParsedFood {
  name: string;
  quantity: number | null;
  unit: FridgeUnit | null;
  /** Contenant dont le poids n'est pas connu (« 2 boîtes »). */
  note: string | null;
}

export interface FridgeItem extends ParsedFood {
  id: number;
  addedOn: IsoDate;
}

/** Longueur maximale d'un nom d'aliment. */
export const FOOD_NAME_MAX = 60;

const NUMBER_WORDS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, demi: 0.5, "½": 0.5,
};
const NUM = `\\d+(?:[.,]\\d+)?|½|(?:${Object.keys(NUMBER_WORDS).filter((w) => w !== "½").join("|")})(?=\\s)`;
const UNIT = "kilos?|kg|grammes?|gr|g|litres?|l|cl|ml|pièces?|pieces?|pcs?";
const CONTAINER = "boîtes?|boites?|bocal|bocaux|pots?|sachets?|paquets?|briques?|barquettes?|bottes?|tranches?|poignées?|poignees?|restes?|verres?|bouteilles?|gourdes?";
const LEAD_RE = new RegExp(`^(${NUM})\\s*(?:(${UNIT}|${CONTAINER})(?![\\p{L}]))?\\s*(.*)$`, "iu");
const TAIL_RE = new RegExp(`^(.*\\p{L}.*?)[\\s:x×(]+(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})?\\s*\\)?$`, "iu");
const ARTICLE_RE = /^(?:de la |de l['’]|du |des |de |d['’]|la |le |les |l['’]|un peu (?:de |d['’])|quelques )/i;

const toNumber = (s: string) => NUMBER_WORDS[s.toLowerCase()] ?? Number(s.replace(",", "."));

function measure(q: number, rawUnit: string | undefined): { quantity: number; unit: FridgeUnit } {
  const u = normalizeText(rawUnit ?? "");
  if (/^(kg|kilos?)$/.test(u)) return { quantity: Math.round(q * 1000), unit: "g" };
  if (/^(g|gr|grammes?)$/.test(u)) return { quantity: Math.round(q), unit: "g" };
  if (/^(l|litres?)$/.test(u)) return { quantity: Math.round(q * 1000), unit: "ml" };
  if (u === "cl") return { quantity: Math.round(q * 10), unit: "ml" };
  if (u === "ml") return { quantity: Math.round(q), unit: "ml" };
  return { quantity: q, unit: "piece" };
}

function stripArticle(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 2; i++) out = out.replace(ARTICLE_RE, "").trim();
  return out;
}

function parseOne(raw: string): ParsedFood | null {
  let s = stripArticle(raw.replace(/^[\s\-•*·]+/, "").replace(/[\s.!]+$/, ""));
  let quantity: number | null = null;
  let unit: FridgeUnit | null = null;
  let note: string | null = null;
  const lead = LEAD_RE.exec(s);
  // « 5 % » n'est pas une quantité.
  if (lead && lead[3] && !/^%/.test(lead[3])) {
    const rest = stripArticle(lead[3]);
    if (lead[2] && new RegExp(`^(?:${CONTAINER})$`, "iu").test(lead[2])) {
      // « Un reste de ratatouille » : le mot « reste » compte (produit cuit), il reste dans le nom.
      if (/^restes?$/i.test(lead[2])) s = `reste de ${rest}`;
      else { note = `${lead[1]} ${lead[2]}`; s = rest; }
    } else {
      ({ quantity, unit } = measure(toNumber(lead[1]!), lead[2]));
      s = rest;
    }
  } else {
    const tail = TAIL_RE.exec(s);
    if (tail) {
      ({ quantity, unit } = measure(toNumber(tail[2]!), tail[3]));
      s = tail[1]!.trim();
    }
  }
  const name = s.replace(/\s+/g, " ").slice(0, FOOD_NAME_MAX).trim();
  if (!/\p{L}{2}/u.test(name)) return null;
  if (quantity !== null && !(quantity > 0 && quantity <= 100_000)) { quantity = null; unit = null; }
  return { name, quantity, unit, note };
}

/** Liste libre (tapée, collée ou dictée) → aliments. Séparateurs : virgule, point-virgule, retour à la ligne, « et ». */
export function parseFridgeText(text: string): ParsedFood[] {
  return text
    .split(/[\n;]|(?<!\d),|,(?!\d)|\s+et\s+/i)
    .map(parseOne)
    .filter((x): x is ParsedFood => x !== null);
}

// ---------------------------------------------------------------------------------------------
// Correspondance « ce que j'ai » ↔ ingrédient d'une fiche
// ---------------------------------------------------------------------------------------------

type Species = "poulet" | "dinde" | "porc" | "boeuf";
/** « Du poulet », « du bœuf » : tous les morceaux de l'espèce conviennent. */
const SPECIES_CUTS: Record<Species, readonly CutId[]> = {
  poulet: ["poulet", "cuisses_poulet"],
  dinde: ["dinde", "roti_dinde"],
  porc: ["saute_porc", "filet_mignon", "roti_porc"],
  boeuf: ["boeuf_hache", "boeuf_griller", "boeuf_braiser", "roti_boeuf"],
};
const SPECIES_RE = /\b(poulet|dinde|porc|boeuf)\b/;
const COOKED_RE = /\b(restes?|cuite?s?)\b/;

const STARCH_RE: readonly (readonly [Starch, RegExp])[] = [
  ["patate_douce", /\bpatates? douces?\b/],
  ["pomme_de_terre", /\bpommes? de terre\b|^patates?\b|^grenailles?\b/],
  ["riz_basmati", /^(reste de )?riz\b/],
  ["pates_semi_completes", /^(reste de )?(pates|spaghettis?|penn?e|coquillettes?|tagliatelles?|fusillis?|macaronis?)\b(?! a )/],
  ["quinoa", /\bquinoa\b/],
  // La semoule fine du petit-déjeuner n'est pas celle du couscous.
  ["semoule", /\bsemoule\b(?! fine)/],
  ["lentilles", /\blentilles?\b/],
];
/** Féculents secs : supposés au placard, jamais signalés manquants. */
const DRY_STARCHES: readonly Starch[] = ["riz_basmati", "pates_semi_completes", "quinoa", "semoule", "lentilles"];

/** Formes courantes ramenées au nom des fiches. */
const ALIASES: readonly (readonly [RegExp, string])[] = [
  [/^creme( fraiche| liquide| legere| epaisse| entiere)*( \d+ ?%)?$/, "crème légère"],
  [/^(gruyere|comte|fromage)( rape)$|^emmental$|^gruyere$/, "emmental râpé"],
  [/^tomates?( pelees?)?( concassees?)?( en)? (boite|conserve)s?$|^tomates? (pelees?|concassees?)$/, "tomates concassées"],
  [/^(sauce tomate|passata|puree de tomates?)$/, "coulis de tomate"],
  [/^poissons?( blancs?)?$/, "colin"],
  [/^noix$/, "cerneaux de noix"],
];

const STOP = new Set(["de", "du", "des", "d", "la", "le", "les", "l", "au", "aux", "a", "en", "sans", "avec", "reste", "filet", "dos", "pave", "cube", "tranche", "morceau", "cerneau", "gousse"]);
/** Mots qui changent le produit : « citron » n'est pas « citron vert », « lait » n'est pas « lait de coco ». */
const DISTINCT = new Set(["coco", "cacahuete", "vert", "blanc"]);
const singular = (w: string) => (w.length > 3 ? w.replace(/[sx]$/, "") : w);
const words = (s: string) => normalizeText(s).replace(/\d+([.,]\d+)?\s*%?/g, " ").split(/[^a-z]+/).filter(Boolean).map(singular).filter((w) => !STOP.has(w));

/** Nature d'un aliment : ce qui sert à le comparer. */
interface Food {
  cuts: readonly CutId[];
  /** Viande déjà cuite (« reste de poulet ») : utilisable à la place d'une base du batch, pas d'une viande crue. */
  cooked: Species | null;
  veg: string | null;
  starch: Starch | null;
  key: string;
  words: string[];
}

/** Résultats gardés : les mêmes noms d'ingrédients reviennent dans tout le catalogue. */
const FOODS = new Map<string, Food>();
function identify(name: string): Food {
  const known = FOODS.get(name);
  if (known) return known;
  if (FOODS.size > 5000) FOODS.clear();
  const food = computeFood(name);
  FOODS.set(name, food);
  return food;
}

function computeFood(rawName: string): Food {
  const n = normalizeText(rawName);
  const name = ALIASES.find(([re]) => re.test(n))?.[1] ?? rawName;
  const base = { cuts: [], cooked: null, veg: null, starch: null, key: normalizeText(canonicalName(name)), words: words(name) };
  const species = SPECIES_RE.exec(n)?.[1] as Species | undefined;
  const cut = cutOfName(name);
  if (cut) return COOKED_RE.test(n) && species ? { ...base, cooked: species } : { ...base, cuts: [cut.id] };
  if (species) {
    if (COOKED_RE.test(n) || n === "poulet roti") return { ...base, cooked: species };
    // Seulement l'espèce : un « bouillon de volaille » ou un « blanc de dinde en tranches » ne sont pas de la viande à cuire.
    if (base.words.length === 1) return { ...base, cuts: SPECIES_CUTS[species] };
  }
  if (/^viande hachee$/.test(n)) return { ...base, cuts: ["boeuf_hache"] };
  const starch = STARCH_RE.find(([, re]) => re.test(n))?.[0] ?? null;
  if (starch) return { ...base, starch };
  return { ...base, veg: vegetableOfName(name)?.id ?? null };
}

function sameFood(have: Food, need: Food): boolean {
  if (have.cooked || need.cooked) return false;
  if (have.cuts.length || need.cuts.length) return have.cuts.some((c) => need.cuts.includes(c));
  if (have.starch || need.starch) return have.starch === need.starch;
  if (have.veg || need.veg) return have.veg === need.veg;
  if (have.key === need.key) return true;
  const [a, b] = [have.words, need.words];
  // « Fromage » seul est trop vague : fromage blanc, frais ou râpé ne se remplacent pas.
  if (!a.length || !b.length || a[0] !== b[0] || (a[0] === "fromage" && a.length !== b.length)) return false;
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  return small.every((w) => large.includes(w)) && !large.some((w) => DISTINCT.has(w) && !small.includes(w));
}

/** Morceaux de viande possibles pour un aliment du frigo (vide : pas une viande crue suivie par les achats). */
export const meatCutsOf = (name: string): readonly CutId[] => identify(name).cuts;

/** Un aliment (ou un morceau de viande connu) et une ligne de recette sont-ils le même produit ? */
export const sameProduct = (have: string, need: string, cut?: CutId): boolean =>
  cut ? identify(need).cuts.includes(cut) : sameFood(identify(have), identify(need));

/** Poids moyen d'une pièce (g), pour comparer « 3 courgettes » aux grammes des fiches. Estimations. */
const PIECE_G: Record<string, number> = {
  courgette: 200, carotte: 100, tomate: 120, poivron: 150, aubergine: 250, brocoli: 400, chou_fleur: 800, concombre: 400,
  fenouil: 250, betterave: 150, courge: 1000, champignon: 20, panais: 150, pomme_de_terre: 120, patate_douce: 250,
};
const pieceG = (f: Food): number | null => (/^tomates? cerises?/.test(f.key) ? 12 : (PIECE_G[f.veg ?? f.starch ?? ""] ?? (f.words[0] === "oignon" ? 100 : f.words[0] === "skyr" ? 125 : null)));

/** Quantité convertie dans l'unité voulue, `null` si inconnue ou non comparable. */
function convert(quantity: number | null, unit: FridgeUnit | null, to: FridgeUnit, f: Food): number | null {
  if (quantity === null || unit === null) return null;
  if (unit === to) return quantity;
  const g = pieceG(f);
  if (g && unit === "piece" && to === "g") return quantity * g;
  if (g && unit === "g" && to === "piece") return quantity / g;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Recettes possibles
// ---------------------------------------------------------------------------------------------

/** Ce qui est disponible : aliments du frigo et viande achetée pas encore prévue au menu (`cut`). */
export interface Available {
  label: string;
  quantity: number | null;
  unit: FridgeUnit | null;
  cut?: CutId;
  /** Base du batch déjà cuite (identifiant de sa fiche) : sert les plats qui l'utilisent, rien d'autre. */
  base?: string;
}

type FridgeRecipe = Pick<Recipe, "slug" | "title" | "kind" | "base_type" | "slots" | "ingredients" | "is_sos" | "starch_included" | "lego" | "prep_active_min" | "temps_cuisson_autonome_min"> & { id: number; retired?: string | null };

export interface FridgeMatch<T> {
  recipe: T;
  minutes: number;
  /** Aliments du frigo utilisés. */
  uses: string[];
  /** Ingrédients principaux à acheter (ou à compléter). */
  missing: string[];
  /** Petits ingrédients à vérifier (aromates, condiments, laitage du dessert). */
  minor: string[];
}

/** Aromates et condiments : leur absence n'empêche pas de cuisiner le plat. */
const MINOR_RE = /^(ail|echalotes?|oignons?|persil|basilic|ciboulette|thym|menthe|coriandre|estragon|aneth|gingembre|citrons?|citronnelle|miel|moutarde|miso|bouillon|vin|vinaigre|sauce soja|huile|beurre$|paprika|ras el hanout|melange cinq|zaatar|graines|olives?|capres|cornichons?|concentre|eau de|fecule|levure|sucre)\b/;
/** En dessous de ce poids pour toute la recette, un ingrédient est secondaire (g ou ml). */
const MINOR_MAX_G = 40;
const DESSERT_RE = /\(dessert de l'athlete\)/;
/** Ligne ajoutée au moment de servir (dessert de l'Athlète) : jamais cuite avec le plat. */
export const servedFresh = (name: string) => DESSERT_RE.test(normalizeText(name));
const DESSERT_OK_RE = /^(skyr|yaourts?|fromage blanc|petits? suisses?|emmental|gruyere|comte)\b/;

/**
 * Recettes que le frigo permet de cuisiner : au moins un ingrédient principal présent, classées par nombre
 * d'ingrédients principaux manquants, puis par part du plat déjà couverte. Le fond de placard et les
 * féculents secs sont supposés à la maison. Un plat d'assemblage demande sa viande déjà cuite.
 */
export function fridgeMatches<T extends FridgeRecipe>(available: readonly Available[], recipes: readonly T[]): FridgeMatch<T>[] {
  const stock = available.map((a) => ({ ...a, food: a.base ? identify("") : a.cut ? { ...identify(a.label), cuts: [a.cut], cooked: null, veg: null, starch: null } : identify(a.label) }));
  const bases = basesBySlug(recipes);
  const out: (FridgeMatch<T> & { share: number })[] = [];
  for (const recipe of recipes) {
    if (recipe.kind === "base" || recipe.is_sos || recipe.retired) continue;
    const uses = new Set<string>();
    const missing: string[] = [];
    const minor: string[] = [];
    let covered = 0, total = 0, mainUses = 0, impossible = false;

    // Part famille et supplément Athlète du même produit : une seule ligne.
    const lines = new Map<string, { name: string; quantity: number; unit: FridgeUnit; base?: string | null }>();
    for (const i of recipe.ingredients) {
      if (i.pantry) continue;
      const l = i.base ? i : { ...i, ...canonicalLine(i.name, i.quantity, i.unit, true) };
      const key = `${normalizeText(l.name)}|${l.unit}`;
      const prev = lines.get(key);
      if (prev) prev.quantity += l.quantity;
      else lines.set(key, { name: l.name, quantity: l.quantity, unit: l.unit, base: i.base });
    }
    for (const l of lines.values()) {
      const n = normalizeText(l.name);
      if (DESSERT_RE.test(n)) {
        const dairy = stock.find((s) => !s.base && DESSERT_OK_RE.test(normalizeText(s.label)));
        if (dairy) uses.add(dairy.label);
        else minor.push("skyr ou yaourt (dessert)");
        continue;
      }
      const need = identify(l.name);
      const base = l.base ? bases.get(l.base) : undefined;
      const proteinBase = base?.base_type === "proteine";
      const found = stock.filter((s) =>
        s.base ? s.base === l.base : proteinBase
          ? s.food.cooked !== null && s.food.cooked === SPECIES_RE.exec(normalizeText(`${l.name} ${base.title}`))?.[1]
          : l.base
            // Base de légumes ou sauce : seulement si elle est là toute prête (« ratatouille », « légumes rôtis »).
            ? s.food.words.length > 0 && s.food.words.every((w) => words(l.name).includes(w))
            : sameFood(s.food, need));
      const isMinor = !proteinBase && (MINOR_RE.test(n) || (l.unit !== "piece" && l.quantity <= MINOR_MAX_G) || base?.base_type === "sauce");
      if (!isMinor) total += 1;
      if (found.length === 0) {
        if (proteinBase) impossible = true;
        (isMinor ? minor : missing).push(l.base ? `${l.name} (à préparer)` : l.name);
        continue;
      }
      for (const s of found) uses.add(s.label);
      if (isMinor) continue;
      mainUses += 1;
      // Quantités connues et trop faibles (moins de la moitié de la recette) : à compléter.
      const have = found.map((s) => convert(s.quantity, s.unit, l.unit, need));
      const sum = have.every((q) => q !== null) ? have.reduce<number>((a, q) => a + q!, 0) : null;
      if (sum !== null && sum < l.quantity * STOCK_MIN_SHARE) missing.push(`${l.name} (à compléter)`);
      else covered += 1;
    }
    if (impossible || mainUses === 0) continue;

    // Féculent à côté : un sec suffit (placard) ; sinon pommes de terre ou patate douce à avoir.
    const starches = recipe.starch_included ? [] : recipe.lego.starch_options;
    const starch = stock.find((s) => s.food.starch && starches.includes(s.food.starch));
    if (starch) uses.add(starch.label);
    else if (starches.length > 0 && !starches.some((s) => DRY_STARCHES.includes(s))) minor.push("pommes de terre (féculent)");

    out.push({
      recipe, minutes: recipe.prep_active_min + recipe.temps_cuisson_autonome_min,
      uses: [...uses], missing, minor: [...new Set(minor)], share: total > 0 ? covered / total : 0,
    });
  }
  return out
    .sort((a, b) => a.missing.length - b.missing.length || b.share - a.share || b.uses.length - a.uses.length || a.minutes - b.minutes || a.recipe.slug.localeCompare(b.recipe.slug))
    .map(({ share: _share, ...m }) => m);
}

/** Aliments du frigo qu'aucune recette du catalogue n'utilise. */
export function unusedFoods<T extends FridgeRecipe>(items: readonly FridgeItem[], recipes: readonly T[]): Set<number> {
  return new Set(items.filter((i) => {
    const one = [{ label: i.name, quantity: null, unit: null }];
    // Un aromate ou un féculent seul ne donne pas de plat, mais il sert.
    const f = identify(i.name);
    if (f.starch || MINOR_RE.test(normalizeText(i.name)) || DESSERT_OK_RE.test(normalizeText(i.name))) return false;
    return fridgeMatches(one, recipes).length === 0 && !recipes.some((r) => r.ingredients.some((g) => sameFood(f, identify(g.name))));
  }).map((i) => i.id));
}

// ---------------------------------------------------------------------------------------------
// Liste de courses
// ---------------------------------------------------------------------------------------------

/** Les deux noms désignent-ils le même produit, pour une ligne de courses ou de recette ? */
function covers(have: { name: string; food: Food }, needName: string, need: Food): boolean {
  // Laitage du dessert : skyr, yaourt et fromage blanc se remplacent (un pot ≈ 125 g).
  if (DESSERT_RE.test(normalizeText(needName)) && DESSERT_OK_RE.test(normalizeText(have.name))) return true;
  return sameFood(have.food, need);
}

/** Ce qu'un repas demande au frigo. */
export interface FridgeNeed { name: string; quantity: number; unit: FridgeUnit }

export interface FridgeUse {
  itemId: number;
  /** Dans l'unité de l'aliment ; `null` : utilisé, mais sa quantité n'est pas connue. */
  quantity: number | null;
}

/**
 * Prend `quantity` sur les aliments du frigo, dans l'ordre (le plus ancien d'abord). `left` est mis à jour.
 * Renvoie ce qui manque encore et les aliments utilisés.
 */
function draw(name: string, quantity: number, unit: FridgeUnit, stock: { id: number; name: string; unit: FridgeUnit | null; left: number | null; food: Food }[]): { rest: number; uses: FridgeUse[] } {
  const need = identify(name);
  let rest = quantity;
  const uses: FridgeUse[] = [];
  const unknown: FridgeUse[] = [];
  for (const s of stock) {
    if (!covers(s, name, need)) continue;
    const have = convert(s.left, s.unit, unit, need);
    if (have === null) { unknown.push({ itemId: s.id, quantity: null }); continue; }
    const used = Math.min(have, rest);
    if (used <= 0) continue;
    const own = s.left! * (used / have);
    rest -= used;
    s.left = s.left! - own;
    uses.push({ itemId: s.id, quantity: own });
  }
  return { rest, uses: [...uses, ...(rest > 0 ? unknown : [])] };
}

/**
 * Retire de la liste ce qui est au frigo : quantité connue → déduite (article retiré s'il est couvert) ;
 * quantité inconnue → l'article reste, avec un rappel de vérifier. La viande crue notée à la main passe par
 * les achats (`subtractStock`) ; seule celle venue de la liste de courses (`fromCart`) est comptée ici.
 */
export function subtractFridge(groups: readonly ShoppingGroup[], items: readonly (FridgeItem & { fromCart?: boolean })[]): { groups: ShoppingGroup[]; covered: string[] } {
  const stock = items
    .map((i) => ({ id: i.id, name: i.name, unit: i.unit, left: i.quantity, food: identify(i.name), fromCart: i.fromCart }))
    .filter((s) => (s.fromCart || !s.food.cuts.length) && !s.food.cooked && !COOKED_RE.test(normalizeText(s.name)));
  const covered: string[] = [];
  const out = groups.map((g) => ({
    ...g,
    items: g.items.flatMap((item) => {
      const { rest: quantity, uses } = draw(item.name, item.quantity, item.unit, stock);
      const unknown = uses.some((u) => u.quantity === null);
      if (quantity <= 0.5 && quantity < item.quantity) { covered.push(item.name); return []; }
      const sources = [
        ...item.sources,
        ...(quantity < item.quantity ? ["En partie dans Mon frigo"] : []),
        ...(unknown ? ["Dans Mon frigo : vérifie la quantité"] : []),
      ];
      return [sources.length === item.sources.length ? item : { ...item, quantity: roundUp(quantity, item.unit), sources, fridge: unknown, ...(item.guests ? { guests: item.guests.filter((g) => g.quantity <= quantity) } : {}) }];
    }),
  })).filter((g) => g.items.length > 0);
  return { groups: out, covered };
}

/** Repas mangé : ce que ses ingrédients prennent sur les aliments du frigo. */
export function mealUses(needs: readonly FridgeNeed[], items: readonly FridgeItem[]): FridgeUse[] {
  const stock = items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, left: i.quantity, food: identify(i.name) }));
  const out = new Map<number, FridgeUse>();
  for (const n of needs)
    for (const u of draw(n.name, n.quantity, n.unit, stock).uses) {
      const prev = out.get(u.itemId);
      out.set(u.itemId, prev && prev.quantity !== null && u.quantity !== null ? { itemId: u.itemId, quantity: prev.quantity + u.quantity } : u);
    }
  return [...out.values()];
}

/** Article de la liste à ne pas ranger au frigo : fond de placard et lignes sans produit précis. */
const VAGUE_RE = /^fruits murs ou/;
export const goesToFridge = (item: Pick<ShoppingGroup["items"][number], "name" | "pantry">) => !item.pantry && !VAGUE_RE.test(normalizeText(item.name));

/** « Riz basmati (Lego athlète) » → « riz basmati » : nom d'un article une fois rangé. */
export function fridgeName(name: string): string {
  const n = name.replace(/\s*\([^)]*\)/g, "").replace(/ ou yaourt$/, "").trim();
  return (n.charAt(0).toLowerCase() + n.slice(1)).slice(0, FOOD_NAME_MAX);
}
