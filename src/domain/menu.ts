import { midweekEligible, withCookingRounds } from "./bases";
import { batchFits, batchLoad, type BatchRecipe } from "./batch";
import { OFFICE_EXTRA_BOX, OFFICE_SLOTS } from "./constants";
import { FAT_BUDGET } from "./fatBudget";
import { fnv1a } from "./hash";
import { PROTEIN_FAMILY, type Recipe } from "./recipe.schema";
import { keepDays, raceIssues, richeProfile, type RicheProfile } from "./riche";
import { addDays, isoWeekday, weekStart, type IsoDate } from "./time";
import type { Starch } from "./shopping";
import { inSeason, isDisliked, isLiked, isRetired, type Season } from "./recipeFeedback";
import { isFrozenDish } from "./storage";
import { MEAL_SLOTS, type DayColor, type MealSlot } from "./types";
import { isTreat } from "./treats";
import { DISCOVERY_WEEK_TARGET, FLAVOR_WEEK_SOFT_MAX, flavorOf } from "./flavors";
import { COST_STEP, plateCost, PRICEY_STEPS } from "./mealCost";
import { mainVegetable, VEGETABLE_WEEK_SOFT_MAX } from "./vegetables";
import { defaultMeatPlates, mealMeatG, recipeCuts, STOCK_MIN_SHARE, type CutId } from "./purchases";

export type MenuRecipe = Pick<
  Recipe,
  "slug" | "title" | "slots" | "allowed_colors" | "office_friendly" | "is_sos" | "protein_main" | "egg_status"
> & {
  id: number;
  macros_athlete: Pick<Recipe["macros_athlete"], "fat_g"> & { carbs_g?: number };
  starch_included?: boolean;
  /** `base` : préparation du batch utilisée par les plats, jamais servie seule sur un créneau. */
  kind?: "plat" | "base";
  /** Repas Athlète couverts par une préparation (défaut 1) : plafond d'utilisations par semaine. */
  yield_athlete_meals?: number;
  /** Petit-déjeuner / collation : maximum par semaine (défaut : 3 ou le rendement). */
  weekly_max?: number | null;
  /** Avis de l'Athlète : note de 1 à 5 et retrait du menu (voir `recipeFeedback`). */
  rating?: number | null;
  retired?: "mine" | "general" | null;
  /** Saisons où la recette peut être proposée (vide = toute l'année). */
  seasons?: readonly Season[] | null;
} & Partial<Pick<Recipe, "batch_cooking" | "appliance" | "prep_active_min" | "temps_cuisson_autonome_min" | "oven_temp_c" | "extra_tasks" | "storage" | "lego">> & {
  /** Lignes d'ingrédients : références aux bases du batch (`base`) et noms (profil Riché). */
  ingredients?: readonly { name?: string; base?: string | null; quantity?: number }[];
  /** Base : protéine, légume ou sauce (les sauces ne passent jamais au mini-batch). */
  base_type?: Recipe["base_type"];
  /** Base : grammes cuits d'une fournée (cuissons supplémentaires au-delà, voir `cookingRounds`). */
  base_yield_g?: number | null;
  /** Cadre Riché : digestion avant séance dure choisie sur la fiche (`null` / absent = déduite). */
  digestion?: Recipe["digestion"];
};

/** Repas d'un plat dans la semaine (estimation des quantités de bases). */
interface BaseMeal { recipe: MenuRecipe; date: IsoDate; slot: MealSlot }

/** Marge de l'estimation des quantités de bases (parts réelles du foyer un peu au-dessus de la fiche). */
const BASE_ESTIMATE_MARGIN = 1.1;

/**
 * Bases du batch avec leurs cuissons supplémentaires : la quantité demandée par les repas de la semaine
 * au-delà d'une fournée ajoute une cuisson (travail et durée de l'appareil). La quantité d'une fiche
 * couvre un dîner de famille (4 parts) et les boîtes (1 part chacune) ; un repas en prend sa part.
 * Mini-batch possible : une base qu'il peut cuire (protéine ou légumes, cuisson courte) ne compte au
 * batch du dimanche que les repas jusqu'au mercredi soir (boîte du jeudi comprise, assemblée mercredi).
 */
function withBaseRounds<T extends MenuRecipe>(dishes: readonly T[], meals: readonly BaseMeal[], midweek = false): T[] {
  const bases = new Map(dishes.filter((d) => d.kind === "base").map((d) => [d.slug, d]));
  if (bases.size === 0 || meals.length === 0) return [...dishes];
  const wed = addDays(weekStart(meals[0]!.date), 2);
  const offloaded = (d: T) =>
    midweek && d.temps_cuisson_autonome_min !== undefined &&
    midweekEligible({ base_type: d.base_type ?? null, temps_cuisson_autonome_min: d.temps_cuisson_autonome_min, storage: d.storage ?? null });
  const grams = new Map<string, number>();
  const add = (recipe: MenuRecipe, parts: number, early: boolean) => {
    for (const line of recipe.ingredients ?? []) {
      const b = line.base ? bases.get(line.base) : undefined;
      if (!b || !line.quantity || (!early && offloaded(b))) continue;
      grams.set(b.slug, (grams.get(b.slug) ?? 0) + (line.quantity / (3 + (recipe.yield_athlete_meals ?? 1))) * parts);
    }
  };
  const isEarly = (date: IsoDate, slot: MealSlot) => date <= wed || (date === addDays(wed, 1) && slot === "dejeuner");
  for (const m of meals) add(m.recipe, m.slot === "diner" || isoWeekday(m.date) >= 6 ? 4 : 1, isEarly(m.date, m.slot));
  // Boîtes à venir : un plat servi au dîner sert encore ses boîtes (rendement), le lendemain au plus tôt.
  for (const recipe of new Map(meals.map((m) => [m.recipe.id, m.recipe])).values()) {
    const own = meals.filter((m) => m.recipe.id === recipe.id);
    const dinner = own.filter((m) => m.slot === "diner").map((m) => m.date).sort()[0];
    if (!dinner) continue;
    const boxes = Math.max(0, (recipe.yield_athlete_meals ?? 1) - 1 - own.filter((m) => m.slot === "dejeuner").length);
    if (boxes > 0) add(recipe, boxes, isEarly(addDays(dinner, 1), "dejeuner"));
  }
  return dishes.map((d) => (d.kind === "base" ? withCookingRounds(d, (grams.get(d.slug) ?? 0) * BASE_ESTIMATE_MARGIN) : d));
}

/** Plat cuisiné pendant le batch (une seule préparation pour tous ses repas de la semaine). */
const cookedInBatch = (r: MenuRecipe): r is MenuRecipe & BatchRecipe =>
  r.batch_cooking === true && r.appliance !== undefined && r.prep_active_min !== undefined && r.temps_cuisson_autonome_min !== undefined;

const isMain = (slot: MealSlot) => slot === "dejeuner" || slot === "diner";

/** Bases du batch utilisées par un plat (slugs). */
const basesUsed = (r: MenuRecipe): string[] => [...new Set((r.ingredients ?? []).map((i) => i.base).filter((b): b is string => !!b))];

/**
 * Plat d'assemblage : finition rapide (hors batch) d'une ou plusieurs bases préparées au batch.
 * Se finit le soir même (dîner) ou la veille au soir (boîte bureau du lendemain).
 */
export const isAssembly = (r: MenuRecipe): boolean => r.kind !== "base" && r.batch_cooking === false && basesUsed(r).length > 0;

/**
 * Minutes de cuisine qu'un plat demande le soir où il est préparé : cuisson du jour ou finition
 * d'un assemblage = travail + cuisson, ou l'accompagnement quand il cuit plus longtemps ; plat du batch (à réchauffer) : 0.
 */
export const eveningWorkMin = (r: Pick<MenuRecipe, "batch_cooking" | "prep_active_min" | "temps_cuisson_autonome_min" | "extra_tasks">): number =>
  r.batch_cooking !== false ? 0 : Math.max(0, ...[r, ...(r.extra_tasks ?? [])].map((t) => (t.prep_active_min ?? 0) + (t.temps_cuisson_autonome_min ?? 0)));

/** Poser un plat d'assemblage dans la boîte du bureau, la veille au soir : tout est déjà cuit, rien à réchauffer. */
export const BOX_ASSEMBLY_MIN = 3;

/** Féculent Lego à cuire pour un déjeuner / dîner de cette recette (`null` : plat complet). */
const starchOf = (r: MenuRecipe): Starch | null => (r.starch_included ? null : (r.lego?.starch_options[0] ?? "riz_basmati"));

/** Finition express d'un dîner (min) : possible même un soir sans temps libre avant le dîner. */
export const DINNER_FINISH_MIN = 10;

/** Minutes de préparation possibles avant le dîner (`Infinity` : pas de contrôle). */
export function dinnerReadyMin(day: Pick<MenuDay, "eveningFreeMin" | "reheatOnly">): number {
  if (day.reheatOnly) return 0;
  return day.eveningFreeMin === undefined ? Infinity : Math.max(DINNER_FINISH_MIN, day.eveningFreeMin);
}

/** Travail ajouté au batch regroupé par paliers de 10 min : en dessous, les autres critères priment. */
export const BATCH_ADDED_STEP_MIN = 10;
/**
 * Une base sert plusieurs plats : dans le classement, son travail est réparti sur les plats du
 * catalogue qui l'utilisent (au plus 3), pour que le premier plat d'assemblage de la semaine ne paie
 * pas seul les bases que les suivants réutiliseront. L'objectif du batch, lui, compte tout.
 */
export const BASE_SHARE_MAX = 3;

/** Objectif de travail du batch transmis au générateur. */
export interface BatchBudget {
  maxWorkMin: number;
  /**
   * Mini-batch du mercredi possible cette semaine : le surplus des bases qu'il peut cuire (protéines et
   * légumes à cuisson courte) n'est pas compté comme une cuisson de plus au batch du dimanche.
   */
  midweek?: boolean;
}

/** Petit-déjeuner / collation sans réglage : au plus 3 fois par semaine (variété), ou le rendement. */
export const DEFAULT_SMALL_MEAL_WEEKLY_MAX = 3;
/** Petit-déjeuner / collation : écart à la cible de glucides regroupé par paliers (g) avant de départager par la variété. */
const SMALL_MEAL_GAP_STEP_G = 15;

/** Répartition des glucides HORS féculents Lego entre les prises (petit-déjeuner et collation portent l'écart entre couleurs). */
export const CARB_SHARE: Record<MealSlot, number> = { petit_dejeuner: 0.45, dejeuner: 0.15, collation: 0.25, diner: 0.15 };
/** Écart à la cible regroupé par paliers de 15 g : en dessous, la variété prime. */
export const CARB_GAP_STEP_G = 15;

