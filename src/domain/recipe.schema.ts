import { z } from "zod";
import { normalizeText } from "./text";

// Messages de validation génériques en français (formulaire, import JSON).
z.config(z.locales.fr());
import { DAY_COLORS, MEAL_SLOTS } from "./types";

export const SOS_KINDS = ["placard_5min", "batch_express_35min", "secours_bureau"] as const;
/** Ordre = ordre d'affichage de la liste de courses. */
export const STORES = ["ferme_collonges", "grand_frais", "picard", "gms", "en_ligne"] as const;
export const STORE_LABELS: Record<(typeof STORES)[number], string> = {
  ferme_collonges: "Ferme de Collonges / Boucherie André",
  grand_frais: "Grand Frais",
  picard: "Picard",
  gms: "Leclerc / Carrefour",
  /** Introuvable en grande surface (whey, blancs d'œufs liquides…). */
  en_ligne: "En ligne / magasin de sport",
};
export const UNITS = ["g", "ml", "piece"] as const;
export const STARCHES = [
  "riz_basmati",
  "pates_semi_completes",
  "pomme_de_terre",
  "patate_douce",
  "quinoa",
  "lentilles",
  "semoule",
] as const;
export const PROTEINS = [
  "boeuf", "porc", "poulet", "dinde", "jambon", "crevettes", "moules", "bulots", "poisson",
  "skyr", "hipro", "whey", "oeuf", "mixte",
] as const;
export const APPLIANCES = [
  "cocotte_doufeu", "four_basse_temp", "four_180", "air_fry", "monsieur_cuisine",
  "wok_inox", "poele_fonte", "kitchenaid", "blender", "papillote", "foodsaver", "aucun",
] as const;
/**
 * Allergie du conjoint : AUCUN plat contenant des œufs, quelle que soit la cuisson, sauf crêpes, pancakes, œufs durs et gâteaux (tolérés).
 * - `aucun` : « Partageable » (sans œuf, ou œufs uniquement en crêpes / pancakes / œufs durs / gâteaux), autorisé sur tous les repas ;
 * - `athlete_seule` : « Sans conjoint (autres plats avec œufs) », interdit sur tout repas partagé avec le conjoint.
 */
export const EGG_STATUS = ["aucun", "athlete_seule"] as const;
/**
 * `plat` : servi sur un créneau du menu. `base` : préparation de base du batch (protéine cuite nature,
 * légumes vapeur / précuits, sauce…), jamais servie seule : les plats l'utilisent en grammes cuits.
 */
export const RECIPE_KINDS = ["plat", "base"] as const;
export const BASE_TYPES = ["proteine", "legume", "sauce"] as const;
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type Appliance = (typeof APPLIANCES)[number];
export type Protein = (typeof PROTEINS)[number];

/** Phase de batch-cooking déduite de l'appareil (jamais stockée). */
export const PHASE_BY_APPLIANCE: Record<Appliance, 1 | 2 | 3 | 4> = {
  cocotte_doufeu: 1, four_basse_temp: 1,
  four_180: 2, air_fry: 2, monsieur_cuisine: 2,
  wok_inox: 3, poele_fonte: 3,
  kitchenaid: 4, blender: 4, papillote: 4, foodsaver: 4, aucun: 4,
};

/** Famille de protéine pour l'alternance (déduite, jamais stockée). */
export const PROTEIN_FAMILY: Record<Protein, string> = {
  boeuf: "viande_rouge", porc: "porc", jambon: "porc", poulet: "volaille", dinde: "volaille",
  crevettes: "mer", moules: "mer", bulots: "mer", poisson: "poisson", skyr: "laitier", hipro: "laitier", whey: "laitier",
  oeuf: "oeuf", mixte: "mixte",
};

export const OVEN_APPLIANCES: readonly Appliance[] = ["four_basse_temp", "four_180", "air_fry"];

const CookingTask = z.object({
  label: z.string().trim().min(2).max(80),
  appliance: z.enum(APPLIANCES),
  oven_temp_c: z.number().int().min(50).max(250).nullable().default(null),
  prep_active_min: z.number().int().min(0).max(240),
  temps_cuisson_autonome_min: z.number().int().min(0).max(720),
  /** La cuisson principale en a besoin : à finir avant de la lancer (lentilles d'un gratin). */
  first: z.boolean().optional(),
});

