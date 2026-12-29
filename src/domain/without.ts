import { DAIRY_DESSERT_PREFIX, STARCH_INFO } from "./constants";
import { EGG_RE, TOLERATED_EGG_CONTEXT_RE } from "./recipe.schema";
import { listed, normalizeText } from "./text";
import type { IsoDate } from "./time";
import { MEAL_SLOTS, type MealSlot } from "./types";

/**
 * « Semaine sans crevettes », « sans » quelque chose pour des invités (Athlète, 29 décembre 2026). Un aliment à éviter
 * est cherché dans ce que le plat contient vraiment : ses ingrédients, ceux de ses bases du batch, son féculent, puis
 * son titre. Un mot de famille (« fruits de mer », « gluten ») couvre tous ses aliments ; un mot inconnu est cherché
 * tel quel, au singulier comme au pluriel. Dans le doute, le plat est écarté.
 */
interface FoodGroup {
  id: string;
  /** Après « sans » : « crevettes », « fruits à coque ». */
  label: string;
  /** Mots saisis qui désignent cette famille (texte normalisé). */
  asked: RegExp;
  /** Aliments de la famille (texte normalisé). */
  has: string;
  /** Style de cuisine : mots cherchés en plus dans le seul titre du plat (« wok » y dit le style, pas dans « légumes pour le wok »). */
  title?: string;
  /** Proposée d'un geste. */
  suggested?: true;
}

const SHELLFISH = "crevettes?|gambas|langoustines?|crabes?|homards?|surimis?|moules?|huitres?|(?:noix de )?saint jacques|calamars?|encornets?|poulpes?|seiches?|palourdes?|coques|fruits de mer";
const PORK = "porc|jambons?(?! de (?:dinde|poulet|volaille))|lardons?|bacon|chorizo|saucissons?|saucisses?|andouillettes?|echine|filets? mignons?|chipolatas?";
const BEEF = "boeuf|steaks?(?! (?:de soja|vegeta))|rumsteck|bavettes?|paleron|entrecotes?|bolognaise";
const POULTRY = "poulets?|dindes?|volailles?|canards?|pintades?";