/**
 * Cibles de glucides par prise à partir de la fourchette d'assiette du jour et des pesées Lego
 * (grammes cuits) : le milieu de la fourchette, moins les glucides Lego, réparti entre les prises.
 */
export function slotCarbTargets(
  plateCarbsG: readonly [number, number],
  starchCookedG: { dejeuner: number; diner: number },
  cookedCarbRatio: number,
): NonNullable<MenuDay["carbs"]> {
  const lego: Record<MealSlot, number> = {
    petit_dejeuner: 0, collation: 0,
    dejeuner: Math.round(starchCookedG.dejeuner * cookedCarbRatio), diner: Math.round(starchCookedG.diner * cookedCarbRatio),
  };
  const free = Math.max(0, (plateCarbsG[0] + plateCarbsG[1]) / 2 - lego.dejeuner - lego.diner);
  const target = Object.fromEntries(MEAL_SLOTS.map((s) => [s, Math.round(free * CARB_SHARE[s] + lego[s])])) as Record<MealSlot, number>;
  return { target, lego };
}

/** Palier d'écart entre les glucides qu'apporte la recette sur ce créneau et la cible de la prise (0 = dans la cible). */
function carbGap(recipe: MenuRecipe, day: MenuDay, slot: MealSlot): number {
  const carbs = recipe.macros_athlete.carbs_g;
  if (!day.carbs || carbs === undefined) return 0;
  const brought = carbs + (recipe.starch_included ? 0 : day.carbs.lego[slot]);
  return Math.round(Math.abs(brought - day.carbs.target[slot]) / CARB_GAP_STEP_G);
}

/**
 * Répétitions (contraintes dures, jamais relâchées) : une recette sert au plus UNE préparation par
 * semaine (≤ `yield_athlete_meals` repas, ex. dîner + boîte du lendemain) et jamais deux fois le même
 * jour. Un catalogue trop petit laisse des créneaux vides (signalés) plutôt que de répéter un plat.
 */
export function weekUseCap(r: Pick<MenuRecipe, "yield_athlete_meals" | "weekly_max">, slot?: MealSlot): number {
  const y = Math.max(1, r.yield_athlete_meals ?? 1);
  // Déjeuner / dîner : une seule cuisson (rendement). Petit-déjeuner / collation : assemblés à la minute,
  // on peut en refaire dans la semaine, dans la limite du maximum hebdomadaire.
  if (slot === "petit_dejeuner" || slot === "collation") return r.weekly_max ?? Math.max(y, DEFAULT_SMALL_MEAL_WEEKLY_MAX);
  return Math.min(y, MAIN_DISH_WEEK_MAX);
}

/**
 * Diversité (Athlète, 12 décembre 2026 : « pas assez de diversité de plats […] pour pas manger 3 fois les mêmes
 * repas dans la semaine ») : un même plat sert au plus 2 déjeuners / dîners par semaine, quel que soit son rendement.
 */
export const MAIN_DISH_WEEK_MAX = 2;

/**
 * Boîte bureau : rien ne se cuisine au bureau. Le déjeuner d'un jour Bureau est toujours une boîte
 * déjà prête : un plat du batch, ou le reste du dîner de la veille (contrainte dure, jamais relâchée).
 * Recette sans indication de cuisson (`batch_cooking` absent) : pas de contrôle.
 */
export function officeBoxReady(recipe: MenuRecipe, day: Pick<MenuDay, "date" | "isOffice">, slot: MealSlot, usages: readonly Usage[]): boolean {
  // Plat d'assemblage : boîte finie la veille au soir à partir des bases du batch.
  if (!officeLunch(day, slot) || recipe.batch_cooking !== false || isAssembly(recipe)) return true;
  return leftoverPartner(recipe.id, day.date, slot, usages);
}

/** Le créneau est-il une boîte bureau (déjeuner d'un jour Bureau) ? */
export const officeLunch = (day: Pick<MenuDay, "isOffice">, slot: MealSlot) => day.isOffice && slot === "dejeuner";

/** Repas de la semaine servis par un plat (hors créneau courant). */
const weekMainUses = (recipeId: number, date: IsoDate, slot: MealSlot, usages: readonly Usage[]) => {
  const from = weekStart(date);
  return usages.filter((u) => u.recipeId === recipeId && isMain(u.slot) && u.date >= from && u.date <= addDays(from, 6) && !(u.date === date && u.slot === slot)).length;
};

/**
 * La recette peut-elle encore être placée sur ce créneau (plafond hebdomadaire, même jour) ?
 * `extraBox` : le créneau est une boîte bureau → un plat du batch peut fournir UNE portion en plus de
 * son rendement (on agrandit la préparation) plutôt que de laisser le déjeuner sans boîte.
 */
function repetitionAllowed(recipe: MenuRecipe, date: IsoDate, slot: MealSlot, usages: readonly Usage[], extraBox = false): boolean {
  const from = weekStart(date);
  const to = addDays(from, 6);
  const others = usages.filter((u) => u.recipeId === recipe.id && !(u.date === date && u.slot === slot));
  if (others.some((u) => u.date === date)) return false;
  const inWeek = others.filter((u) => u.date >= from && u.date <= to);
  // La portion en plus ne fait jamais passer un plat au-delà de 2 repas dans la semaine (diversité).
  const extra = extraBox && isMain(slot) && cookedInBatch(recipe) ? Math.max(0, Math.min(OFFICE_EXTRA_BOX, MAIN_DISH_WEEK_MAX - weekUseCap(recipe, slot))) : 0;
  if (inWeek.length >= weekUseCap(recipe, slot) + extra) return false;
  if (slot !== "dejeuner" && slot !== "diner") return true;
  // Plat du batch : tout est cuit le même jour → un seul dîner, et les autres repas (boîtes) n'importe
  // quel autre jour de la semaine, dans la limite du rendement et de la conservation (`hardCandidates`).
  if (cookedInBatch(recipe)) return slot !== "diner" || !inWeek.some((u) => u.slot === "diner");
  // Plat d'assemblage : bases cuites au batch, chaque boîte se finit la veille au soir → comme un plat
  // du batch, un seul dîner et des boîtes n'importe quel autre jour (fraîcheur portée par les bases).
  if (isAssembly(recipe)) return slot !== "diner" || !inWeek.some((u) => u.slot === "diner");
  // Cuisson du jour : UNE cuisson par semaine. Un seul dîner ; les autres repas sont des déjeuners
  // de restes dans les jours qui suivent ce dîner (au plus rendement − 1 jours après), ex. la boîte bureau.
  const main = inWeek.filter((u) => u.slot === "dejeuner" || u.slot === "diner");
  const reach = weekUseCap(recipe) - 1;
  const leftoverOf = (dinner: IsoDate, lunch: IsoDate) => lunch > dinner && lunch <= addDays(dinner, reach);
  if (slot === "diner") return main.every((u) => u.slot === "dejeuner" && leftoverOf(date, u.date));
  const dinner = main.find((u) => u.slot === "diner");
  // Sans dîner : une cuisson du jour n'est pas resservie à un autre déjeuner (un reste suit le dîner où le plat est cuisiné).
  return dinner ? leftoverOf(dinner.date, date) : main.length === 0;
}

/** Plats complets hors-Lego (féculent inclus) : au plus 2 créneaux par semaine (contrainte dure). */
export const STARCH_INCLUDED_WEEK_MAX = 2;

/** Le plafond hebdomadaire des plats complets est-il atteint par les AUTRES créneaux de la semaine ? */
function starchIncludedCapReached(date: IsoDate, slot: MealSlot, usages: readonly Usage[], byId: ReadonlyMap<number, MenuRecipe>, veg = false): boolean {
  const from = weekStart(date);
  const to = addDays(from, 6);
  const n = usages.filter(
    (u) =>
      (u.slot === "dejeuner" || u.slot === "diner") &&
      u.date >= from && u.date <= to && !(u.date === date && u.slot === slot) && byId.get(u.recipeId)?.starch_included &&
      // Plats complets végétariens (la légumineuse est le féculent) : comptés à part, 2 créneaux eux aussi.
      (byId.get(u.recipeId)?.protein_main === "oeuf") === veg,
  ).length;
  return n >= STARCH_INCLUDED_WEEK_MAX;
}

/** Contexte d'un jour pour le générateur (issu du plan du jour : couleurs, J-1, Bureau, présence conjoint). */
export interface MenuDay {
  date: IsoDate;
  /** Vacances : aucun repas à planifier. */
  vacation?: boolean;
  /** Semaine sans batch (retour de vacances) : seulement des plats cuisinés le jour même. */
  noBatch?: boolean;
  /** Jour du retour : ses plats viennent des courses du matin, rien n'a pu décongeler la veille. */
  justBack?: boolean;
  isOffice: boolean;
  /** Couleur applicable à chaque créneau (dîner = couleur anticipée J-1). */
  colors: Record<MealSlot, DayColor>;
  /** Créneaux « lipides allégés » (avant grosse séance en Jour Rouge, dîner J-1). */
  lowFat?: Partial<Record<MealSlot, boolean>>;
  /** Le conjoint (allergique aux œufs, quelle que soit la cuisson) partage ce repas. */
  partnerPresent?: Partial<Record<MealSlot, boolean>>;
  /**
   * Cible de glucides par prise (recette + féculents Lego) et glucides Lego du créneau : le classement
   * préfère les recettes qui rapprochent la journée de sa cible d'assiette (voir `slotCarbTargets`).
   */
  carbs?: { target: Record<MealSlot, number>; lego: Record<MealSlot, number> };
  /**
   * Jours écoulés depuis le batch (lundi = 1 pour un batch le dimanche) : un plat du batch n'est servi
   * que dans sa durée de conservation. Absent : pas de contrôle.
   */
  batchAgeDays?: number;
  /** Jour où l'on cuisine volontiers à la minute (week-end) : cuisson du jour préférée au batch. */
  cookFresh?: boolean;
  /**
   * Temps de cuisine du soir de ce jour (minutes, voir `evening.ts`) : dîner du jour + boîte bureau
   * du lendemain à assembler. Absent : pas de contrôle.
   */
  eveningMin?: number;
  /**
   * Minutes réellement libres AVANT le dîner (au moins un adulte à la maison). Le dîner doit être prêt à
   * l'heure : sa préparation tient dans ce temps (une finition ≤ `DINNER_FINISH_MIN` reste toujours
   * possible, le dîner glisse d'autant) ; le minimum garanti du soir sert à la boîte, après le dîner.
   * Absent : pas de contrôle.
   */
  eveningFreeMin?: number;
  /** Soir sans cuisine (activités) : le dîner est prêt à réchauffer (0 min de préparation avant le dîner). */
  reheatOnly?: boolean;
  /** Temps de cuisine de la veille au soir (boîte bureau d'un plat d'assemblage). Absent : pas de contrôle (ex. lundi : veille = batch). */
  prevEveningMin?: number;
  /** Le lendemain est un jour Bureau : sa boîte (plat d'assemblage) s'assemble ce soir. */
  nextDayOffice?: boolean;
  /** Cadre Riché : séance dure (VO2max, Jour Rouge, compétition) dans les 24 h → digestion douce (titre de la séance). */
  preEffort?: Partial<Record<MealSlot, string>>;
  /** Cadre Riché : compétition dans les 48 h → sans gluten, caséine de vache ni pommes de terre. */
  raceSoon?: Partial<Record<MealSlot, string>>;
  /** Déplacement : seul le dîner familial (à la maison) est planifié… */
  travel?: boolean;
  /** …et le déjeuner familial les jours où les enfants déjeunent à la maison. */
  familyLunch?: boolean;
  /**
   * Portions de viande des présents par repas, en assiettes Athlète (Réglages → Foyer) : viande prise sur
   * les achats « J'ai acheté ». Absent : Athlète + conjoint s'il est là + enfants le soir (`defaultMeatPlates`).
   */
  meatPlates?: Partial<Record<MealSlot, number>>;
  /** Plats écartés à chaque repas : « semaine sans… », ou « sans » des invités (`without.ts`). */
  avoid?: Partial<Record<MealSlot, ReadonlySet<number>>>;
  /** « Semaine pas chère » : à temps de cuisine tenu, les plats les moins chers d'abord (`mealCost.ts`). */
  cheap?: boolean;
}