const Ingredient = z.object({
  name: z.string().trim().min(2).max(80),
  /** Quantité pour la recette entière (base famille = `servings_famille`). */
  quantity: z.number().positive().max(100_000),
  unit: z.enum(UNITS),
  store: z.enum(STORES),
  /** `athlete` = supplément pour atteindre 35–40 g de protéines sur l'assiette athlète. */
  scope: z.enum(["famille", "athlete"]),
  /** Fond de placard (sel, poivre…) : masqué par défaut dans la liste de courses. */
  pantry: z.boolean().default(false),
  /** Ligne tirée d'une base du batch (slug) : quantité en grammes CUITS de la base, rien à acheter ici. */
  base: z.string().regex(SLUG_RE, "base : identifiant (slug) de la base").nullable().default(null),
});

/** Macros de la part athlète HORS féculents Lego (ajoutés par le moteur selon la couleur). */
const Macros = z.object({
  protein_g: z.number().min(0).max(80),
  carbs_g: z.number().min(0).max(150),
  fat_g: z.number().min(0).max(80),
  kcal: z.number().min(0).max(1500).optional(),
  leucine_g: z.number().min(0).max(10).optional(),
});

const Storage = z.object({
  mode: z.enum(["frigo", "congelateur", "sous_vide"]),
  keeps_days: z.number().int().min(1).max(90),
  /** Délai de décongélation (alerte 18h00 / carte Conjoint). */
  thaw_lead_h: z.number().int().min(0).max(48).default(0),
});

export const RecipeObject = z.object({
  slug: z.string().regex(SLUG_RE, "slug : minuscules, chiffres et tirets"),
  title: z.string().trim().min(3).max(120),
  kind: z.enum(RECIPE_KINDS).default("plat"),
  /** Base : protéine, légume ou sauce. */
  base_type: z.enum(BASE_TYPES).nullable().default(null),
  /** Base : grammes cuits obtenus avec les ingrédients listés (une préparation). */
  base_yield_g: z.number().int().min(50).max(20_000).nullable().default(null),
  /** Plat : au moins un créneau (contrôlé plus bas). Base : aucun créneau. */
  slots: z.array(z.enum(MEAL_SLOTS)).max(4),
  allowed_colors: z.array(z.enum(DAY_COLORS)).min(1).max(3),
  /** Transportable + micro-ondable (ou mangeable froid) : petit-déj, déjeuner ou collation au bureau. */
  office_friendly: z.boolean().default(false),
  eaten_cold: z.boolean().default(false),
  is_sos: z.boolean().default(false),
  sos_kind: z.enum(SOS_KINDS).nullable().default(null),
  protein_main: z.enum(PROTEINS),
  egg_status: z.enum(EGG_STATUS).default("aucun"),
  /**
   * Cadre Riché, avant une séance dure : « douce » (légumes très cuits, pelés, fondants) ou « standard ».
   * `null` : déduite de la recette (crudités, wok croquant, viande rouge, fromage à pâte dure, bases).
   */
  digestion: z.enum(["douce", "standard"]).nullable().default(null),
  appliance: z.enum(APPLIANCES),
  oven_temp_c: z.number().int().min(50).max(250).nullable().default(null),
  prep_active_min: z.number().int().min(0).max(240),
  temps_cuisson_autonome_min: z.number().int().min(0).max(720),
  extra_tasks: z.array(CookingTask).max(4).default([]),
  /** `false` = préparé le jour même (hors ordonnanceur batch-cooking). */
  batch_cooking: z.boolean().default(true),
  kids_task: z.string().trim().max(200).nullable().default(null),
  servings_famille: z.number().int().min(1).max(12).default(4),
  /** Nombre de repas athlète produits par une préparation (ex. dîner + boîte bureau). */
  yield_athlete_meals: z.number().int().min(1).max(6).default(1),
  /**
   * Petit-déjeuner / collation : nombre maximum de fois par semaine (variété). Défaut : 3, ou le
   * rendement s'il est plus grand (ex. 4 muffins = 4 collations). Sans effet au déjeuner / dîner.
   */
  weekly_max: z.number().int().min(1).max(7).nullable().default(null),
  ingredients: z.array(Ingredient).min(1).max(40),
  /** Plat complet (pizza, burritos, galettes, wraps…) : féculent inclus, aucun féculent Lego à peser. */
  starch_included: z.boolean().default(false),
  lego: z
    .object({
      starch_options: z.array(z.enum(STARCHES)).max(7).default([]),
      instructions: z.string().max(500).default(""),
    })
    .default({ starch_options: [], instructions: "" }),
  crudites: z.boolean().default(false),
  /** Remplacement des crudités par des légumes cuits (règle J-1). */
  cooked_veg_swap: z.string().trim().max(200).nullable().default(null),
  macros_athlete: Macros,
  storage: Storage.nullable().default(null),
  /** Étapes de réchauffage (bloc 1 de la carte Conjoint). */
  reheat_steps: z.string().max(300).nullable().default(null),
  steps_md: z.string().max(5000).default(""),
});