const GROUPS: readonly FoodGroup[] = [
  { id: "crevettes", label: "crevettes", asked: /^(crevettes?|gambas)$/, has: "crevettes?|gambas", suggested: true },
  { id: "fruits_de_mer", label: "fruits de mer", asked: /^(fruits? de mer|crustaces?|coquillages?|mollusques?)$/, has: SHELLFISH, suggested: true },
  { id: "poisson", label: "poisson", asked: /^poissons?$/, has: "poissons?|colins?|cabillauds?|saumons?|thons?|truites?|lieu|merlus?|sardines?|maquereaux?|dorades?|daurades?|anchois|surimis?|nuoc mam|morue", suggested: true },
  { id: "porc", label: "porc", asked: /^(porcs?|cochon)$/, has: PORK, suggested: true },
  { id: "boeuf", label: "bœuf", asked: /^boeufs?$/, has: BEEF, suggested: true },
  { id: "viande_rouge", label: "viande rouge", asked: /^viandes? rouges?$/, has: `${BEEF}|${PORK}|agneau|veau` },
  { id: "volaille", label: "volaille", asked: /^volailles?$/, has: POULTRY },
  { id: "viande", label: "viande", asked: /^viandes?$/, has: `${BEEF}|${PORK}|${POULTRY}|agneau|veau|viandes?|boulettes?` },
  // Le conjoint tolère les œufs durs et les gâteaux ; un invité, on ne sait pas : tout œuf compte.
  { id: "oeufs", label: "œufs", asked: /^oeufs?$/, has: `oeufs?|gnocchis?|quenelles?|${EGG_RE.source}|${TOLERATED_EGG_CONTEXT_RE.source}`, suggested: true },
  {
    id: "gluten", label: "gluten", asked: /^(gluten|ble)$/, suggested: true,
    has: "ble|farines?(?! de (?:riz|mais|sarrasin|pois chiches?))|pains?|pates?|semoules?|boulgour|couscous|gnocchis?|quenelles?|wraps?|tortillas?|tartines?|crepes?|pancakes?|muesli|avoine|flocons|orge|seigle|epeautre|seitan|chapelure|sauce soja|teriyaki|saucisses?|bieres?|gateaux?|biscuits?",
  },
  {
    id: "lait", label: "lait", asked: /^(laits?|lactose|laitages?|produits? laitiers?)$/, suggested: true,
    has: "laits?(?! (?:de |d')(?:coco|amandes?|soja|riz|avoine))|lactose|laitages?|skyr|yaourts?|fromages?|cremes?(?! de (?:coco|marrons?|soja))|beurre(?! de (?:cacahuetes?|sesame|amandes?))|emmental|feta|mozzarella|parmesan|comte|gruyere|ricotta|cottage|whey|tzatziki|pesto|gnocchis?|quenelles?",
  },
  { id: "fromage", label: "fromage", asked: /^fromages?$/, has: "fromages?(?! blanc)|emmental|feta|mozzarella|parmesan|comte|gruyere|ricotta|cottage|pesto" },
  {
    id: "fruits_a_coque", label: "fruits à coque", asked: /^(fruits? a coques?|noix|noisettes?|amandes?|pistaches?)$/, suggested: true,
    has: "noix(?! (?:de (?:coco|muscade|saint|jambon|veau|porc|boeuf)|d'epaule))|noisettes?|amandes?|pistaches?|cajou|pecans?|macadamia|praline?|pesto|muesli|granola",
  },
  // Distincts des fruits à coque : « fruits secs » veut dire l'un ou l'autre, et l'appli écarte alors les deux.
  { id: "fruits_seches", label: "fruits séchés", asked: /^fruits? seches?$/, has: "dattes?|pruneaux?|(?:raisins?|abricots?|figues?|fruits?) (?:secs?|seche?s?)|cranberr(?:y|ies)|canneberges?|muesli|granola", suggested: true },
  { id: "cacahuetes", label: "cacahuètes", asked: /^(cacahuetes?|cacahouetes?|arachides?)$/, has: "cacahuetes?|cacahouetes?|arachides?", suggested: true },
  { id: "sesame", label: "sésame", asked: /^sesames?$/, has: "sesame|tahin|zaatar|houmous" },
  { id: "soja", label: "soja", asked: /^sojas?$/, has: "soja|miso|tofu|edamame|teriyaki|tamari" },
  { id: "celeri", label: "céleri", asked: /^celeris?$/, has: "celeris?|bouillons?" },
  { id: "alcool", label: "alcool", asked: /^(alcools?|vins?)$/, has: "(?<!vinaigre de )vins?|bieres?|(?<!vinaigre de )cidre|rhum|cognac|porto" },
  {
    id: "asiatique", label: "plats asiatiques", asked: /^(?:(?:types?|cuisines?|plats?|style) )?(?:asiatiques?|asie)$/, suggested: true,
    has: "miso|citronnelle|cinq epices|teriyaki|nuoc mam|gochujang|hoisin|sauce (?:aigre douce|huitres?)",
    title: "asiatiques?|wok|soja|gingembre|teriyaki|aigre doux|chinois(?:es?)?|chine|japon|japonais(?:es?)?|coree|coreen(?:ne)?s?|thaie?s?|thailande|vietnam|vietnamien(?:ne)?s?|laos|indonesie|bulgogi|bibimbap|bo bun|larb|gado gado|kung pao|satay|yakitori|donburi|nems?|ramen|sushis?",
  },
  { id: "legumes_secs", label: "légumes secs", asked: /^(legumes? secs?|legumineuses?)$/, has: "lentilles?|haricots? (?:rouges?|blancs?|noirs?|secs)|pois (?:chiches?|casses?)|feves?" },
  { id: "pommes_de_terre", label: "pommes de terre", asked: /^(pommes? de terre|patates?)$/, has: "pommes? de terre|gnocchis?" },
  { id: "pommes", label: "pommes", asked: /^pommes?$/, has: "pommes?(?! de terre)" },
];

export const SUGGESTED_FOODS: readonly string[] = GROUPS.filter((g) => g.suggested).map((g) => g.label);

/** Texte comparé : sans accents, tirets et « _ » lus comme des espaces (« Saint-Jacques »). */
const flat = (s: string) => normalizeText(s).replace(/[_\-/]+/g, " ").replace(/\s+/g, " ").trim();
const words = (source: string) => new RegExp(`(?<![a-z])(?:${source})(?![a-z])`);

const DRIED = /^fruits? secs?$/;
const groupOf = (food: string) => { const f = flat(food); return GROUPS.find((g) => g.asked.test(f)); };

const matchers = new Map<string, RegExp>();
function matcherOf(food: string): RegExp {
  const key = flat(food);
  let re = matchers.get(key);
  if (!re) {
    const group = groupOf(food);
    // Mot inconnu : cherché tel quel, chaque mot au singulier ou au pluriel.
    const plain = key.split(" ").map((w) => `${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?<=..)[sx]$/, "")}[sx]?`).join(" ");
    matchers.set(key, (re = words(group?.has ?? plain)));
  }
  return re;
}

export const FOODS_MAX = 20;
export const FOOD_LENGTH_MAX = 40;