/**
 * Achats de la semaine (« J'ai acheté ») : grammes crus par morceau. Les plats qui les utilisent passent
 * devant tant qu'il en reste (voir `rankCandidates`).
 */
export interface MenuStock {
  grams: ReadonlyMap<CutId, number>;
  /** Jour d'achat par morceau : les repas d'avant ne le consomment pas. */
  from?: ReadonlyMap<CutId, IsoDate>;
  /** Portions de viande d'un repas (jours de la semaine). */
  plates: (date: IsoDate, slot: MealSlot) => number;
}

/** Stock du générateur à partir des achats et des jours de la semaine. */
export function menuStock(grams: ReadonlyMap<CutId, number> | undefined, days: readonly MenuDay[], from?: ReadonlyMap<CutId, IsoDate>): MenuStock | undefined {
  if (!grams || grams.size === 0) return undefined;
  const byDate = new Map(days.map((d) => [d.date, d]));
  return {
    grams,
    ...(from ? { from } : {}),
    plates: (date, slot) => {
      const d = byDate.get(date);
      return d?.meatPlates?.[slot] ?? defaultMeatPlates(slot, d?.partnerPresent?.[slot] ?? true);
    },
  };
}

export interface MenuHistoryEntry {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
}

/**
 * Contraintes souples relâchées pour remplir un créneau (dans cet ordre, jamais couleur / bureau /
 * allergie / allègement) : repères Riché (digestion douce avant une séance dure, approche d'une
 * compétition), surplus lipides, anti-répétition, alternance.
 */
export type Relaxation = "digestion_avant_effort" | "approche_course" | "surplus_lipides" | "anti_repetition_14j" | "alternance_proteines" | "viande_rouge_2x" | "charcuterie_1x" | "poisson_1x" | "dinde_2x" | "riz_3x";

const RICHE_RELAXATIONS: readonly Relaxation[] = ["digestion_avant_effort", "approche_course"];

/** Profils Riché des recettes (les plats d'assemblage héritent de leurs bases), calculés à la demande. */
function richeProfiler(recipes: readonly MenuRecipe[]): (r: MenuRecipe) => RicheProfile {
  const bases = new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const cache = new Map<number, RicheProfile>();
  return (r) => {
    let p = cache.get(r.id);
    if (!p) cache.set(r.id, (p = richeProfile(r, bases)));
    return p;
  };
}

/** Repères Riché non respectés par la recette sur ce créneau. */
function richeRelaxations(profile: RicheProfile, day: Pick<MenuDay, "preEffort" | "raceSoon">, slot: MealSlot): Relaxation[] {
  const out: Relaxation[] = [];
  if (day.preEffort?.[slot] && profile.digestion !== "douce") out.push("digestion_avant_effort");
  if (day.raceSoon?.[slot] && raceIssues(profile).length > 0) out.push("approche_course");
  return out;
}

export interface MenuPick {
  recipeId: number | null;
  relaxed: Relaxation[];
  /** Choisi à la main (« Choisir un plat précis ») : conservé à la régénération s'il reste compatible. */
  manual?: boolean;
}

export type WeekMenu = Record<IsoDate, Record<MealSlot, MenuPick>>;

export const ANTI_REPEAT_DAYS = 14;
/**
 * Variété d'une semaine à l'autre (Athlète, 21 décembre 2026) : à temps de cuisine tenu, un déjeuner / dîner servi il y a
 * moins de 4 semaines passe après les autres (préférence ; l'anti-répétition de 14 jours reste signalée par son badge).
 */
export const FRESH_AFTER_DAYS = 28;
/** Rotation du catalogue : l'historique regardé pour préférer le plat servi il y a le plus longtemps (semaines). */
export const ROTATION_WEEKS = 8;
/** Équilibre des familles de protéines : au-delà de 3 plats différents de la même famille dans la semaine, les autres familles passent devant. */
export const FAMILY_WEEK_SOFT_MAX = 3;
/**
 * Sources de protéines (demande de l'Athlète, décembre 2026) : viande rouge (bœuf ET porc) au plus
 * 3 repas principaux par semaine (2 jusqu'au 12 décembre 2026 ; relevé pour la leucine, ≈ 370 g cuits par
 * semaine, dans le repère WCRF de 350 à 500 g) ; viande transformée (jambon) au plus 1.
 * L'identifiant de l'écart (`viande_rouge_2x`) garde son nom d'origine.
 */
export const RED_MEAT_WEEK_MAX = 3;
export const PROCESSED_MEAT_WEEK_MAX = 1;
/**
 * Poisson blanc en sauce : « de temps en temps », au plus 1 repas principal par semaine, et seulement sur un
 * repas partagé avec le conjoint (contrainte dure dans `hardCandidates`).
 */
export const FISH_WEEK_MAX = 1;
export const isFish = (r: Pick<MenuRecipe, "protein_main"> | undefined) => r?.protein_main === "poisson";
/**
 * Repas végétariens (œufs + légumineuses + laitages) : le menu en vise 2 par semaine (repère français : des
 * légumes secs au moins 2 fois par semaine), sans jamais forcer un plat aux œufs sur un repas partagé.
 */
export const VEGETARIAN_WEEK_TARGET = 2;
export const isVegetarianMain = (r: Pick<MenuRecipe, "protein_main"> | undefined) => r?.protein_main === "oeuf";
export const isRedMeat = (r: Pick<MenuRecipe, "protein_main"> | undefined) => r?.protein_main === "boeuf" || r?.protein_main === "porc";
/** Dinde : « je ne suis pas fan de dinde, je ne veux pas en manger toute la semaine » (Athlète, 11 décembre 2026) : au plus 2 repas principaux par semaine. */
export const TURKEY_WEEK_MAX = 2;
/** Dinde en protéine principale, ou annoncée dans le titre (« Chili doux de dinde aux haricots rouges », protéine « mixte »). */
export const isTurkey = (r: Pick<MenuRecipe, "protein_main" | "title"> | undefined) => r?.protein_main === "dinde" || /\bdinde\b/i.test(r?.title ?? "");
const overCap = (relaxed: readonly Relaxation[]) =>
  relaxed.includes("viande_rouge_2x") || relaxed.includes("charcuterie_1x") || relaxed.includes("poisson_1x") || relaxed.includes("dinde_2x") || relaxed.includes("riz_3x");
export const isProcessedMeat = (r: Pick<MenuRecipe, "protein_main"> | undefined) => r?.protein_main === "jambon";
/**
 * Riz (Athlète, 12 décembre 2026 : « je ne veux pas saturer du riz », après six mois en Amérique latine) : au plus
 * 3 repas principaux par semaine dont le féculent servi est le riz (premier féculent de la fiche), restes compris.
 */
export const RICE_WEEK_MAX = 3;
export const isRiceMeal = (r: Pick<MenuRecipe, "starch_included" | "lego"> | undefined) => !!r && !r.starch_included && r.lego?.starch_options?.[0] === "riz_basmati";
/**
 * Charcuterie de toute la semaine, petits-déjeuners et collations compris (Athlète, 12 décembre 2026 : « en
 * respectant l'OMS ») : jambon et blanc de volaille en tranches sont des viandes transformées (classées cancérogènes
 * par le CIRC / OMS ; repère français : 150 g par semaine au plus). Grammes dans la part de l'Athlète.
 */
export const PROCESSED_MEAT_WEEK_MAX_G = 150;
const PROCESSED_MEAT_RE = /jambon|en tranches|bacon|lardon|saucisse|andouillette|chorizo|knack/i;
export function processedMeatG(r: Pick<MenuRecipe, "ingredients" | "yield_athlete_meals"> & { servings_famille?: number } | undefined): number {
  if (!r?.ingredients) return 0;
  let g = 0;
  for (const i of r.ingredients as readonly { name: string; quantity?: number; unit?: string; scope?: string }[]) {
    if (!PROCESSED_MEAT_RE.test(i.name) || i.unit === "piece" || !i.quantity) continue;
    g += i.scope === "athlete" ? i.quantity / Math.max(1, r.yield_athlete_meals ?? 1) : i.quantity / Math.max(1, r.servings_famille ?? 4);
  }
  return Math.round(g);
}
/** L'alternance des protéines s'applique aux repas principaux (déjeuner → dîner → déjeuner…). */
const ALTERNATION_SLOTS: readonly MealSlot[] = ["dejeuner", "diner"];

/**
 * Contraintes dures : créneau, couleur, boîte bureau, hors fiches SOS, créneau allégé (≤ 12 g de lipides),
 * verrou allergie : en présence du conjoint, jamais de recette « Sans conjoint (autres plats avec œufs) » ;
 * et, à l'inverse, le poisson seulement quand le conjoint est à table.
 */
/** Moules fraîches, achetées avec le reste le samedi : elles se mangent le lundi au plus tard. */
const MUSSELS_UNTIL_DAY = 1;

/**
 * Le plat ne se garde pas jusqu'à ce jour. Batch (frigo ou sous vide) : sa conservation, avec le cadre Riché (viande cuite
 * 3 jours au frigo, 5 sous vide : `keepDays`) ; non renseignée, pas de contrôle, la fiche le signale.
 */