export type RecipeInput = z.input<typeof RecipeObject>;
export type Recipe = z.output<typeof RecipeObject>;

// --- Règles bloquantes ---------------------------------------------------------------

const EXCLUDED_TERMS = [
  // Poissons : tous, sauf les poissons blancs à chair neutre (colin, cabillaud, merlu, lieu), acceptés de temps en
  // temps en sauce depuis décembre 2026 (protéine principale « poisson », au plus 1 repas par semaine).
  "poissons?", "saumons?", "thon", "eglefin", "haddock",
  "sardines?", "maquereaux?", "truites?", "dorades?", "bar", "soles?", "anchois", "surimi", "harengs?", "lottes?",
  "merlans?", "fletan", "turbot", "espadon", "rougets?", "limandes?", "carrelets?", "brochet", "perches?", "julienne",
  "saint[- ]pierre", "tilapia", "pangas(ius)?", "fish", "rillettes de (thon|saumon|sardines?|maquereaux?)",
  // Autres exclusions
  "tofu", "veau", "mouton", "agneau", "gigot", "pois chiches?", "falafels?", "houmous", "hummus",
  // Cuisine indienne / curry
  "curry", "currys", "tandoori", "tikka", "masala", "korma", "vindaloo", "biryani", "dahl", "naan", "colombo",
];
export const EXCLUDED_RE = new RegExp(`\\b(${EXCLUDED_TERMS.join("|")})\\b`);
/**
 * Coco : exclue des plats salés (déjeuner, dîner, bases) — l'Athlète n'aime pas les plats à base de coco.
 * Desserts, petits-déjeuners et collations : autorisée. Huile de coco : autorisée partout.
 */
export const COCO_RE = /\b((lait|creme)( de)? coco|noix de coco|coco rapee|coco)\b/;
const COCO_OK_RE = /\bhuile( vierge)?( de)?( noix de)? coco\b|\bharicots? coco\b/g;
const savory = (r: Pick<Recipe, "kind" | "slots">) => r.kind === "base" || r.slots.some((s) => s === "dejeuner" || s === "diner");
/** Terme exclu d'un texte (titre, ingrédient) selon le type de recette. */
export function excludedTerm(text: string, r: Pick<Recipe, "kind" | "slots">): string | null {
  const t = normalizeText(text);
  const hit = t.match(EXCLUDED_RE);
  if (hit) return hit[1]!;
  if (!savory(r)) return null;
  const coco = t.replace(COCO_OK_RE, " ").match(COCO_RE);
  return coco ? coco[1]! : null;
}
/** Tout ce qui contient (ou est) de l'œuf. */
/**
 * Tout ce qui contient (ou est) de l'œuf. Recherché sur un texte normalisé (minuscules, sans accents,
 * « _ » et « - » remplacés par des espaces) avec une borne gauche « pas une lettre » : « 2oeufs » est détecté.
 * Dans le doute, on considère que le plat contient des œufs (le conjoint n'en mange jamais).
 */
