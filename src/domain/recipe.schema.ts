import { z } from "zod";
import { normalizeText } from "./text";

// Messages de validation génériques en français (formulaire, import JSON).
z.config(z.locales.fr());
import { DAY_COLORS, MEAL_SLOTS } from "./types";

export const SOS_KINDS = ["placard_5min", "batch_express_35min", "secours_bureau"] as const;
/** Ordre = ordre d'affichage de la liste de courses. */
export const STORES = ["ferme_collonges", "grand_frais", "picard", "gms"] as const;
export const STORE_LABELS: Record<(typeof STORES)[number], string> = {
  ferme_collonges: "Ferme de Collonges / Boucherie André",
  grand_frais: "Grand Frais",
  picard: "Picard",
  gms: "GMS Leclerc / Carrefour",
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
  "boeuf", "porc", "poulet", "dinde", "jambon", "crevettes", "moules", "bulots",
  "skyr", "hipro", "whey", "oeuf", "mixte",
] as const;
export const APPLIANCES = [
  "cocotte_doufeu", "four_basse_temp", "four_180", "air_fry", "monsieur_cuisine",
  "wok_inox", "poele_fonte", "kitchenaid", "blender", "papillote", "foodsaver", "aucun",
] as const;
export const EGG_STATUS = ["aucun", "cuit_a_coeur_four", "athlete_seule"] as const;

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
  crevettes: "mer", moules: "mer", bulots: "mer", skyr: "laitier", hipro: "laitier", whey: "laitier",
  oeuf: "oeuf", mixte: "mixte",
};

const OVEN_APPLIANCES: readonly Appliance[] = ["four_basse_temp", "four_180", "air_fry"];

const CookingTask = z.object({
  label: z.string().trim().min(2).max(80),
  appliance: z.enum(APPLIANCES),
  oven_temp_c: z.number().int().min(50).max(250).nullable().default(null),
  prep_active_min: z.number().int().min(0).max(240),
  temps_cuisson_autonome_min: z.number().int().min(0).max(720),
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
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "slug : minuscules, chiffres et tirets"),
  title: z.string().trim().min(3).max(120),
  slots: z.array(z.enum(MEAL_SLOTS)).min(1).max(4),
  allowed_colors: z.array(z.enum(DAY_COLORS)).min(1).max(3),
  /** Transportable + micro-ondable (ou mangeable froid) : petit-déj, déjeuner ou collation au bureau. */
  office_friendly: z.boolean().default(false),
  eaten_cold: z.boolean().default(false),
  is_sos: z.boolean().default(false),
  sos_kind: z.enum(SOS_KINDS).nullable().default(null),
  protein_main: z.enum(PROTEINS),
  egg_status: z.enum(EGG_STATUS).default("aucun"),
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
  ingredients: z.array(Ingredient).min(1).max(40),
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
  // Poissons (tous)
  "poissons?", "saumons?", "thon", "cabillaud", "colin", "merlu", "lieu( jaune| noir)?", "eglefin", "haddock",
  "sardines?", "maquereaux?", "truites?", "dorades?", "bar", "soles?", "anchois", "surimi", "harengs?", "lottes?",
  "merlans?", "fletan", "turbot", "espadon", "rougets?", "limandes?", "carrelets?", "brochet", "perches?", "julienne",
  "saint[- ]pierre", "tilapia", "pangas(ius)?", "fish", "rillettes de (thon|saumon|sardines?|maquereaux?)",
  // Autres exclusions
  "tofu", "veau", "mouton", "agneau", "gigot", "pois chiches?", "falafels?", "houmous", "hummus",
  // Cuisine indienne / curry / coco
  "curry", "currys", "tandoori", "tikka", "masala", "korma", "vindaloo", "biryani", "dahl", "naan", "colombo",
  "(lait|creme)( de)? coco", "noix de coco",
];
export const EXCLUDED_RE = new RegExp(`\\b(${EXCLUDED_TERMS.join("|")})\\b`);
/** Tout ce qui contient (ou est) de l'œuf. */
/** Tout ce qui contient (ou est) de l'œuf — titre, ingrédients, étapes. */
export const EGG_RE = new RegExp(
  `\\b(${[
    "oeufs?", "jaunes? d'oeufs?", "blancs? d'oeufs?", "eggs?", "omelettes?", "frittata", "tortilla de patatas",
    "mayonnaises?", "mayo", "aioli", "bearnaise", "hollandaise", "carbonara", "remoulade", "gribiche", "(sauce )?tartare",
    "(sauce )?cesar", "caesar", "sabayon", "lemon curd", "creme anglaise", "creme patissiere", "mousse au chocolat", "tiramisu",
    "quiches?", "clafoutis", "flans?", "far breton", "crepes?", "pancakes?", "blinis?", "gaufres?", "pain perdu", "brioches?",
    "meringues?", "genoise", "madeleines?", "financiers?", "cakes?", "muffins?", "beignets?", "pates fraiches", "nouilles aux oeufs",
    "cordons? bleus?", "panure a l'anglaise", "nuggets?", "gougeres?", "souffles?",
  ].join("|")})\\b`,
);
/**
 * Préparations d'œuf non cuites à cœur au four (crues, mollets, durs, omelette…) : jamais compatibles
 * avec le conjoint → interdites hors statut « Sans conjoint / œufs libres » (titre, ingrédients, étapes).
 */