function tooLate(r: MenuRecipe, day: Pick<MenuDay, "batchAgeDays">): boolean {
  if (day.batchAgeDays === undefined) return false;
  if (r.protein_main === "moules") return day.batchAgeDays > MUSSELS_UNTIL_DAY;
  return r.batch_cooking === true && !!r.storage && (keepDays(r) ?? Infinity) < day.batchAgeDays;
}

const fromBatch = (r: MenuRecipe): boolean => r.batch_cooking === true || isAssembly(r);

export function hardCandidates(recipes: readonly MenuRecipe[], day: MenuDay, slot: MealSlot): MenuRecipe[] {
  if (day.vacation) return [];
  // Déplacement : petit-déjeuner, déjeuner et collation pris hors maison → rien à planifier.
  if (day.travel && slot !== "diner" && !(slot === "dejeuner" && day.familyLunch)) return [];
  const officeRequired = day.isOffice && OFFICE_SLOTS.includes(slot);
  const lowFat = day.lowFat?.[slot] === true;
  // Sans information de présence : conjoint supposé présent au déjeuner et au dîner (verrou actif).
  const partner = day.partnerPresent?.[slot] ?? (slot === "dejeuner" || slot === "diner");
  return recipes.filter(
    (r) =>
      !r.is_sos &&
      r.kind !== "base" &&
      !(day.noBatch && fromBatch(r)) &&
      !(day.justBack && isFrozenDish(r)) &&
      // Recette retirée par l'Athlète : plus jamais proposée.
      !isRetired(r) &&
      !day.avoid?.[slot]?.has(r.id) &&
      // « À ne proposer qu'en saison » : hors de ses saisons, la recette n'est pas proposée.
      inSeason(r, day.date) &&
      r.slots.includes(slot) &&
      r.allowed_colors.includes(day.colors[slot]) &&
      (!officeRequired || r.office_friendly) &&
      (!lowFat || r.macros_athlete.fat_g <= FAT_BUDGET.lowFatSlotMax) &&
      (!partner || r.egg_status !== "athlete_seule") &&
      // Le poisson se mange à quatre : jamais sur un repas où le conjoint est absent.
      (partner || !isFish(r)) &&
      !tooLate(r, day),
  );
}

export type Blocked = "allergie" | "sans" | "bureau" | "trop_tard" | "batch";

/**
 * Ce qui empêche un repas d'avoir lieu, même une fois les courses faites ; `null` : il se mange tel quel. La couleur du
 * jour, la saison et les répétitions ne comptent plus là : les féculents s'ajustent, et ce qui est acheté se mange.
 */
export function mealBlocked(r: MenuRecipe, day: MenuDay, slot: MealSlot, usages: readonly Usage[]): Blocked | null {
  if (r.egg_status === "athlete_seule" && (day.partnerPresent?.[slot] ?? isMain(slot))) return "allergie";
  if (day.avoid?.[slot]?.has(r.id)) return "sans";
  // Secours du bureau : acheté sur place, il n'a pas de boîte à préparer.
  if (day.isOffice && OFFICE_SLOTS.includes(slot) && !(r.office_friendly && (r.is_sos || officeBoxReady(r, day, slot, usages)))) return "bureau";
  if (day.noBatch && !r.is_sos && fromBatch(r)) return "batch";
  return tooLate(r, day) ? "trop_tard" : null;
}

/** Surplus lipidique d'un jour : plus d'un repas dense (> 14 g) ou plats au-delà de 60 g (place pour 2 c. à s. d'huile crue). */
function fatSurplus(recipe: MenuRecipe, sameDayOthers: readonly MenuRecipe[]): boolean {
  const total = sameDayOthers.reduce((s, r) => s + r.macros_athlete.fat_g, recipe.macros_athlete.fat_g);
  const dense = recipe.macros_athlete.fat_g > FAT_BUDGET.denseAbove && sameDayOthers.some((r) => r.macros_athlete.fat_g > FAT_BUDGET.denseAbove);
  return dense || total > FAT_BUDGET.dishesCap;
}

interface Usage {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
}

function slotIndex(date: IsoDate, slot: MealSlot): string {
  return `${date}#${MEAL_SLOTS.indexOf(slot)}`;
}

const dayDiff = (a: IsoDate, b: IsoDate) => Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/**
 * Familles de protéines du repas principal précédent et suivant le créneau (alternance).
 * `recipeId` : les repas de cette même recette (restes, boîtes de la même préparation) sont enjambés —
 * on compare avec le premier plat DIFFÉRENT de chaque côté.
 */
function neighbourFamilies(
  usages: readonly Usage[],
  byId: ReadonlyMap<number, MenuRecipe>,
  date: IsoDate,
  slot: MealSlot,
  recipeId?: number,
): { prev: string | null; next: string | null } {
  const here = slotIndex(date, slot);
  const mains = usages
    .filter((u) => ALTERNATION_SLOTS.includes(u.slot) && slotIndex(u.date, u.slot) !== here && u.recipeId !== recipeId)
    .sort((a, b) => slotIndex(a.date, a.slot).localeCompare(slotIndex(b.date, b.slot)));
  const fam = (u: Usage | undefined) => {
    const r = u ? byId.get(u.recipeId) : undefined;
    return r ? PROTEIN_FAMILY[r.protein_main] : null;
  };
  return {
    prev: fam(mains.filter((u) => slotIndex(u.date, u.slot) < here).at(-1)),
    next: fam(mains.find((u) => slotIndex(u.date, u.slot) > here)),
  };
}

/** Contraintes souples non respectées par une recette sur un créneau, compte tenu des autres usages. */
/**
 * Reste du batch : le déjeuner du lendemain reprend le dîner de la veille (ex. boîte bureau), ou
 * l'inverse. Ce n'est ni une répétition ni un écart d'alternance : c'est la préparation qui sert 2 repas.
 */
export function leftoverPartner(recipeId: number, date: IsoDate, slot: MealSlot, usages: readonly Usage[]): boolean {
  if (slot === "dejeuner") return usages.some((u) => u.recipeId === recipeId && u.slot === "diner" && u.date === addDays(date, -1));
  if (slot === "diner") return usages.some((u) => u.recipeId === recipeId && u.slot === "dejeuner" && u.date === addDays(date, 1));
  return false;
}

export function relaxationsFor(
  recipe: MenuRecipe,
  date: IsoDate,
  slot: MealSlot,
  others: readonly Usage[],
  neighbours: { prev: string | null; next: string | null },
  byId: ReadonlyMap<number, MenuRecipe>,
): { relaxed: Relaxation[]; nearestDays: number } {
  const here = slotIndex(date, slot);
  const sameDay = others
    .filter((u) => u.date === date && u.slot !== slot)
    .map((u) => byId.get(u.recipeId))
    .filter((r): r is MenuRecipe => r !== undefined);
  // Le repas « jumeau » du batch (dîner J / déjeuner J+1) ne compte ni comme répétition ni pour l'alternance.
  const twin = (u: Usage) =>
    u.recipeId === recipe.id &&
    ((slot === "dejeuner" && u.slot === "diner" && u.date === addDays(date, -1)) || (slot === "diner" && u.slot === "dejeuner" && u.date === addDays(date, 1)));
  // Petit-déjeuner / collation : les autres repas de la MÊME semaine viennent de la même fournée (ex. muffins).
  // Plat du batch ou d'assemblage : ses autres déjeuners / dîners de la semaine viennent de la même préparation (mêmes bases).
  const from = weekStart(date);
  const sameBatch = (u: Usage) =>
    u.date >= from && u.date <= addDays(from, 6) && (isMain(slot) ? (cookedInBatch(recipe) || isAssembly(recipe)) && isMain(u.slot) : u.slot === slot);
  let nearest = Infinity;
  for (const u of others)
    if (u.recipeId === recipe.id && slotIndex(u.date, u.slot) !== here && !twin(u) && !sameBatch(u)) nearest = Math.min(nearest, dayDiff(u.date, date));
  const family = PROTEIN_FAMILY[recipe.protein_main];
  // Un reste n'excuse pas la monotonie : poulet lundi soir + mardi midi, puis un AUTRE poulet mardi soir = écart.
  const clash = ALTERNATION_SLOTS.includes(slot) && family !== "mixte" && (family === neighbours.prev || family === neighbours.next);
  const relaxed: Relaxation[] = [];
  if (fatSurplus(recipe, sameDay)) relaxed.push("surplus_lipides");
  if (nearest < ANTI_REPEAT_DAYS) relaxed.push("anti_repetition_14j");
  if (clash) relaxed.push("alternance_proteines");
  // Viande rouge : ce repas serait le 3e (ou plus) de la semaine, restes compris ; charcuterie : le 2e.
  const weekCount = (is: (r: MenuRecipe | undefined) => boolean) =>
    others.filter((u) => isMain(u.slot) && u.date >= from && u.date <= addDays(from, 6) && !(u.date === date && u.slot === slot) && is(byId.get(u.recipeId))).length;
  if (isMain(slot) && isRedMeat(recipe) && weekCount(isRedMeat) >= RED_MEAT_WEEK_MAX) relaxed.push("viande_rouge_2x");
  if (isMain(slot) && isProcessedMeat(recipe) && weekCount(isProcessedMeat) >= PROCESSED_MEAT_WEEK_MAX) relaxed.push("charcuterie_1x");
  // Charcuterie en grammes sur tous les créneaux : ce repas ferait dépasser 150 g dans la semaine.
  const pm = processedMeatG(recipe);
  if (pm > 0 && !relaxed.includes("charcuterie_1x")) {
    const week = others
      .filter((u) => u.date >= from && u.date <= addDays(from, 6) && !(u.date === date && u.slot === slot))
      .reduce((n, u) => n + processedMeatG(byId.get(u.recipeId)), 0);
    if (week + pm > PROCESSED_MEAT_WEEK_MAX_G) relaxed.push("charcuterie_1x");
  }
  if (isMain(slot) && isFish(recipe) && weekCount(isFish) >= FISH_WEEK_MAX) relaxed.push("poisson_1x");
  if (isMain(slot) && isRiceMeal(recipe) && weekCount(isRiceMeal) >= RICE_WEEK_MAX) relaxed.push("riz_3x");
  if (isMain(slot) && isTurkey(recipe) && weekCount(isTurkey) >= TURKEY_WEEK_MAX) relaxed.push("dinde_2x");
  return { relaxed, nearestDays: nearest };
}

/**
 * Classement déterministe des candidats d'un créneau, en tenant compte des usages avant ET après :
 * 1. pas servi à moins de 14 j, 2. alternance avec les repas principaux voisins,
 * 3. servi le plus loin possible, 4. départage par hash(semaine, jour, créneau, recette).
 */