export const EGG_RE = new RegExp(
  `(?<![a-z])(${[
    // Préparations d'œufs interdites (avant « oeufs? » : l'alternative la plus précise doit gagner)
    "oeufs? (mollets?|poches?|a la coque|coque|au plat|brouilles?|cocotte|crus?|baveux|frits?|a la neige|en poudre|mimosa|en gelee)",
    // Œufs « génériques » (tolérés seulement dans une recette de crêpes / pancakes / œufs durs)
    "oeufs?", "jaunes? d'oeufs?", "blancs? d'oeufs?", "jaunes? oeufs?", "blancs? en neige", "jaunes? battus?", "eggs?", "omelettes?",
    "frittata", "tortilla de patatas", "tortillas? espagnoles?", "mimosa", "dorures?", "farces?", "albumine", "ovoproduits?", "oeufs? en poudre",
    // Sauces
    "mayonnaises?", "mayo", "aioli", "bearnaise", "hollandaise", "carbonara", "remoulade", "gribiche", "(sauce )?tartare",
    "(sauce )?cesar", "caesar", "sabayon", "lemon curd",
    // Pâtes et pâtes alimentaires aux œufs
    "pates? fraiches?", "tagliatelles? fraiches?", "nouilles", "raviolis?", "ravioles?", "spaetzle", "lasagnes?",
    // Gnocchi et quenelles : retirés de la liste le 17 décembre 2026 (l'Athlète confirme que le conjoint mange ceux qu'il achète).
    // Panures, fritures, plats préparés
    "panes?", "panees?", "panure", "panure a l'anglaise", "milanaise", "cordons? bleus?", "nuggets?", "tempura", "beignets?",
    "croque madame", "nems?", "wontons?", "pad thai", "gougeres?", "souffles? (au|aux|a la|glaces?)",
    // Desserts, pâtisseries, viennoiseries
    "creme anglaise", "creme patissiere", "creme brulee", "creme caramel", "ile flottante", "oeufs? a la neige", "mousse au chocolat",
    "tiramisu", "quiches?", "clafoutis", "flans?", "far breton", "blinis?", "gaufres?", "pain perdu",
    "brioches?", "viennoiseries?", "meringues?", "muffins?", "cookies?", "biscuits? cuillere", "boudoirs?", "pate a choux", "petits choux", "choux a la creme", "chouquettes?", "profiteroles?",
    "eclairs?", "macarons?", "sables?", "pate sablee", "pates? a tartes?",
    "galettes? des rois", "galettes? completes?", "galettes? de sarrasin",
  ].join("|")})(?![a-z])`,
);
const EGG_RE_G = new RegExp(EGG_RE.source, "g");

/**
 * Exceptions médicalement tolérées par le conjoint (œuf très dilué en pâte, ou coagulé à haute
 * température) : crêpes, pancakes, œufs durs et tous les gâteaux. Une recette dont les œufs n'apparaissent QUE dans ce
 * contexte reste « Partageable » ; le moindre autre terme (quiche, omelette, mollet, mayo, gâteau…)
 * impose « Sans conjoint ».
 */
export const TOLERATED_EGG_CONTEXT_RE = new RegExp(
  `(?<![a-z])(${[
    "crepes?", "pancakes?", "oeufs? durs?",
    // Tous types de gâteaux (œuf dilué dans une pâte cuite à haute température)
    "gateaux?", "cakes?", "genoise", "madeleines?", "financiers?", "brownies?", "quatre quarts", "moelleux", "fondants? au chocolat", "canneles?",
  ].join("|")})(?![a-z])`,
);
const HARD_BOILED_RE = /(?<![a-z])oeufs? durs?(?![a-z])/g;
const GENERIC_EGG_RE = /^(oeufs?|eggs?)$/;

/** Terme d'œuf qui impose « Sans conjoint », ou `null` si la recette est partageable. */
/** Champs texte d'une recette (même incomplète : brouillon du formulaire) où chercher les œufs. */
export interface EggSearchable {
  title?: string | null;
  steps_md?: string | null;
  lego?: { instructions?: string | null } | null;
  cooked_veg_swap?: string | null;
  reheat_steps?: string | null;
  kids_task?: string | null;
  extra_tasks?: readonly { label?: string | null }[] | null;
  ingredients?: readonly { name?: string | null }[] | null;
  protein_main?: string | null;
}

/**
 * Terme qui impose « Sans conjoint », cherché partout : titre, étapes, instructions Lego, remplacement J-1,
 * réchauffage, atelier enfants, tâches secondaires, ingrédients. Utilisé par la validation et, en direct,
 * par le formulaire (qui ne fait que passer en « Sans conjoint », jamais l'inverse).
 */
export function eggTermInRecipe(r: EggSearchable): string | null {
  const eggText = (t: string | null | undefined) => normalizeText(t ?? "").replace(/[_\-/]+/g, " ");
  const texts = [
    r.title, r.steps_md, r.lego?.instructions, r.cooked_veg_swap, r.reheat_steps, r.kids_task,
    ...(r.extra_tasks ?? []).map((t) => t.label), ...(r.ingredients ?? []).map((i) => i.name),
  ].map(eggText);
  return eggBlockingTerm(texts, r.protein_main === "oeuf");
}