/** Ce qui est saisi : « Sans crevettes, ni la coriandre » → « crevettes », « coriandre » ; une famille prend son nom. */
export function parseFoods(texts: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const part of texts.flatMap((t) => t.split(/[,;\n+]|\s(?:et|ni|ou)\s/i))) {
    const food = part.replace(/[.!«»"]/g, " ").trim()
      .replace(/^(?:(?:semaine|sans|pas|ni|de la|de l['’]|du|des|de|les?|la|l['’]|d['’])\s*(?<=[\s'’]|^)(?=\S))+/i, "")
      .replace(/\s+/g, " ").trim().toLowerCase().slice(0, FOOD_LENGTH_MAX).trim();
    if (flat(food).replace(/[^a-z]/g, "").length < 2) continue;
    for (const label of DRIED.test(flat(food)) ? ["fruits séchés", "fruits à coque"] : [groupOf(food)?.label ?? food]) if (!out.has(flat(label))) out.set(flat(label), label);
  }
  return [...out.values()].slice(0, FOODS_MAX);
}

/** « sans crevettes ni œufs ». */
export const withoutText = (foods: readonly string[]): string =>
  foods.length === 0 ? "" : `sans ${foods.length > 1 ? listed(foods).replace(/ et (?!.* et )/, " ni ") : foods[0]}`;

/** Cet aliment fait-il partie de ce qui est évité ? */
export const isAvoided = (name: string, foods: readonly string[]): boolean => foods.some((f) => matcherOf(f).test(flat(name)));

export interface FoodRecipe {
  title: string;
  slug: string;
  kind?: string;
  protein_main?: string;
  starch_included?: boolean;
  lego?: { starch_options: readonly (keyof typeof STARCH_INFO)[] };
  extra_tasks?: readonly { label: string }[];
  cooked_veg_swap?: string | null;
  ingredients?: readonly { name?: string; base?: string | null; scope?: string }[];
}

/**
 * Le premier aliment évité que contient ce plat, `null` s'il n'y en a aucun. `guests` : pour des invités seulement ; le
 * laitage que l'Athlète prend en dessert n'est pas dans leur assiette.
 */
export function avoidedIn(r: FoodRecipe, foods: readonly string[], bases: ReadonlyMap<string, FoodRecipe>, guests = false): string | null {
  if (foods.length === 0) return null;
  const lines = (r.ingredients ?? []).filter((i) => !(guests && i.scope === "athlete" && i.name?.startsWith(DAIRY_DESSERT_PREFIX)));
  const texts = [
    ...lines.map((i) => i.name ?? ""),
    ...lines.flatMap((i) => { const b = i.base ? bases.get(i.base) : undefined; return b ? [b.title, ...(b.ingredients ?? []).map((x) => x.name ?? "")] : []; }),
    r.title,
    ...(r.extra_tasks ?? []).map((t) => t.label),
    r.cooked_veg_swap ?? "",
    r.protein_main ?? "",
    // Le féculent servi est le premier de la fiche.
    !r.starch_included && r.lego?.starch_options[0] ? STARCH_INFO[r.lego.starch_options[0]].label : "",
  ];
  return foods.find((f) => {
    const style = groupOf(f)?.title;
    return texts.some((t) => isAvoided(t, [f])) || (style !== undefined && words(style).test(flat(r.title)));
  }) ?? null;
}

/** Souhaits d'une semaine de menu. */
export interface WeekWish {
  without: string[];
  /** « Semaine pas chère ». */
  cheap: boolean;
}
export const NO_WISH: WeekWish = { without: [], cheap: false };

/** Ce qui est évité à un repas : par toute la maison, ou seulement par les invités. */
export interface Avoided { all: readonly string[]; guests: readonly string[] }

/** « Sans » des invités présents à ce repas (séjours et repas invités). */
export function guestsAvoid(
  stays: readonly { from: IsoDate; to: IsoDate; slots: readonly MealSlot[]; without?: readonly string[] }[],
  meals: readonly { date: IsoDate; slot: MealSlot; without?: readonly string[] }[],
  date: IsoDate,
  slot: MealSlot,
): string[] {
  return [...new Set([
    ...stays.filter((s) => s.from <= date && date <= s.to && s.slots.includes(slot)).flatMap((s) => s.without ?? []),
    ...meals.filter((m) => m.date === date && m.slot === slot).flatMap((m) => m.without ?? []),
  ])];
}

/** Plats écartés à chaque repas d'un jour (`MenuDay.avoid`), `undefined` si rien n'est évité. */
export function avoidedDishes<T extends FoodRecipe & { id: number }>(recipes: readonly T[], bySlot: (slot: MealSlot) => Avoided): Partial<Record<MealSlot, ReadonlySet<number>>> | undefined {
  const bases = new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const done = new Map<string, ReadonlySet<number>>();
  const out: Partial<Record<MealSlot, ReadonlySet<number>>> = {};
  for (const slot of MEAL_SLOTS) {
    const { all, guests } = bySlot(slot);
    if (all.length + guests.length === 0) continue;
    const key = JSON.stringify([all, guests]);
    if (!done.has(key)) done.set(key, new Set(recipes.filter((r) => avoidedIn(r, all, bases) ?? avoidedIn(r, guests, bases, true)).map((r) => r.id)));
    out[slot] = done.get(key)!;
  }
  return Object.keys(out).length ? out : undefined;
}