export const RAW_EGG_RE = new RegExp(
  `\\b(${[
    "crus?", "mollets?", "poches?", "coque", "au plat", "brouilles?", "durs?", "cocotte", "baveu(x|se)",
    "oeufs? (mollets?|poches?|a la coque|au plat|brouilles?|durs?|cocotte|crus?)", "omelettes?", "frittata",
    "mayonnaises?", "mayo", "aioli", "bearnaise", "hollandaise", "carbonara", "remoulade", "gribiche", "sabayon",
    "tiramisu", "mousse au chocolat", "(sauce )?cesar", "caesar", "pain perdu", "crepes?", "pancakes?", "gaufres?", "blinis?",
  ].join("|")})\\b`,
);
/** Dans un texte libre, seules les tournures propres à l'œuf comptent (« œufs durs », « omelette »…, pas « légumes crus »). */
export const RAW_EGG_TEXT_RE = new RegExp(
  `\\b(${[
    "oeufs? (mollets?|poches?|a la coque|au plat|brouilles?|durs?|cocotte|crus?|baveux)", "jaunes? d'oeufs? crus?", "omelettes?",
    "frittata", "mayonnaises?", "mayo", "aioli", "bearnaise", "hollandaise", "carbonara", "remoulade", "gribiche", "sabayon",
    "tiramisu", "mousse au chocolat", "sauce cesar", "caesar", "pain perdu", "crepes?", "pancakes?", "gaufres?", "blinis?",
  ].join("|")})\\b`,
);
export const RAW_ONLY_RE = /\b(epinards?|endives?)\b/;

function checkRecipe(r: Recipe, ctx: z.RefinementCtx): void {
  const err = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

  const excludedTitle = normalizeText(r.title).match(EXCLUDED_RE);
  if (excludedTitle) err(["title"], `Aliment exclu : « ${excludedTitle[1]} »`);

  // Textes libres : titre, étapes, instructions Lego, remplacement J-1, réchauffage.
  const freeText = normalizeText([r.title, r.steps_md, r.lego.instructions, r.cooked_veg_swap ?? "", r.reheat_steps ?? ""].join(" \n "));
  const titleHasEgg = EGG_RE.test(freeText) || r.protein_main === "oeuf";
  let eggStatusMissing = titleHasEgg;
  if (r.egg_status !== "athlete_seule") {
    const raw = freeText.match(RAW_EGG_TEXT_RE);
    if (raw)
      err(["egg_status"], `Allergie conjoint : préparation d'œuf non cuite au four (« ${raw[1]} ») → statut « Sans conjoint / œufs libres » obligatoire`);
  }
  r.ingredients.forEach((ing, idx) => {
    const n = normalizeText(ing.name);
    const excluded = n.match(EXCLUDED_RE);
    if (excluded) err(["ingredients", idx, "name"], `Aliment exclu : « ${excluded[1]} »`);
    if (!EGG_RE.test(n)) return;
    eggStatusMissing = true;
    // « Sans conjoint / œufs libres » : jamais servie en présence du conjoint (verrou du générateur de menu),
    // la famille (enfants) peut en manger → aucune contrainte de part.
    if (ing.scope === "athlete" || r.egg_status === "athlete_seule") return;
    if (RAW_EGG_RE.test(n))
      err(["ingredients", idx, "scope"], "Allergie conjoint : œuf cru / non cuit à cœur interdit dans la part famille (ou statut « Sans conjoint / œufs libres »)");
  });
  if (eggStatusMissing && r.egg_status === "aucun")
    err(["egg_status"], "Contient des œufs : précise le statut œuf (allergie conjoint)");

  if (r.egg_status === "cuit_a_coeur_four") {
    const tasks = [r, ...r.extra_tasks];
    const ok = tasks.some(
      (t) => t.appliance === "four_180" && (t.oven_temp_c ?? 0) >= 180 && t.temps_cuisson_autonome_min >= 35,
    );
    if (!ok) err(["egg_status"], "Allergie conjoint : cuisson au four ≥ 180 °C pendant ≥ 35 min obligatoire");
  }

  if (r.is_sos && r.sos_kind === null) err(["sos_kind"], "Fiche SOS : type de SOS obligatoire");
  if (!r.is_sos && r.sos_kind !== null) err(["sos_kind"], "Type de SOS renseigné sur une recette non SOS");

  if (r.crudites && r.slots.includes("diner")) {
    if (!r.cooked_veg_swap) err(["cooked_veg_swap"], "Dîner avec crudités : remplacement légumes cuits (J-1) obligatoire");
    else if (RAW_ONLY_RE.test(normalizeText(r.cooked_veg_swap)))
      err(["cooked_veg_swap"], "Épinards et endives : crus uniquement");
  }

  if (!r.is_sos && r.slots.some((s) => s === "dejeuner" || s === "diner") && r.lego.starch_options.length === 0)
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
  delete out.slot;
  if (Array.isArray(out.ingredients)) {
    out.ingredients = out.ingredients.map((ing) => {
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