export function eggBlockingTerm(texts: readonly string[], proteinIsEgg: boolean): string | null {
  const tolerated = texts.some((t) => TOLERATED_EGG_CONTEXT_RE.test(t));
  let generic: string | null = proteinIsEgg ? "protéine principale : œuf" : null;
  for (const t of texts) {
    for (const m of t.replace(HARD_BOILED_RE, " ").matchAll(EGG_RE_G)) {
      const term = m[1] ?? "oeuf";
      if (!GENERIC_EGG_RE.test(term)) return term;
      generic ??= term;
    }
  }
  return generic !== null && !tolerated ? generic : null;
}

export const RAW_ONLY_RE = /\b(epinards?|endives?)\b/;

function checkRecipe(r: Recipe, ctx: z.RefinementCtx): void {
  const err = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

  const excludedTitle = excludedTerm(r.title, r);
  if (excludedTitle) err(["title"], `Aliment exclu : « ${excludedTitle} »${COCO_RE.test(excludedTitle) ? " (plat salé ; coco autorisée en dessert, petit-déjeuner, collation)" : ""}`);

  // Œuf cherché partout : titre, étapes, instructions Lego, remplacement J-1, réchauffage, atelier
  // enfants, tâches secondaires, ingrédients. Seuls crêpes, pancakes et œufs durs sont partageables ;
  // tout autre plat avec des œufs (quiche, clafoutis, omelette, mayo, gâteau…) impose « Sans conjoint ».
  r.ingredients.forEach((ing, idx) => {
    const excluded = excludedTerm(ing.name, r);
    if (excluded) err(["ingredients", idx, "name"], `Aliment exclu : « ${excluded} »${COCO_RE.test(excluded) ? " (plat salé ; coco autorisée en dessert, petit-déjeuner, collation)" : ""}`);
  });
  const blocking = eggTermInRecipe(r);
  if (blocking !== null && r.egg_status !== "athlete_seule")
    err(
      ["egg_status"],
      `Contient des œufs (« ${blocking} ») : statut « Sans conjoint (autres plats avec œufs) » obligatoire (allergie conjoint) — seuls crêpes, pancakes, œufs durs et gâteaux sont partageables`,
    );

  if (r.kind === "plat") {
    if (r.slots.length === 0) err(["slots"], "Au moins un créneau");
    if (r.base_type !== null) err(["base_type"], "Type de base réservé aux bases");
    if (r.base_yield_g !== null) err(["base_yield_g"], "Poids cuit réservé aux bases");
  } else {
    if (r.slots.length > 0) err(["slots"], "Une base n'a pas de créneau : elle est servie dans les plats qui l'utilisent");
    if (r.base_type === null) err(["base_type"], "Base : type obligatoire (protéine, légume ou sauce)");
    if (r.base_yield_g === null) err(["base_yield_g"], "Base : poids cuit obtenu obligatoire (g)");
    if (!r.batch_cooking) err(["batch_cooking"], "Une base se prépare au batch");
    if (r.storage === null) err(["storage"], "Base : conservation obligatoire");
    if (r.is_sos) err(["is_sos"], "Une base ne peut pas être une fiche SOS");
  }
  r.ingredients.forEach((ing, idx) => {
    if (ing.base === null) return;
    if (r.kind === "base") err(["ingredients", idx, "base"], "Une base ne peut pas utiliser une autre base");
    else if (ing.base === r.slug) err(["ingredients", idx, "base"], "Un plat ne peut pas être sa propre base");
    if (ing.unit !== "g") err(["ingredients", idx, "unit"], "Base : quantité en grammes cuits");
  });

  if (r.is_sos && r.sos_kind === null) err(["sos_kind"], "Fiche SOS : type de SOS obligatoire");
  if (!r.is_sos && r.sos_kind !== null) err(["sos_kind"], "Type de SOS renseigné sur une recette non SOS");

  if (r.crudites && r.slots.includes("diner")) {
    if (!r.cooked_veg_swap) err(["cooked_veg_swap"], "Dîner avec crudités : remplacement légumes cuits (J-1) obligatoire");
    else if (RAW_ONLY_RE.test(normalizeText(r.cooked_veg_swap)))
      err(["cooked_veg_swap"], "Épinards et endives : crus uniquement");
  }

  if (r.starch_included && !r.slots.some((s) => s === "dejeuner" || s === "diner"))
    err(["starch_included"], "« Plat complet » réservé aux déjeuners / dîners");
  if (!r.is_sos && !r.starch_included && r.slots.some((s) => s === "dejeuner" || s === "diner") && r.lego.starch_options.length === 0)
    err(["lego", "starch_options"], "Au moins un féculent Lego pour un déjeuner / dîner");

  if (r.office_friendly && !r.slots.some((s) => s === "petit_dejeuner" || s === "dejeuner" || s === "collation"))
    err(["office_friendly"], "Bureau : uniquement pour un petit-déjeuner, un déjeuner ou une collation");

  const checkOven = (a: Appliance, temp: number | null, path: (string | number)[]) => {
    if (OVEN_APPLIANCES.includes(a) && temp === null) err(path, "Température du four obligatoire");
    if (a === "four_basse_temp" && temp !== null && temp > 120) err(path, "Basse température : ≤ 120 °C");
  };
  checkOven(r.appliance, r.oven_temp_c, ["oven_temp_c"]);
  r.extra_tasks.forEach((t, i) => checkOven(t.appliance, t.oven_temp_c, ["extra_tasks", i, "oven_temp_c"]));
}

