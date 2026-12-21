import { RecipeSchema, type Recipe, type RecipeInput } from "./recipe.schema";
import { normalizeText } from "./text";

/**
 * Plats récompenses : beaux produits gagnés avec la série « Journées complètes ». Jamais proposés par le
 * générateur, « Changer » ou « Choisir » (`isTreat`) : ils n'entrent au menu que par le bouton de la
 * récompense gagnée. La fiche est ajoutée au catalogue la première fois qu'elle est mise au menu.
 *
 * Au plus 12 g de lipides et toutes les couleurs : ils vont sur n'importe quel dîner, même allégé.
 * Macros de la part Athlète calculées comme le catalogue (`scripts/generate-seed-catalog.py`) :
 * chair seule, soit environ 55 % du poids d'une gambas ou crevette entière et 42 % d'un bulot.
 */
export const TREAT_PREFIX = "recompense-";
export const isTreat = (r: { slug: string }): boolean => r.slug.startsWith(TREAT_PREFIX);

const common = {
  slots: ["diner"],
  allowed_colors: ["vert", "jaune", "rouge"],
  batch_cooking: false,
  servings_famille: 4,
  yield_athlete_meals: 1,
} satisfies Partial<RecipeInput>;

const INPUTS: readonly RecipeInput[] = [
  {
    ...common,
    slug: "recompense-gambas-ail-herbes",
    title: "Gambas à la poêle, ail et herbes, haricots verts",
    protein_main: "crevettes",
    appliance: "poele_fonte",
    prep_active_min: 15,
    temps_cuisson_autonome_min: 0,
    ingredients: [
      { name: "gambas crues entières surgelées", quantity: 1020, unit: "g", store: "picard", scope: "famille" },
      { name: "gambas crues entières surgelées", quantity: 45, unit: "g", store: "picard", scope: "athlete" },
      { name: "haricots verts extra-fins surgelés", quantity: 800, unit: "g", store: "picard", scope: "famille" },
      { name: "ail surgelé", quantity: 15, unit: "g", store: "picard", scope: "famille" },
      { name: "persil", quantity: 1, unit: "piece", store: "grand_frais", scope: "famille" },
      { name: "citron", quantity: 1, unit: "piece", store: "grand_frais", scope: "famille" },
      { name: "huile d'olive", quantity: 35, unit: "ml", store: "gms", scope: "famille", pantry: true },
    ],
    lego: { starch_options: ["pomme_de_terre", "semoule"], instructions: "Féculent pesé à part selon la couleur du jour" },
    macros_athlete: { protein_g: 40, carbs_g: 8, fat_g: 10, leucine_g: 3.1 },
    storage: { mode: "frigo", keeps_days: 1, thaw_lead_h: 12 },
    kids_task: "Effeuiller le persil et presser le citron",
    steps_md:
      "1. Décongeler les gambas la veille au réfrigérateur, bien les éponger.\n2. Cuire les haricots verts à la vapeur, encore croquants.\n3. Saisir les gambas à la poêle bien chaude, 2 à 3 min par face, jusqu'à ce qu'elles soient roses et opaques.\n4. Hors du feu : ail, persil, jus de citron. Servir aussitôt.",
  },
  {
    ...common,
    slug: "recompense-filet-boeuf",
    title: "Filet de bœuf du boucher, haricots verts à l'ail",
    protein_main: "boeuf",
    appliance: "poele_fonte",
    prep_active_min: 15,
    temps_cuisson_autonome_min: 0,
    ingredients: [
      { name: "filet de bœuf en pavés", quantity: 560, unit: "g", store: "ferme_collonges", scope: "famille" },
      { name: "filet de bœuf en pavés", quantity: 25, unit: "g", store: "ferme_collonges", scope: "athlete" },
      { name: "haricots verts extra-fins surgelés", quantity: 800, unit: "g", store: "picard", scope: "famille" },
      { name: "ail surgelé", quantity: 10, unit: "g", store: "picard", scope: "famille" },
      { name: "huile d'olive", quantity: 13, unit: "ml", store: "gms", scope: "famille", pantry: true },
      { name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 50, unit: "g", store: "gms", scope: "athlete" },
    ],
    lego: { starch_options: ["pomme_de_terre", "patate_douce"], instructions: "Féculent pesé à part selon la couleur du jour" },
    macros_athlete: { protein_g: 45, carbs_g: 10, fat_g: 12, leucine_g: 3.5 },
    kids_task: "Mettre la table des grands jours",
    steps_md:
      "1. Sortir la viande 30 min avant la cuisson et l'éponger.\n2. Cuire les haricots verts à la vapeur, puis les passer à la poêle avec l'ail.\n3. Poêle fonte bien chaude : 2 à 4 min par face selon l'épaisseur et la cuisson voulue.\n4. Laisser reposer 5 min avant de servir. Sel et poivre au dernier moment.\nDessert de l'Athlète, pour la leucine : 50 g de skyr ou de fromage blanc (ou 1 yaourt nature).",
  },
  {
    ...common,
    slug: "recompense-plateau-fruits-de-mer",
    title: "Plateau de fruits de mer : gambas, bulots, crevettes",
    protein_main: "crevettes",
    appliance: "aucun",
    prep_active_min: 15,
    temps_cuisson_autonome_min: 0,
    eaten_cold: true,
    ingredients: [
      { name: "gambas cuites entières", quantity: 300, unit: "g", store: "grand_frais", scope: "famille" },
      { name: "crevettes roses cuites entières", quantity: 440, unit: "g", store: "grand_frais", scope: "famille" },
      { name: "crevettes roses cuites entières", quantity: 40, unit: "g", store: "grand_frais", scope: "athlete" },
      { name: "bulots cuits", quantity: 440, unit: "g", store: "grand_frais", scope: "famille" },
      { name: "carottes", quantity: 400, unit: "g", store: "grand_frais", scope: "famille" },
      { name: "salade verte", quantity: 1, unit: "piece", store: "grand_frais", scope: "famille" },
      { name: "citron", quantity: 2, unit: "piece", store: "grand_frais", scope: "famille" },
      { name: "skyr 0 %", quantity: 240, unit: "g", store: "gms", scope: "famille" },
      { name: "moutarde à l'ancienne", quantity: 20, unit: "g", store: "gms", scope: "famille", pantry: true },
      { name: "huile de colza vierge", quantity: 22, unit: "ml", store: "gms", scope: "famille", pantry: true },
    ],
    lego: { starch_options: ["pomme_de_terre"], instructions: "Pommes de terre vapeur, tièdes, pesées à part selon la couleur du jour" },
    crudites: true,
    cooked_veg_swap: "Carottes vapeur tièdes, sans salade",
    macros_athlete: { protein_g: 43, carbs_g: 9, fat_g: 8, leucine_g: 3.5 },
    kids_task: "Décortiquer les crevettes et dresser le plateau",
    steps_md:
      "1. Acheter les fruits de mer cuits le jour même et les garder au froid jusqu'au repas.\n2. Sauce : skyr, moutarde à l'ancienne, jus de citron, huile de colza, poivre.\n3. Râper les carottes, laver la salade.\n4. Dresser gambas, crevettes et bulots sur un grand plat avec des quartiers de citron.",
  },
];

export const TREATS: readonly Recipe[] = INPUTS.map((r) => RecipeSchema.parse(r));

/** Mots d'une récompense (proposée ou saisie dans Réglages) → plat ; le plus précis d'abord. */
const MATCHERS: readonly [RegExp, string][] = [
  [/\bfruits? de mer\b|\bbulots?\b/, "recompense-plateau-fruits-de-mer"],
  [/\bgambas\b|\bcrevettes?\b/, "recompense-gambas-ail-herbes"],
  [/\bboeuf\b|\bviandes?\b|\bboucher(ie)?\b|\bentrecotes?\b|\bsteaks?\b|\btournedos\b/, "recompense-filet-boeuf"],
];

/** Plat correspondant à une récompense, `null` si ce n'est pas un plat (bain, soirée, journée sans corvée…). */
export function treatFor(reward: string): Recipe | null {
  const text = normalizeText(reward);
  const slug = MATCHERS.find(([re]) => re.test(text))?.[1];
  return TREATS.find((t) => t.slug === slug) ?? null;
}