export function rankCandidates(input: {
  recipes: readonly MenuRecipe[];
  day: MenuDay;
  slot: MealSlot;
  usages: readonly Usage[];
  seed: string;
  /** Objectif de travail du batch : absent, le classement ignore la charge du batch. */
  batch?: BatchBudget;
  /** Semaine trop chargée : le travail ajouté au batch passe avant l'alternance et la rotation. */
  frugal?: boolean;
  /** Achats de la semaine (« J'ai acheté ») : les plats qui les utilisent passent devant. */
  stock?: MenuStock;
}): { recipe: MenuRecipe; relaxed: Relaxation[] }[] {
  const { day, slot } = input;
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  // Batch déjà engagé par les autres créneaux de la semaine : plats à cuire + féculents Lego.
  const weekFrom = weekStart(day.date);
  const dishes: (MenuRecipe & BatchRecipe)[] = [];
  // Repas de la semaine (hors créneau courant) : quantités prises sur les bases → cuissons supplémentaires.
  const plates: BaseMeal[] = [];
  const starches: Starch[] = [];
  // Bases du batch (une cuisson par base pour la semaine, quel que soit le nombre de plats qui l'utilisent).
  const baseBySlug = new Map(input.recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const baseShare = new Map(
    [...baseBySlug.keys()].map((b) => [b, Math.max(1, Math.min(BASE_SHARE_MAX, input.recipes.filter((r) => r.kind !== "base" && basesUsed(r).includes(b)).length))]),
  );
  const newBatchWork = (r: MenuRecipe): (MenuRecipe & BatchRecipe)[] =>
    [r, ...basesUsed(r).map((b) => baseBySlug.get(b))].filter(
      (x): x is MenuRecipe & BatchRecipe => !!x && cookedInBatch(x) && !dishes.some((d) => d.id === x.id),
    ).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  if (input.batch)
    for (const u of input.usages) {
      if (u.date < weekFrom || u.date > addDays(weekFrom, 6) || (u.date === day.date && u.slot === slot)) continue;
      const r = byId.get(u.recipeId);
      if (!r) continue;
      const st = isMain(u.slot) ? starchOf(r) : null;
      if (st && !starches.includes(st)) starches.push(st);
      dishes.push(...newBatchWork(r));
      if (isMain(u.slot) && basesUsed(r).length > 0) plates.push({ recipe: r, date: u.date, slot: u.slot });
    }
  /**
   * Minutes de cuisine du soir dépassées par la recette (0 = tient) : un dîner se prépare le soir
   * même, la boîte bureau d'un plat d'assemblage la veille au soir. Le même soir porte aussi l'autre
   * préparation déjà prévue (boîte du lendemain, ou dîner de la veille) ; un reste ne coûte rien.
   */
  const recipeAt = (date: IsoDate, s: MealSlot) => {
    const u = input.usages.find((x) => x.date === date && x.slot === s);
    return u ? byId.get(u.recipeId) : undefined;
  };
  const boxWork = (dinner: MenuRecipe | undefined, lunch: MenuRecipe | undefined, office: boolean) =>
    office && lunch && isAssembly(lunch) && lunch.id !== dinner?.id ? eveningWorkMin(lunch) : 0;
  const eveningOver = (r: MenuRecipe, leftover: boolean): number => {
    if (slot === "diner" && day.eveningMin !== undefined) {
      if (leftover) return 0;
      const next = addDays(day.date, 1);
      const box = boxWork(r, recipeAt(next, "dejeuner"), day.nextDayOffice ?? false);
      // Dîner prêt à l'heure : sa préparation tient dans le temps libre avant le dîner (finition express toujours possible).
      const before = dinnerReadyMin(day);
      return Math.max(0, eveningWorkMin(r) + box - day.eveningMin, eveningWorkMin(r) - before);
    }
    if (officeLunch(day, slot) && isAssembly(r) && !leftover && day.prevEveningMin !== undefined) {
      const dinner = recipeAt(addDays(day.date, -1), "diner");
      const dinnerWork = dinner && !leftoverPartner(dinner.id, addDays(day.date, -1), "diner", input.usages) ? eveningWorkMin(dinner) : 0;
      return Math.max(0, eveningWorkMin(r) + dinnerWork - day.prevEveningMin);
    }
    return 0;
  };
  /**
   * Effort demandé par la recette sur ce créneau (0 = le mieux) :
   * - plat déjà dans le batch de la semaine, ou reste : 0 ;
   * - nouveau plat du batch qui tient dans l'objectif : 0 en semaine, 1 le week-end ;
   * - cuisson du jour : 0 le week-end, 1 en semaine (jamais pour une boîte bureau : `officeBoxReady`) ;
   * - portion en plus d'un plat du batch pour une boîte bureau (au-delà du rendement) : 2 ;
   * - plat d'assemblage (finition d'une base du batch) qui tient dans le soir : 0 ;
   * - ce qui ferait dépasser l'objectif du batch (plat, base ou féculent en plus) ou le temps de
   *   cuisine du soir : 3, en dernier recours.
   * `addedMin` : minutes de travail que la recette ajoute au batch (plat, bases, féculent Lego pas encore prévus).
   */
  const basePlain = input.batch ? batchLoad(dishes, starches).activeMin : 0;
  const base = input.batch ? batchLoad(withBaseRounds(dishes, plates, input.batch.midweek), starches).activeMin : 0;
  const effortOf = (r: MenuRecipe, leftover: boolean, extraBox: boolean): { effort: number; addedMin: number; over: number } => {
    const budget = input.batch;
    if (extraBox) return { effort: 2, addedMin: 0, over: 0 };
    // Un reste ne coûte rien, sauf la part de base en plus d'un plat d'assemblage (cuisson de plus au-delà d'une fournée).
    if (leftover && !(isMain(slot) && basesUsed(r).length > 0)) return { effort: 0, addedMin: 0, over: 0 };
    // Dépassement (minutes) du temps du soir, puis de l'objectif du batch : en dernier recours, le plus petit d'abord.
    const eveningOverMin = eveningOver(r, leftover);
    const overEvening = eveningOverMin > 0;
    if (!budget || r.batch_cooking === undefined) return { effort: overEvening ? 3 : 0, addedMin: 0, over: eveningOverMin };
    const main = isMain(slot);
    const st = main ? starchOf(r) : null;
    const withStarch = st && !starches.includes(st) ? [...starches, st] : starches;
    const inBatch = cookedInBatch(r);
    const assembly = isAssembly(r);
    const extra = newBatchWork(r);
    const ready = inBatch || assembly ? 0 : !main || day.cookFresh ? 0 : 1;
    // Plat sans base : aucune quantité de base en plus.
    const moreBase = main && basesUsed(r).length > 0;
    if (extra.length === 0 && withStarch === starches && !moreBase) return { effort: overEvening ? 3 : ready, addedMin: 0, over: eveningOverMin };
    const load = batchLoad(withBaseRounds([...dishes, ...extra], moreBase ? [...plates, { recipe: r, date: day.date, slot }] : plates, budget.midweek), withStarch);
    // Travail ajouté, part des bases partagée avec les autres plats qui les utilisent (classement seulement).
    const shared = extra
      .filter((x) => x.kind === "base")
      .reduce((t, b) => t + (batchLoad([...dishes, b], starches).activeMin - basePlain) * (1 - 1 / (baseShare.get(b.slug) ?? 1)), 0);
    const addedMin = Math.max(0, load.activeMin - base - shared);
    if (!batchFits(load, budget.maxWorkMin) || overEvening)
      return { effort: 3, addedMin, over: eveningOverMin + Math.max(0, load.activeMin - budget.maxWorkMin, load.launchedMin - budget.maxWorkMin) };
    if (inBatch) return { effort: main && day.cookFresh ? 1 : 0, addedMin, over: 0 };
    return { effort: ready, addedMin, over: 0 };
  };
  const current = slotIndex(day.date, slot);
  // Plats différents déjà prévus dans la semaine, par famille de protéines (équilibre des familles).
  const weekTo = addDays(weekFrom, 6);
  const familyDishes = new Map<string, Set<number>>();
  for (const u of input.usages) {
    if (!isMain(u.slot) || u.date < weekFrom || u.date > weekTo || (u.date === day.date && u.slot === slot)) continue;
    const r = byId.get(u.recipeId);
    if (!r) continue;
    const f = PROTEIN_FAMILY[r.protein_main];
    familyDishes.set(f, (familyDishes.get(f) ?? new Set<number>()).add(r.id));
  }
  const familyOver = (r: MenuRecipe): number => {
    const f = PROTEIN_FAMILY[r.protein_main];
    if (!isMain(slot) || f === "mixte") return 0;
    const others = [...(familyDishes.get(f) ?? [])].filter((id) => id !== r.id).length;
    return Math.max(0, others + 1 - FAMILY_WEEK_SOFT_MAX);
  };
  // Achats de la semaine : viande déjà prise par les autres repas principaux, par morceau.
  const stockUsed = new Map<string, number>();
  if (input.stock)
    for (const u of input.usages) {
      if (!isMain(u.slot) || u.date < weekFrom || u.date > weekTo || (u.date === day.date && u.slot === slot)) continue;
      const r = byId.get(u.recipeId);
      for (const cut of recipeCuts(r, baseBySlug))
        if (r && u.date >= (input.stock.from?.get(cut.id) ?? "")) stockUsed.set(cut.id, (stockUsed.get(cut.id) ?? 0) + mealMeatG(r, input.stock.plates(u.date, u.slot), baseBySlug, cut.id));
    }
  /** Le plat utilise un achat dont il reste au moins la moitié de ce que le repas en demande. */
  const fromStock = (r: MenuRecipe): boolean => {
    if (!input.stock || !isMain(slot)) return false;
    const stock = input.stock;
    return recipeCuts(r, baseBySlug).some((cut) => {
      if (day.date < (stock.from?.get(cut.id) ?? "")) return false;
      const left = (stock.grams.get(cut.id) ?? 0) - (stockUsed.get(cut.id) ?? 0);
      return left > 0 && left >= STOCK_MIN_SHARE * mealMeatG(r, stock.plates(day.date, slot), baseBySlug, cut.id);
    });
  };
  // Produit acheté en cours de semaine : ses plats sont gardés pour après l'achat (sinon le plat, servi avant,
  // aurait atteint son plafond de la semaine et l'achat resterait au congélateur).
  const reserved = (r: MenuRecipe): boolean =>
    recipeCuts(r, baseBySlug).some((cut) => {
      const from = input.stock?.from?.get(cut.id);
      return !!from && (input.stock?.grams.get(cut.id) ?? 0) > 0 && day.date < from;
    });
  // Produits proposés seulement quand on en a acheté (saucisses, andouillettes) : sauf reste d'un plat déjà au menu.
  const boughtOnly = (r: MenuRecipe): boolean => {
    if (reserved(r)) return true;
    return recipeCuts(r, baseBySlug).some((c) => c.onlyWhenBought) && !fromStock(r) &&
      !(isMain(slot) && (leftoverPartner(r.id, day.date, slot, input.usages) || weekMainUses(r.id, day.date, slot, input.usages) > 0));
  };
  // Variété des légumes : plats différents de la semaine par légume principal, et légumes de la semaine d'avant.
  const vegDishes = new Map<string, Set<number>>();
  const vegLastWeek = new Set<string>();
  for (const u of input.usages) {
    if (!isMain(u.slot) || (u.date === day.date && u.slot === slot)) continue;
    const v = mainVegetable(byId.get(u.recipeId), baseBySlug);
    if (!v) continue;
    if (u.date >= weekFrom && u.date <= weekTo) vegDishes.set(v, (vegDishes.get(v) ?? new Set<number>()).add(u.recipeId));
    else if (u.date >= addDays(weekFrom, -7) && u.date < weekFrom) vegLastWeek.add(v);
  }
  /** Plats en trop avec le même légume principal dans la semaine (0 = variété tenue). */
  const vegOver = (r: MenuRecipe): number => {
    const v = isMain(slot) ? mainVegetable(r, baseBySlug) : null;
    if (!v) return 0;
    const others = [...(vegDishes.get(v) ?? [])].filter((id) => id !== r.id).length;
    return Math.max(0, others + 1 - VEGETABLE_WEEK_SOFT_MAX);
  };
  /** Même légume principal que la semaine d'avant (un plat déjà au menu de la semaine ne compte pas). */
  const vegRepeat = (r: MenuRecipe): number => {
    const v = isMain(slot) ? mainVegetable(r, baseBySlug) : null;
    return v && vegLastWeek.has(v) && !vegDishes.get(v)?.has(r.id) ? 1 : 0;
  };
  // Variété des saveurs : plats différents de la semaine par saveur, saveurs de la semaine d'avant, plats à découvrir.
  const flavorDishes = new Map<string, Set<number>>();
  const flavorLastWeek = new Set<string>();
  const discoveries = new Set<number>();
  for (const u of input.usages) {
    if (!isMain(u.slot) || (u.date === day.date && u.slot === slot)) continue;
    const f = flavorOf(byId.get(u.recipeId));
    if (!f) continue;
    if (u.date >= weekFrom && u.date <= weekTo) {
      flavorDishes.set(f.id, (flavorDishes.get(f.id) ?? new Set<number>()).add(u.recipeId));
      if (f.discovery) discoveries.add(u.recipeId);
    } else if (u.date >= addDays(weekFrom, -7) && u.date < weekFrom) flavorLastWeek.add(f.id);
  }
  /** Préférences de saveur : plats en trop de la même saveur, plat à découvrir encore attendu, saveur de la semaine d'avant. */
  const flavorPrefs = (r: MenuRecipe): { flavorOver: number; discoveryNeed: number; flavorRepeat: number } => {
    const f = isMain(slot) ? flavorOf(r) : null;
    if (!f) return { flavorOver: 0, discoveryNeed: 0, flavorRepeat: 0 };
    const others = [...(flavorDishes.get(f.id) ?? [])].filter((id) => id !== r.id).length;
    return {
      flavorOver: Math.max(0, others + 1 - FLAVOR_WEEK_SOFT_MAX),
      discoveryNeed: Number(f.discovery && !discoveries.has(r.id) && discoveries.size < DISCOVERY_WEEK_TARGET),
      flavorRepeat: Number(flavorLastWeek.has(f.id) && !flavorDishes.get(f.id)?.has(r.id)),
    };
  };
  const profileOf = richeProfiler(input.recipes);
  const cappedFor = (veg: boolean) => (slot === "dejeuner" || slot === "diner") && starchIncludedCapReached(day.date, slot, input.usages, byId, veg);
  const cappedBy = { true: cappedFor(true), false: cappedFor(false) };
  const capped = (r: MenuRecipe) => cappedBy[String(r.protein_main === "oeuf") as "true" | "false"];
  return hardCandidates(input.recipes, day, slot)
    // Plat récompense : seulement par le bouton de la récompense gagnée, jamais proposé tout seul.
    .filter((r) => !isTreat(r))
    .filter((r) => !boughtOnly(r) && !(r.starch_included && capped(r)) && repetitionAllowed(r, day.date, slot, input.usages, officeLunch(day, slot)) && officeBoxReady(r, day, slot, input.usages))
    .map((recipe) => {
      const base = relaxationsFor(recipe, day.date, slot, input.usages, neighbourFamilies(input.usages, byId, day.date, slot, recipe.id), byId);
      const profile = profileOf(recipe);
      const riche = richeRelaxations(profile, day, slot);
      const relaxed = [...riche, ...base.relaxed];
      const nearestDays = base.nearestDays;
      // Dîner de réparation (Riché) : viande rouge plutôt le midi.
      const redMeatDinner = slot === "diner" && profile.redMeat;
      // Reste : le repas « jumeau » (dîner J / déjeuner J+1), ou un autre repas d'un plat déjà dans le batch de la semaine.
      const mainUses = isMain(slot) ? weekMainUses(recipe.id, day.date, slot, input.usages) : 0;
      // Portion en plus : le rendement du plat est déjà servi, cette boîte bureau agrandit la préparation.
      const extraBox = isMain(slot) && cookedInBatch(recipe) && mainUses >= weekUseCap(recipe, slot);
      const leftover = !extraBox && (leftoverPartner(recipe.id, day.date, slot, input.usages) || (cookedInBatch(recipe) && mainUses > 0));
      // Réutilisation dans la semaine qui n'est pas un reste du batch : après les recettes fraîches.
      const from = weekStart(day.date);
      const weekUses = input.usages.filter((u) => u.recipeId === recipe.id && u.date >= from && u.date <= addDays(from, 6) && !(u.date === day.date && u.slot === slot)).length;
      const small = slot === "petit_dejeuner" || slot === "collation";
      // Midi / soir : une réutilisation qui n'est pas un reste passe après les recettes fraîches.
      const reused = !small && !leftover && !extraBox && weekUses > 0;
      // Petit-déjeuner / collation : la cible de glucides d'abord, puis la recette la moins servie cette semaine.
      // Viande rouge : les 2 repas de la semaine viennent de préférence du même plat (dîner + boîte) plutôt que
      // de deux plats du batch servis une fois chacun.
      const redNew = isMain(slot) && isRedMeat(recipe) && weekUses === 0 &&
        input.usages.some((u) => isMain(u.slot) && u.date >= from && u.date <= addDays(from, 6) && !(u.date === day.date && u.slot === slot) && u.recipeId !== recipe.id && isRedMeat(byId.get(u.recipeId)));
      // 3e repas de viande rouge de la semaine : le porc (le plus riche en leucine, 8,3 à 8,7 % des protéines) avant le bœuf.
      const beefThird = isMain(slot) && recipe.protein_main === "boeuf" && weekUses === 0 &&
        input.usages.filter((u) => isMain(u.slot) && u.date >= from && u.date <= addDays(from, 6) && !(u.date === day.date && u.slot === slot) && isRedMeat(byId.get(u.recipeId))).length >= RED_MEAT_WEEK_MAX - 1;
      // Végétarien : tant que la semaine n'a aucun repas principal végétarien, un plat végétarien passe devant ; ses
      // restes (dîner + boîtes) amènent la semaine à 2 ou 3 repas végétariens, la cible (`VEGETARIAN_WEEK_TARGET`).
      const vegCount = input.usages.filter((u) => isMain(u.slot) && u.date >= from && u.date <= addDays(from, 6) && !(u.date === day.date && u.slot === slot) && isVegetarianMain(byId.get(u.recipeId))).length;
      const vegNeed = isMain(slot) && isVegetarianMain(recipe) && vegCount === 0;
      return { recipe, stock: fromStock(recipe), relaxed, nearestDays, leftover, reused, redNew, beefThird, vegNeed, riche: riche.length, redMeatDinner, disliked: Number(isDisliked(recipe)), liked: Number(isLiked(recipe)), familyOver: familyOver(recipe), cost: day.cheap && isMain(slot) ? Math.round(plateCost(recipe, baseBySlug) / COST_STEP) : 0, vegOver: vegOver(recipe), vegRepeat: vegRepeat(recipe), ...flavorPrefs(recipe), recent: Number(isMain(slot) && nearestDays < FRESH_AFTER_DAYS), rotation: Math.min(ROTATION_WEEKS, Math.floor(nearestDays / 7)), ...effortOf(recipe, leftover, extraBox), gap: carbGap(recipe, day, slot), small, weekUses: small ? weekUses : 0, tie: fnv1a(`${input.seed}|${current}|${recipe.slug}`) };
    })
    // Viande rouge / charcuterie au-delà du plafond de la semaine : le plat passe après tout plat qui tient dans le temps de cuisine (soir + batch).
    // S'il n'en existe aucun (semaine très chargée), le reste de bœuf redevient possible, signalé sur le menu.
    .map((c, _i, all) => ({ ...c, redOver: overCap(c.relaxed) && all.some((o) => !overCap(o.relaxed) && o.over === 0) }))
    // Achat à utiliser (« J'ai acheté ») : passe devant tant qu'il tient dans le temps de cuisine (soir + batch).
    .map((c) => ({ ...c, bought: c.stock && c.effort < 3 }))
    .sort(
      (a, b) =>
        // Cadre Riché d'abord : digestion douce avant une séance dure, approche d'une compétition.
        Number(a.relaxed.includes("digestion_avant_effort")) - Number(b.relaxed.includes("digestion_avant_effort")) ||
        Number(a.relaxed.includes("approche_course")) - Number(b.relaxed.includes("approche_course")) ||
        Number(a.relaxed.includes("surplus_lipides")) - Number(b.relaxed.includes("surplus_lipides")) ||
        // Viande déjà achetée (promo du boucher, courses du conjoint) : avant les plafonds de viande rouge / charcuterie
        // (signalés par leur badge) et avant toute autre préférence, tant que le plat tient dans le temps de cuisine.
        Number(b.bought) - Number(a.bought) ||
        // « Semaine pas chère » : un plat cher (crevettes, bœuf à griller) seulement s'il n'y a rien d'autre.
        Number(a.cost > PRICEY_STEPS) - Number(b.cost > PRICEY_STEPS) ||
        // Viande rouge : pas de 3e repas de bœuf tant qu'un autre plat tient dans le temps de cuisine, même face à un reste.
        Number(a.redOver) - Number(b.redOver) ||
        // Reste du dîner de la veille pour le déjeuner (une préparation = 2 repas), avant toute autre recette.
        Number(b.leftover) - Number(a.leftover) ||
        // Variété des légumes avant le temps de batch (Athlète, 17 décembre 2026 : « je préfère de la variété ») :
        // pas plus de 2 plats avec le même légume principal dans la semaine, quitte à dépasser l'objectif de travail.
        a.vegOver - b.vegOver ||
        // « Semaine pas chère » : le prix, dès que le plat tient dans le temps de cuisine (soir + batch), avant la variété.
        (day.cheap ? Number(a.effort === 3) - Number(b.effort === 3) || a.cost - b.cost : 0) ||
        // Batch tenu dans l'objectif de travail : plats du batch en semaine, cuisson du jour le week-end.
        a.effort - b.effort ||
        // Dernier recours : le plus petit dépassement (soir + batch), par paliers de 5 min.
        Math.round(a.over / 5) - Math.round(b.over / 5) ||
        Number(a.redNew) - Number(b.redNew) ||
        Number(a.beefThird) - Number(b.beefThird) ||
        Number(b.vegNeed) - Number(a.vegNeed) ||
        Number(a.reused) - Number(b.reused) ||
        // Variété des saveurs (Athlète, 21 décembre 2026), à temps de cuisine tenu : pas plus de 2 plats de la même
        // saveur dans la semaine, et des plats à découvrir tant que la semaine n'en compte pas 3.
        a.flavorOver - b.flavorOver ||
        // Avis de l'Athlète : une recette notée 1 ou 2 ne passe qu'après les autres (sans jamais vider un créneau).
        a.disliked - b.disliked ||
        // Petit-déjeuner / collation : varier dans la semaine d'abord. À écart de glucides voisin (paliers de 15 g),
        // la recette la moins servie cette semaine passe avant celle servie la semaine précédente.
        (a.small ? Math.round(a.gap / SMALL_MEAL_GAP_STEP_G) - Math.round(b.gap / SMALL_MEAL_GAP_STEP_G) || a.weekUses - b.weekUses : 0) ||
        Number(a.relaxed.includes("anti_repetition_14j")) - Number(b.relaxed.includes("anti_repetition_14j")) ||
        // Semaine trop chargée (2e passe) : le moins de travail ajouté au batch avant l'alternance et la rotation.
        (input.frugal ? a.addedMin - b.addedMin : 0) ||
        Number(a.relaxed.includes("alternance_proteines")) - Number(b.relaxed.includes("alternance_proteines")) ||
        // Variété entre les semaines, puis des plats à découvrir (jamais au prix d'un plat servi dans les 4 semaines).
        a.recent - b.recent ||
        b.discoveryNeed - a.discoveryNeed ||
        // Équilibre des familles : au-delà de 3 plats différents de la même famille dans la semaine, les autres passent devant.
        a.familyOver - b.familyOver ||
        Number(a.redMeatDinner) - Number(b.redMeatDinner) ||
        // Le moins de travail ajouté au batch (plat rapide à lancer, féculent déjà prévu), par paliers de 10 min.
        Math.round(a.addedMin / BATCH_ADDED_STEP_MIN) - Math.round(b.addedMin / BATCH_ADDED_STEP_MIN) ||
        // Rotation du catalogue : à travail égal, le plat servi il y a le plus longtemps (en semaines, jusqu'à 8).
        b.rotation - a.rotation ||
        // À travail et rotation égaux : un légume qui n'était pas au menu la semaine d'avant.
        a.vegRepeat - b.vegRepeat ||
        a.flavorRepeat - b.flavorRepeat ||
        // À rotation égale, une recette notée 4 ou 5 passe devant.
        b.liked - a.liked ||
        // À priorités égales : la recette qui rapproche la journée de sa cible de glucides.
        a.gap - b.gap ||
        a.weekUses - b.weekUses ||
        b.nearestDays - a.nearestDays ||
        a.tie - b.tie ||
        a.recipe.slug.localeCompare(b.recipe.slug),
    )
    .map(({ recipe, relaxed }) => ({ recipe, relaxed }));
}

/** Recalcule les badges de contraintes relâchées de toute la semaine (après un « Changer »). */
export function annotateMenu(menu: WeekMenu, recipes: readonly MenuRecipe[], history: readonly MenuHistoryEntry[], days: readonly MenuDay[] = []): WeekMenu {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const usages = [...history, ...menuUsages(menu)];
  const dayOf = new Map(days.map((d) => [d.date, d]));
  const profileOf = richeProfiler(recipes);
  const out: WeekMenu = {};
  for (const [date, slots] of Object.entries(menu)) {
    out[date] = { ...slots };
    for (const slot of MEAL_SLOTS) {
      const id = slots[slot]?.recipeId;
      const r = id !== null && id !== undefined ? byId.get(id) : undefined;
      const manual = slots[slot]?.manual ? { manual: true } : {};
      // Repères Riché : recalculés si le jour est connu, sinon ceux déjà notés sont conservés.
      const day = dayOf.get(date);
      const riche = r && day ? richeRelaxations(profileOf(r), day, slot) : (slots[slot]?.relaxed ?? []).filter((x) => RICHE_RELAXATIONS.includes(x));
      out[date]![slot] = r
        ? { recipeId: r.id, relaxed: [...riche, ...relaxationsFor(r, date, slot, usages, neighbourFamilies(usages, byId, date, slot, r.id), byId).relaxed], ...manual }
        : { recipeId: id ?? null, relaxed: [] };
    }
  }
  return out;
}

function emptyDay(): Record<MealSlot, MenuPick> {
  const none = (): MenuPick => ({ recipeId: null, relaxed: [] });
  return { petit_dejeuner: none(), dejeuner: none(), collation: none(), diner: none() };
}

/**
 * Remplit la semaine créneau par créneau, dans l'ordre chronologique.
 * `fixed` : créneaux déjà choisis à conserver (ex. après un « Changer »).
 */
export function generateWeekMenu(input: {
  weekStart: IsoDate;
  days: readonly MenuDay[];
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  fixed?: Partial<Record<IsoDate, Partial<Record<MealSlot, number | null>>>>;
  /** Objectif de travail du batch (Réglages) : absent, pas de limite. */
  batch?: BatchBudget;
  /** Achats de la semaine (« J'ai acheté ») : grammes crus par morceau, et jour d'achat. */
  stock?: ReadonlyMap<CutId, number>;
  stockFrom?: ReadonlyMap<CutId, IsoDate>;
}): WeekMenu {
  const first = fillWeek(input, false);
  if (!input.batch) return first;
  // Batch au-delà de l'objectif (semaine très contrainte : soirs courts, tout au Bureau) : 2e passe
  // « économe » (le travail ajouté au batch passe avant la variété), gardée si elle dépasse moins.
  const over = (menu: WeekMenu) => {
    const load = weekBatchLoad(menu, input.recipes, input.batch?.midweek);
    return Math.max(0, load.activeMin - input.batch!.maxWorkMin, load.launchedMin - input.batch!.maxWorkMin);
  };
  const o1 = over(first);
  if (o1 === 0) return first;
  const second = fillWeek(input, true);
  const empty = (menu: WeekMenu) => Object.values(menu).reduce((n, d) => n + MEAL_SLOTS.filter((sl) => d[sl].recipeId === null).length, 0);
  return empty(second) <= empty(first) && over(second) < o1 ? second : first;
}

/** Charge du batch d'un menu : plats cuits au batch, bases utilisées (une fois chacune) et féculents Lego. */
export function weekBatchLoad(menu: WeekMenu, recipes: readonly MenuRecipe[], midweek = false): { activeMin: number; launchedMin: number; totalMin: number } {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const bySlug = new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const dishes = new Map<number, MenuRecipe & BatchRecipe>();
  const starches = new Set<Starch>();
  const plates: BaseMeal[] = [];
  for (const u of menuUsages(menu)) {
    const r = byId.get(u.recipeId);
    if (!r) continue;
    if (isMain(u.slot) && basesUsed(r).length > 0) plates.push({ recipe: r, date: u.date, slot: u.slot });
    const st = isMain(u.slot) ? starchOf(r) : null;
    if (st) starches.add(st);
    for (const x of [r, ...basesUsed(r).map((b) => bySlug.get(b))]) if (x && cookedInBatch(x)) dishes.set(x.id, x);
  }
  return batchLoad(withBaseRounds([...dishes.values()], plates, midweek), [...starches]);
}

function fillWeek(
  input: {
    weekStart: IsoDate;
    days: readonly MenuDay[];
    recipes: readonly MenuRecipe[];
    history: readonly MenuHistoryEntry[];
    fixed?: Partial<Record<IsoDate, Partial<Record<MealSlot, number | null>>>>;
    batch?: BatchBudget;
    stock?: ReadonlyMap<CutId, number>;
    stockFrom?: ReadonlyMap<CutId, IsoDate>;
  },
  frugal: boolean,
): WeekMenu {
  const stock = menuStock(input.stock, input.days, input.stockFrom);
  // Créneaux imposés connus d'avance (plafond des plats complets, anti-répétition avant / après).
  const fixedUsages: Usage[] = Object.entries(input.fixed ?? {}).flatMap(([date, slots]) =>
    Object.entries(slots ?? {}).flatMap(([slot, id]) => (id === null || id === undefined ? [] : [{ date, slot: slot as MealSlot, recipeId: id }])),
  );
  const usages: Usage[] = [...input.history, ...fixedUsages];
  const menu: WeekMenu = {};

  const days = [...input.days].sort((a, b) => a.date.localeCompare(b.date));
  for (const day of days) menu[day.date] = emptyDay();
  // Créneaux les plus contraints d'abord (boîte bureau, repas partagés sans œufs…), puis
  // chronologiquement : les recettes rares ne sont pas consommées par des créneaux qui avaient le choix.
  // Le classement regarde les usages avant ET après : l'ordre de remplissage ne change pas ses critères.
  // À contrainte égale, les dîners avant les déjeuners : le déjeuner du lendemain peut alors reprendre le
  // reste du dîner (boîte bureau) au lieu de lancer une nouvelle préparation.
  const GROUP: Record<MealSlot, number> = { diner: 0, dejeuner: 1, petit_dejeuner: 2, collation: 3 };
  const order = days
    .flatMap((day, d) => MEAL_SLOTS.map((slot) => ({ day, slot, d, n: hardCandidates(input.recipes, day, slot).filter((r) => !isTreat(r)).length })))
    // Avec un objectif de batch : les plats d'abord, les petites prises ensuite avec le temps qui reste.
    // Les dîners (qui décident des plats à cuire) puis les déjeuners (qui reprennent leurs restes).
    // Déjeuners dans l'ordre de la semaine : les boîtes du début de semaine prennent les restes en premier.
    .sort(
      (a, b) =>
        (input.batch ? GROUP[a.slot] - GROUP[b.slot] || (a.slot === "dejeuner" ? a.d - b.d : 0) : 0) ||
        a.n - b.n || GROUP[a.slot] - GROUP[b.slot] || a.d - b.d,
    );
  for (const { day, slot } of order) {
    const fixedId = input.fixed?.[day.date]?.[slot];
    let pick: MenuPick;
    if (fixedId !== undefined) {
      pick = { recipeId: fixedId, relaxed: [] };
    } else {
      const best = rankCandidates({ recipes: input.recipes, day, slot, usages, seed: input.weekStart, batch: input.batch, frugal, stock })[0];
      pick = best ? { recipeId: best.recipe.id, relaxed: best.relaxed } : { recipeId: null, relaxed: [] };
    }
    menu[day.date]![slot] = pick;
    if (pick.recipeId !== null && fixedId === undefined) usages.push({ date: day.date, slot, recipeId: pick.recipeId });
  }
  return annotateMenu(menu, input.recipes, input.history, input.days);
}

/**
 * Minutes de cuisine du soir en trop sur la semaine (0 = tous les soirs tiennent) : dîner du soir + boîte
 * bureau du lendemain au-delà du temps du soir, ou dîner plus long que le temps libre avant le repas.
 */
export function eveningOverflow(menu: WeekMenu, days: readonly MenuDay[], recipes: readonly MenuRecipe[]): number {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const usages = menuUsages(menu);
  const at = (date: IsoDate, slot: MealSlot) => {
    const id = menu[date]?.[slot]?.recipeId;
    return id != null ? byId.get(id) : undefined;
  };
  let over = 0;
  for (const day of days) {
    if (day.eveningMin === undefined) continue;
    const dinner = at(day.date, "diner");
    const work = dinner && !usages.some((u) => u.recipeId === dinner.id && u.slot === "dejeuner" && u.date === day.date) ? eveningWorkMin(dinner) : 0;
    const lunch = at(addDays(day.date, 1), "dejeuner");
    const box = day.nextDayOffice && lunch && isAssembly(lunch) && lunch.id !== dinner?.id ? eveningWorkMin(lunch) : 0;
    const before = dinnerReadyMin(day);
    over += Math.max(0, work + box - day.eveningMin, work - before);
  }
  return over;
}

/** Usages d'un menu (pour l'historique 14 j et les « Changer »). */
export function menuUsages(menu: WeekMenu): MenuHistoryEntry[] {
  const out: MenuHistoryEntry[] = [];
  for (const [date, slots] of Object.entries(menu))
    for (const slot of MEAL_SLOTS) {
      const id = slots[slot]?.recipeId;
      if (id !== null && id !== undefined) out.push({ date, slot, recipeId: id });
    }
  return out;
}

/**
 * Bouton « Changer » : prochain candidat du classement (circulaire) pour ce créneau,
 * le reste de la semaine étant conservé tel quel.
 */
export function swapPick(input: {
  menu: WeekMenu;
  weekStart: IsoDate;
  days: readonly MenuDay[];
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  date: IsoDate;
  slot: MealSlot;
  batch?: BatchBudget;
  /** Plats écartés (« Pas trouvé », « Pas cuisiné » : voir `replacementExclusions`). */
  exclude?: ReadonlySet<number>;
  stock?: ReadonlyMap<CutId, number>;
  stockFrom?: ReadonlyMap<CutId, IsoDate>;
}): WeekMenu {
  const day = input.days.find((d) => d.date === input.date);
  if (!day) return input.menu;
  const others = [...input.history, ...menuUsages(input.menu)].filter((u) => !(u.date === input.date && u.slot === input.slot));
  const ranked = rankCandidates({ recipes: input.recipes, day, slot: input.slot, usages: others, seed: input.weekStart, batch: input.batch, stock: menuStock(input.stock, input.days, input.stockFrom) })
    .filter((c) => !input.exclude?.has(c.recipe.id));
  if (ranked.length === 0) return input.menu;
  const current = input.menu[input.date]?.[input.slot]?.recipeId ?? null;
  const i = ranked.findIndex((c) => c.recipe.id === current);
  const next = ranked[(i + 1) % ranked.length]!;
  const menu = {
    ...input.menu,
    [input.date]: { ...(input.menu[input.date] ?? emptyDay()), [input.slot]: { recipeId: next.recipe.id, relaxed: [] } },
  };
  return annotateMenu(menu, input.recipes, input.history, input.days);
}

/** Candidats compatibles d'un créneau (« Choisir un plat précis »), classés comme pour « Changer ». */
export function candidatesFor(input: {
  menu: WeekMenu;
  weekStart: IsoDate;
  day: MenuDay;
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  slot: MealSlot;
  batch?: BatchBudget;
  /** Plats écartés (« Pas trouvé », « Pas cuisiné »). */
  exclude?: ReadonlySet<number>;
  stock?: ReadonlyMap<CutId, number>;
  stockFrom?: ReadonlyMap<CutId, IsoDate>;
  /** Jours de la semaine (portions de viande des autres repas, pour le stock). */
  days?: readonly MenuDay[];
}): { recipe: MenuRecipe; relaxed: Relaxation[] }[] {
  const others = [...input.history, ...menuUsages(input.menu)].filter((u) => !(u.date === input.day.date && u.slot === input.slot));
  return rankCandidates({ recipes: input.recipes, day: input.day, slot: input.slot, usages: others, seed: input.weekStart, batch: input.batch, stock: menuStock(input.stock, input.days ?? [input.day], input.stockFrom) })
    .filter((c) => !input.exclude?.has(c.recipe.id));
}

/**
 * Choix manuel d'une recette : revalidé sur les contraintes dures (créneau, couleur, bureau, SOS,
 * allègement, verrou allergie). `null` si la recette n'est pas compatible (jamais forcée).
 */
export function choosePick(input: {
  menu: WeekMenu;
  day: MenuDay;
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  slot: MealSlot;
  recipeId: number;
}): WeekMenu | null {
  if (!hardCandidates(input.recipes, input.day, input.slot).some((r) => r.id === input.recipeId)) return null;
  const date = input.day.date;
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const main = input.slot === "dejeuner" || input.slot === "diner";
  if (main && byId.get(input.recipeId)?.starch_included && starchIncludedCapReached(date, input.slot, menuUsages(input.menu), byId, byId.get(input.recipeId)?.protein_main === "oeuf")) return null;
  const chosen = byId.get(input.recipeId);
  const all = [...input.history, ...menuUsages(input.menu)];
  if (chosen && (!repetitionAllowed(chosen, date, input.slot, all, officeLunch(input.day, input.slot)) || !officeBoxReady(chosen, input.day, input.slot, all))) return null;
  const menu = {
    ...input.menu,
    [date]: { ...(input.menu[date] ?? emptyDay()), [input.slot]: { recipeId: input.recipeId, relaxed: [], manual: true } },
  };
  return annotateMenu(menu, input.recipes, input.history, [input.day]);
}

/** Choix manuels encore compatibles (contraintes dures du jour) : conservés à la régénération ; les autres sont abandonnés. */
export function keptManualPicks(
  menu: WeekMenu,
  days: readonly MenuDay[],
  recipes: readonly MenuRecipe[],
  /** Créneaux déjà imposés (jours passés) : comptent dans le plafond des plats complets. */
  fixed: readonly MenuHistoryEntry[] = [],
): Partial<Record<IsoDate, Partial<Record<MealSlot, number>>>> {
  const out: Partial<Record<IsoDate, Partial<Record<MealSlot, number>>>> = {};
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const kept: Usage[] = [...fixed];
  for (const day of days)
    for (const slot of MEAL_SLOTS) {
      const p = menu[day.date]?.[slot];
      if (!p?.manual || p.recipeId === null) continue;
      if (!hardCandidates(recipes, day, slot).some((r) => r.id === p.recipeId)) continue;
      if ((slot === "dejeuner" || slot === "diner") && byId.get(p.recipeId)?.starch_included && starchIncludedCapReached(day.date, slot, kept, byId, byId.get(p.recipeId)?.protein_main === "oeuf")) continue;
      const r = byId.get(p.recipeId);
      if (r && (!repetitionAllowed(r, day.date, slot, kept, officeLunch(day, slot)) || !officeBoxReady(r, day, slot, kept))) continue;
      (out[day.date] ??= {})[slot] = p.recipeId;
      kept.push({ date: day.date, slot, recipeId: p.recipeId });
    }
  return out;
}

/** Créneaux restés sans recette dans une semaine, par type de prise (catalogue trop petit ou trop contraint). */
export function emptySlots(menu: WeekMenu, days: readonly MenuDay[]): Record<MealSlot, number> {
  const out: Record<MealSlot, number> = { petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 };
  for (const day of days.filter((d) => !d.vacation))
    for (const slot of MEAL_SLOTS) {
      // Déplacement : petit-déjeuner, collation (et déjeuner hors enfants) volontairement non planifiés.
      if (day.travel && slot !== "diner" && !(slot === "dejeuner" && day.familyLunch)) continue;
      if ((menu[day.date]?.[slot]?.recipeId ?? null) === null) out[slot] += 1;
    }
  return out;
}

/** Recettes non SOS du catalogue utilisables sur chaque type de prise (indicateur de taille du catalogue). */
export function catalogSize(recipes: readonly MenuRecipe[]): Record<MealSlot, number> {
  const out: Record<MealSlot, number> = { petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 };
  for (const r of recipes) if (!r.is_sos && !isTreat(r)) for (const s of r.slots) out[s] += 1;
  return out;
}

/**
 * Créneaux qui dépassent les règles de répétition (menu enregistré avant ces règles, ou modifié) :
 * plus de `yield_athlete_meals` utilisations dans la semaine, ou deux fois le même jour.
 */
export function overRepeatedSlots(menu: WeekMenu, recipes: readonly MenuRecipe[], days: readonly MenuDay[] = []): Set<string> {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const usages = menuUsages(menu);
  const office = new Set(days.filter((d) => d.isOffice).map((d) => d.date));
  const out = new Set<string>();
  for (const u of usages) {
    const r = byId.get(u.recipeId);
    // Portion en plus : dès qu'une boîte bureau de la semaine reprend ce plat, le plafond vaut rendement + 1.
    const officeBox = usages.some((o) => o.recipeId === u.recipeId && o.slot === "dejeuner" && office.has(o.date));
    if (r && !repetitionAllowed(r, u.date, u.slot, usages, officeBox)) out.add(`${u.date}#${u.slot}`);
  }
  return out;
}