// --- Prétraitement : alias français + normalisation d'unités --------------------------

const FIELD_ALIASES: Record<string, string> = {
  appareil: "appliance",
  temps_actif_min: "prep_active_min",
  tache_enfants: "kids_task",
  max_par_semaine: "weekly_max",
  plat_complet: "starch_included",
  type: "kind",
  type_base: "base_type",
  rendement_cuit_g: "base_yield_g",
  digestion_avant_seance: "digestion",
  feculent_inclus: "starch_included",
};

const UNIT_FACTORS: Record<string, { unit: (typeof UNITS)[number]; factor: number }> = {
  g: { unit: "g", factor: 1 },
  kg: { unit: "g", factor: 1000 },
  ml: { unit: "ml", factor: 1 },
  cl: { unit: "ml", factor: 10 },
  l: { unit: "ml", factor: 1000 },
  piece: { unit: "piece", factor: 1 },
  pieces: { unit: "piece", factor: 1 },
  pc: { unit: "piece", factor: 1 },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function applyAliasesAndUnits(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = FIELD_ALIASES[k] ?? k;
    if (!(key in out) || key === k) out[key] = v;
  }
  if (typeof out.slot === "string" && out.slots === undefined) out.slots = [out.slot];
  // Ancien statut « cuit à cœur au four » : le conjoint ne mange aucun œuf, même cuit → contient des œufs.
  if (out.egg_status === "cuit_a_coeur_four") out.egg_status = "athlete_seule";
  delete out.slot;
  // Base sans protéine principale (légumes, sauce) : « mixte » (sans effet, une base n'est jamais au menu).
  if (out.kind === "base" && out.protein_main === undefined) out.protein_main = "mixte";
  if (out.kind === "base" && out.slots === undefined) out.slots = [];
  if (out.kind === "base" && out.allowed_colors === undefined) out.allowed_colors = ["vert", "jaune", "rouge"];
  if (Array.isArray(out.ingredients)) {
    out.ingredients = out.ingredients.map((ing) => {
      // Ligne tirée d'une base : rien à acheter, l'enseigne est sans effet.
      if (isRecord(ing) && typeof ing.base === "string" && ing.store === undefined) ing = { ...ing, store: "gms" };
      if (!isRecord(ing) || typeof ing.unit !== "string") return ing;
      const conv = UNIT_FACTORS[normalizeText(ing.unit).replace(/\.$/, "")];
      if (!conv) return ing;
      const quantity = typeof ing.quantity === "number" ? Math.round(ing.quantity * conv.factor * 1000) / 1000 : ing.quantity;
      return { ...ing, unit: conv.unit, quantity };
    });
  }
  return out;
}

export const RecipeSchema = z.preprocess(applyAliasesAndUnits, RecipeObject.superRefine(checkRecipe));

/**
 * Fichier seed / import : tableau brut OU enveloppe `{ version: 1, recipes }`. Slugs uniques.
 * L'enveloppe est dépliée avant validation pour que chaque erreur pointe la recette fautive (`3.title`).
 */
export const RecipeFileSchema = z
  .preprocess(
    (v) => (isRecord(v) && "recipes" in v && (v.version === undefined || v.version === 1) ? v.recipes : v),
    z.array(RecipeSchema, { error: "Format attendu : un tableau de recettes ou { \"version\": 1, \"recipes\": [ … ] }" }).max(1000),
  )
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((r, i) => {
      if (seen.has(r.slug)) ctx.addIssue({ code: "custom", path: [i, "slug"], message: `slug dupliqué : ${r.slug}` });
      seen.add(r.slug);
    });
  });
