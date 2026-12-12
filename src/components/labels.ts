import { STARCH_INFO } from "@/domain/constants";
import type { APPLIANCES, BASE_TYPES, EGG_STATUS, PROTEINS, SOS_KINDS } from "@/domain/recipe.schema";
import type { BatchAppliance } from "@/domain/batch";
import type { MealSlot } from "@/domain/types";

export const SLOT_LABEL: Record<MealSlot, string> = {
  petit_dejeuner: "Petit-déj.",
  dejeuner: "Déjeuner",
  collation: "Collation",
  diner: "Dîner",
};

export const APPLIANCE_LABEL: Record<BatchAppliance, string> = {
  cocotte_doufeu: "Cocotte Doufeu",
  four_basse_temp: "Four basse température",
  four_180: "Four 180 °C",
  air_fry: "Air Fry",
  monsieur_cuisine: "Monsieur Cuisine",
  monsieur_cuisine_varoma: "Monsieur Cuisine (Varoma)",
  plaque_induction: "Plaque induction",
  wok_inox: "Wok inox",
  poele_fonte: "Poêle fonte",
  kitchenaid: "KitchenAid",
  blender: "Blender",
  papillote: "Papillote silicone",
  foodsaver: "FoodSaver",
  aucun: "Sans appareil",
} satisfies Record<(typeof APPLIANCES)[number] | "monsieur_cuisine_varoma" | "plaque_induction", string>;

export const PROTEIN_LABEL: Record<(typeof PROTEINS)[number], string> = {
  boeuf: "Bœuf", porc: "Porc", poulet: "Poulet", dinde: "Dinde", jambon: "Jambon", crevettes: "Crevettes",
  moules: "Moules", bulots: "Bulots", poisson: "Poisson blanc", skyr: "Skyr", hipro: "HiPRO", whey: "Whey", oeuf: "Œuf", mixte: "Mixte",
};

export const EGG_LABEL: Record<(typeof EGG_STATUS)[number], string> = {
  aucun: "Partageable (sans œuf ou crêpes / pancakes / œufs durs / gâteaux)",
  athlete_seule: "Sans conjoint (autres plats avec œufs)",
};

export const SOS_LABEL: Record<(typeof SOS_KINDS)[number], string> = {
  placard_5min: "Kit placard 5 min",
  batch_express_35min: "Batch express 35 min",
  secours_bureau: "Secours bureau",
};

export const STARCH_LABEL = Object.fromEntries(Object.entries(STARCH_INFO).map(([k, v]) => [k, v.label])) as Record<keyof typeof STARCH_INFO, string>;

export function formatT(min: number): string {
  return `T+${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

export const BASE_TYPE_LABEL: Record<(typeof BASE_TYPES)[number], string> = {
  proteine: "Protéine cuite nature",
  legume: "Légumes (vapeur, précuits, rôtis)",
  sauce: "Sauce",
};

/** Contraintes souples relâchées (badges du menu). */
export const RELAX_LABEL = {
  digestion_avant_effort: "⚠ Pas idéal avant la séance dure (Riché)",
  approche_course: "⚠ Gluten / lait / pdt avant la compétition",
  surplus_lipides: "⚠ Surplus lipides",
  anti_repetition_14j: "Déjà servi < 14 j",
  alternance_proteines: "Même protéine qu'au repas voisin",
  viande_rouge_2x: "Viande rouge plus de 3 fois",
  dinde_2x: "Dinde plus de 2 fois",
  riz_3x: "Riz plus de 3 fois",
  charcuterie_1x: "Charcuterie : plus de 150 g cette semaine",
  poisson_1x: "Poisson plus d'une fois",
} as const;

/** « Four 200 °C » : la température réelle de la fiche remplace celle du nom de l'appareil. */
export function applianceWithTemp(appliance: BatchAppliance, ovenTempC: number | null | undefined): string {
  const label = APPLIANCE_LABEL[appliance];
  if (!ovenTempC) return label;
  return /\d+ °C/.test(label) ? label.replace(/\d+ °C/, `${ovenTempC} °C`) : `${label} · ${ovenTempC} °C`;
}
