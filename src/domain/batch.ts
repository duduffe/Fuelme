import { STARCH_INFO } from "./constants";
import { canonicalLine } from "./ingredientCanon";
import { PHASE_BY_APPLIANCE, type Appliance, type Recipe } from "./recipe.schema";
import { formatQuantity, preparationIngredients, roundUp, type Preparation, type Starch } from "./shopping";
import { batchG, cookingRounds, withCookingRounds, type BaseNeed } from "./bases";
import { isoWeekday, type IsoDate } from "./time";

/** Appareils des tâches féculents (en plus de ceux des recettes). */
export type BatchAppliance = Appliance | "monsieur_cuisine_varoma" | "plaque_induction";

export const PHASES = [
  { phase: 1, title: "Cuissons longues autonomes", detail: "Cocotte Doufeu, four basse température : lancées en premier, elles finissent seules" },
  { phase: 2, title: "Cuissons simultanées", detail: "Four 180 °C / Air Fry, Monsieur Cuisine (bol + Varoma), féculents Lego" },
  { phase: 3, title: "Saisies minute", detail: "Wok inox, poêle fonte sur induction" },
  { phase: 4, title: "Assemblage & conservation", detail: "Assemblage Lego, pesée des portions, mise sous vide FoodSaver" },
] as const;
export type Phase = (typeof PHASES)[number]["phase"];

/** Objectif par défaut : pas plus de 2 h de travail pour l'Athlète (les cuissons peuvent finir seules après). */
export const BATCH_WORK_MAX_MIN = 135;
/** Fin des cuissons du batch, cuissons sans surveillance comprises (minutes) : au-delà, le menu est rééquilibré. */
export const BATCH_END_MAX_MIN = 300;

/** Parc électroménager : nombre d'unités utilisables en parallèle. */
export const RESOURCES = {
  four: { label: "Four Samsung Dual Cook", capacity: 2 },
  doufeu: { label: "Cocotte Doufeu", capacity: 1 },
  mcc_bol: { label: "Monsieur Cuisine (bol)", capacity: 1 },
  plaque: { label: "Plaque induction (casserole)", capacity: 1 },
  wok: { label: "Wok inox", capacity: 1 },
  poele: { label: "Poêle fonte", capacity: 1 },
  kitchenaid: { label: "KitchenAid", capacity: 1 },
  blender: { label: "Blender", capacity: 1 },
  foodsaver: { label: "FoodSaver", capacity: 1 },
} as const;
export type Resource = keyof typeof RESOURCES;

const RESOURCE_OF: Record<BatchAppliance, Resource | null> = {
  cocotte_doufeu: "doufeu",
  four_basse_temp: "four",
  four_180: "four",
  air_fry: "four",
  monsieur_cuisine: "mcc_bol",
  // Le Varoma se pose sur le bol (qui contient l'eau) : pendant une cuisson vapeur, le bol n'est pas libre.
  monsieur_cuisine_varoma: "mcc_bol",
  plaque_induction: "plaque",
  wok_inox: "wok",
  poele_fonte: "poele",
  kitchenaid: "kitchenaid",
  blender: "blender",
  foodsaver: "foodsaver",
  papillote: null,
  aucun: null,
};

const PHASE_OF: Record<BatchAppliance, Phase> = { ...PHASE_BY_APPLIANCE, monsieur_cuisine_varoma: 2, plaque_induction: 2 };

export interface BatchTask {
  id: string;
  kind: "cuisson" | "feculent" | "assemblage";
  phase: Phase;
  label: string;
  recipeSlug: string | null;
  appliance: BatchAppliance;
  resource: Resource | null;
  /** Minutes depuis le début de la session (T+0). */
  start: number;
  end: number;
  activeMin: number;
  autonomousMin: number;
  ovenTempC: number | null;
  kidsTask: string | null;
}

export interface BatchPlan {
  /** `offsetMin` : début de la première tâche de la phase (celui de la phase précédente si elle est vide). */
  phases: { phase: Phase; offsetMin: number; title: string; detail: string; tasks: BatchTask[] }[];
  /** Quantités à cuire par plat (identiques à la liste de courses : facteur foyer appliqué). */
  dishes?: {
    slug: string; title: string; preparations: number; ingredients: ReturnType<typeof preparationIngredients>;
    /** Repas de la semaine servis par ce plat (absent : base, ou plan enregistré avant). */
    meals?: number;
    /** `false` : cuisson du jour (hors batch), avec sa durée (travail + cuisson). Absent : plan enregistré avant cette distinction. */
    batch?: boolean;
    cookMin?: number;
    /** Plat d'assemblage (finition d'une base du batch, le soir même ou la veille). */
    assembly?: boolean;
    /** Base du batch : grammes cuits à préparer, répartition frigo / congélateur, plats qui l'utilisent. */
    /** `cookedG` : grammes cuits au batch du dimanche ; `midweekG` : au mini-batch du mercredi. */
    base?: {
      cookedG: number; fridgeG: number; freezerG: number; frozenDates: string[]; frozenByDate?: Record<string, number>; users: string[]; vacuum: boolean;
      midweekG?: number; midweekDates?: string[];
    };
  }[];
  /** Mini-batch du mercredi soir (étape 4 bis) : bases cuites pour les repas du jeudi au dimanche. */
  midweek?: {
    date: string;
    /** Travail cumulé (temps actifs des bases). */
    activeMin: number;
    items: {
      slug: string; title: string; cookedG: number; dates: string[]; activeMin: number; autonomousMin: number;
      /** Cuissons à la suite quand la quantité dépasse la capacité de l'appareil (absent : 1). */
      rounds?: number;
      appliance: BatchAppliance; protein: boolean; vacuum: boolean;
      ingredients: ReturnType<typeof preparationIngredients>;
    }[];
  };
  /** Fin de la dernière cuisson / mise en boîte. */
  totalMin: number;
  /** Travail cumulé de l'Athlète (une seule personne : les temps actifs ne se chevauchent jamais). */
  activeMin: number;
  /** Moment où tout est lancé : fin du dernier temps actif d'une cuisson. Ensuite, seulement des mises en boîte. */
  launchedMin?: number;
  /** Mises en boîte à faire après le lancement (cuissons longues) : retours brefs en cuisine. */
  lateMin?: number;
}

/** Ce que l'ordonnanceur lit d'une recette (le générateur de menu s'en sert pour estimer la charge). */
export type BatchRecipe = Pick<Recipe, "slug" | "title" | "appliance" | "prep_active_min" | "temps_cuisson_autonome_min"> &
  Partial<Pick<Recipe, "batch_cooking" | "oven_temp_c" | "kids_task" | "extra_tasks" | "egg_status" | "storage">>;

interface PendingTask extends Omit<BatchTask, "start" | "end"> {
  /** Au plus tôt (mise en boîte : fin des cuissons du plat). */
  earliest: number;
}

const ASSEMBLY_MIN = 5;
const STARCH_ACTIVE_MIN = 5;

/**
 * Ordonnanceur déterministe, **une seule cuisinière** : les temps actifs s'enchaînent sans jamais se
 * chevaucher, les cuissons autonomes tournent en parallèle sur les appareils libres.
 * Priorité : phase (1 cuissons longues → 2 simultanées → 3 saisies → 4 mises en boîte), puis
 * `temps_cuisson_autonome_min` décroissant. À chaque pas, la tâche qui peut démarrer le plus tôt
 * (cuisinière libre + appareil libre) ; à égalité, la plus prioritaire. La mise en boîte d'un plat
 * attend la fin de toutes ses cuissons.
 */
interface PlanDish {
  recipe: BatchRecipe;
  preparations: number;
  /** Libellés imposés (bases : grammes cuits, frigo / congélateur). */
  label?: string;
  assemblyLabel?: string;
}

function plan(dishes: readonly PlanDish[], starches: readonly { starch: Starch; cookedG: number | null }[]) {
  const pending: PendingTask[] = [];
  const batch = dishes.filter((d) => d.recipe.batch_cooking !== false);

  for (const p of batch) {
    const r = p.recipe;
    const mult = p.preparations > 1 ? ` (×${p.preparations})` : "";
    const steps = [
      { label: `${p.label ?? `${r.title}${mult}`}${r.egg_status === "athlete_seule" ? " 🥚 contient des œufs (portions sans le conjoint)" : ""}`, appliance: r.appliance as BatchAppliance, active: r.prep_active_min, auto: r.temps_cuisson_autonome_min, temp: r.oven_temp_c ?? null, kids: r.kids_task ?? null },
      ...(r.extra_tasks ?? []).map((t) => ({ label: `${t.label} — ${r.title}`, appliance: t.appliance as BatchAppliance, active: t.prep_active_min, auto: t.temps_cuisson_autonome_min, temp: t.oven_temp_c, kids: null })),
    ];
    steps.forEach((s, i) => {
      if (s.appliance === "aucun" && s.auto === 0 && s.active === 0) return;
      pending.push({
        id: `${r.slug}#${i}`, kind: "cuisson", phase: PHASE_OF[s.appliance], label: s.label, recipeSlug: r.slug, appliance: s.appliance,
        resource: RESOURCE_OF[s.appliance], activeMin: s.active, autonomousMin: s.auto, ovenTempC: s.temp, kidsTask: s.kids, earliest: 0,
      });
    });
  }

  for (const { starch, cookedG } of [...starches].sort((a, b) => a.starch.localeCompare(b.starch))) {
    const info: { label: string; appliance: BatchAppliance; cookMin: number; roundCookedG?: number } = STARCH_INFO[starch];
    // Au-delà d'une fournée de panier vapeur (pommes de terre, plus lourdes à peser que le riz depuis le
    // 12 décembre 2026) : tout se cuit en une fois à l'eau, à la casserole, comme le riz de la semaine,
    // plutôt qu'en deux fournées vapeur à la suite qui bloquent le robot.
    const pot = cookedG !== null && !!info.roundCookedG && cookedG > info.roundCookedG;
    const appliance: BatchAppliance = pot ? "plaque_induction" : info.appliance;
    pending.push({
      id: `starch#${starch}`, kind: "feculent", phase: 2,
      label: `${cookedG === null ? info.label : `${pot ? info.label.replace(" (vapeur)", "") : info.label} — ${Math.round(cookedG)} g cuits pour la semaine`}${pot ? " (à l'eau, à la casserole : trop pour une fournée vapeur)" : ""}`,
      recipeSlug: null, appliance, resource: RESOURCE_OF[appliance], activeMin: STARCH_ACTIVE_MIN, autonomousMin: info.cookMin,
      ovenTempC: appliance === "air_fry" ? 200 : null, kidsTask: null, earliest: 0,
    });
  }

  pending.sort(
    (a, b) => a.phase - b.phase || b.autonomousMin - a.autonomousMin || a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id),
  );

  // Mises en boîte : disponibles dès que toutes les cuissons du plat sont placées (au plus tôt à leur fin).
  const assemblies = new Map<string, PendingTask>();
  for (const p of batch) {
    const r = p.recipe;
    const vacuum = r.storage?.mode === "sous_vide";
    assemblies.set(r.slug, {
      id: `${r.slug}#assemblage`, kind: "assemblage", phase: 4,
      label: p.assemblyLabel ?? `Assembler, peser et ${vacuum ? "mettre sous vide" : r.storage?.mode === "congelateur" ? "congeler (au frigo : les portions servies dans les 2 jours)" : "mettre en boîtes"} — ${r.title}`,
      recipeSlug: r.slug, appliance: vacuum ? "foodsaver" : "aucun", resource: vacuum ? "foodsaver" : null,
      activeMin: ASSEMBLY_MIN, autonomousMin: 0, ovenTempC: null, kidsTask: null, earliest: 0,
    });
  }
  if (starches.length)
    assemblies.set("", {
      id: "starch#pesee", kind: "assemblage", phase: 4, label: "Portionner et peser les féculents Lego : 3 jours au frigo, les portions suivantes au congélateur (elles se réchauffent encore surgelées)",
      recipeSlug: null, appliance: "aucun", resource: null, activeMin: ASSEMBLY_MIN * starches.length, autonomousMin: 0,
      ovenTempC: null, kidsTask: "Remplir les boîtes de féculents sur la balance", earliest: 0,
    });

  const free: Record<string, number[]> = {};
  const unitOf = (t: PendingTask) => {
    if (!t.resource) return { unit: -1, at: 0 };
    const units = (free[t.resource] ??= Array(RESOURCES[t.resource].capacity).fill(0) as number[]);
    const unit = units.indexOf(Math.min(...units));
    return { unit, at: units[unit]! };
  };
  const placed: BatchTask[] = [];
  let cookFree = 0;
  const cooking = [...pending];
  const waiting = [...assemblies.entries()];
  while (cooking.length > 0 || waiting.length > 0) {
    // Mises en boîte prêtes à être planifiées : plus aucune cuisson du plat (ou féculent) en attente.
    const ready = waiting
      .filter(([slug]) => !cooking.some((t) => (slug === "" ? t.kind === "feculent" : t.recipeSlug === slug)))
      .map(([slug, t]) => ({
        ...t,
        earliest: placed.filter((x) => (slug === "" ? x.kind === "feculent" : x.recipeSlug === slug)).reduce((m, x) => Math.max(m, x.end), 0),
      }))
      .sort((a, b) => a.earliest - b.earliest || a.id.localeCompare(b.id));
    let best: { t: PendingTask; start: number; unit: number } | null = null;
    for (const t of [...cooking, ...ready]) {
      const { unit, at } = unitOf(t);
      const start = Math.max(cookFree, at, t.earliest);
      // Même appareil, même phase, même instant : la cuisson la plus courte d'abord. L'appareil finit au même moment, mais
      // la dernière cuisson est lancée plus tôt (trois sauces de 10 à 20 min avant 30 min de vapeur, et non après).
      const shorter = !!best && start === best.start && !!t.resource && t.resource === best.t.resource && t.phase === best.t.phase && t.kind !== "assemblage" && best.t.kind !== "assemblage" &&
        t.activeMin + t.autonomousMin < best.t.activeMin + best.t.autonomousMin;
      if (!best || start < best.start || shorter) best = { t, start, unit };
    }
    const { t, start, unit } = best!;
    const end = start + t.activeMin + t.autonomousMin;
    if (t.resource) free[t.resource]![unit] = end;
    cookFree = start + t.activeMin;
    const { earliest: _, ...rest } = t;
    placed.push({ ...rest, start, end });
    if (t.kind === "assemblage") waiting.splice(waiting.findIndex(([, w]) => w.id === t.id), 1);
    else cooking.splice(cooking.indexOf(t), 1);
  }

  const launchedMin = placed.filter((t) => t.kind !== "assemblage").reduce((m, t) => Math.max(m, t.start + t.activeMin), 0);
  return {
    tasks: placed,
    totalMin: placed.reduce((m, t) => Math.max(m, t.end), 0),
    activeMin: placed.reduce((s, t) => s + t.activeMin, 0),
    launchedMin,
    lateMin: placed.filter((t) => t.kind === "assemblage" && t.start >= launchedMin).reduce((s, t) => s + t.activeMin, 0),
  };
}

/** Charge d'un batch (plats + féculents à cuire), sans les quantités : même calcul que le plan affiché. */
export function batchLoad(recipes: readonly BatchRecipe[], starches: readonly Starch[]): { activeMin: number; launchedMin: number; totalMin: number } {
  const { activeMin, launchedMin, totalMin } = plan(recipes.map((recipe) => ({ recipe, preparations: 1 })), [...new Set(starches)].map((starch) => ({ starch, cookedG: null })));
  return { activeMin, launchedMin, totalMin };
}

/** Le batch tient-il dans l'objectif : travail cumulé ET dernier lancement avant la limite ? */
export const batchFits = (load: { activeMin: number; launchedMin: number }, maxWorkMin: number) => load.activeMin <= maxWorkMin && load.launchedMin <= maxWorkMin;

const DAY_SHORT = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

/** Mise en boîte d'une base : part frigo (dans la conservation), part congélateur (à sortir la veille). */
export function baseStorageLabel(n: Pick<BaseNeed, "base" | "fridgeG" | "freezerG" | "frozenDates">): string {
  const vacuum = n.base.storage?.mode === "sous_vide";
  const parts: string[] = [];
  if (n.fridgeG > 0) parts.push(`${formatQuantity(n.fridgeG, "g")} ${vacuum ? "sous vide au frigo" : "au frigo"}`);
  if (n.freezerG > 0)
    parts.push(`${formatQuantity(n.freezerG, "g")} au congélateur (à sortir la veille : ${n.frozenDates.map((d) => DAY_SHORT[isoWeekday(d) - 1]).join(", ")})`);
  return `Peser et ${vacuum ? "mettre sous vide" : "mettre en boîtes"} — ${n.base.title} : ${parts.join(", ")}`;
}

/** Bol du Monsieur Cuisine : repère maximal 3 L ; au-delà de 2,8 kg d'ingrédients, le plat se cuit en plusieurs fois. */
export const MCC_BOWL_MAX_G = 2800;
export const BOWL_ROUND_LABEL = "cuisson de plus (le bol ne contient pas tout)";

/** Plat du batch au Monsieur Cuisine dont la quantité (présents, préparations) dépasse le bol : cuissons à la suite. */
export function withBowlRounds<T extends Preparation>(d: T): T {
  const r = d.recipe;
  if (r.appliance !== "monsieur_cuisine" || r.batch_cooking === false) return d;
  const weight = preparationIngredients(d).reduce((s, i) => s + (i.unit === "g" || i.unit === "ml" ? i.quantity : 0), 0);
  const rounds = Math.ceil(weight / MCC_BOWL_MAX_G - 1e-9);
  if (rounds <= 1) return d;
  return {
    ...d,
    recipe: {
      ...r,
      extra_tasks: [
        ...(r.extra_tasks ?? []),
        ...Array.from({ length: rounds - 1 }, (_, i) => ({
          label: `${i + 2}e ${BOWL_ROUND_LABEL}`, appliance: r.appliance,
          prep_active_min: r.prep_active_min, temps_cuisson_autonome_min: r.temps_cuisson_autonome_min, oven_temp_c: null,
        })),
      ],
    },
  };
}

export function scheduleBatch(input: {
  preparations: readonly Preparation[];
  starchCookedG: ReadonlyMap<Starch, number>;
  /** Bases du batch de la semaine : une seule cuisson par base, quantité totale. */
  bases?: readonly BaseNeed[];
  /** Mercredi de la semaine (mini-batch). */
  midweekDate?: IsoDate;
}): BatchPlan {
  const bases = input.bases ?? [];
  const rawFor = (n: BaseNeed, cookedG: number) =>
    n.base.ingredients.map((ing) => {
      const l = canonicalLine(ing.name, ing.quantity, ing.unit, true);
      return { name: l.name, unit: l.unit, scope: ing.scope, quantity: roundUp((l.quantity * cookedG) / n.base.base_yield_g!, l.unit) };
    });
  const dishes: PlanDish[] = [
    ...input.preparations.map(withBowlRounds),
    // Une base entièrement cuite au mini-batch n'est pas au batch du dimanche.
    ...bases.filter((n) => batchG(n) > 0).map((n) => ({
      // Quantité au-delà de la capacité de l'appareil : cuissons supplémentaires (même travail, même durée).
      recipe: { ...withCookingRounds(n.base, batchG(n)), batch_cooking: true },
      preparations: 1,
      label: `${n.base.title} — ${formatQuantity(batchG(n), "g")} cuits ${n.midweekG > 0 ? "jusqu'à mercredi (la suite au mini-batch)" : "pour la semaine"}`,
      assemblyLabel: baseStorageLabel(n),
    })),
  ];
  const mids = bases.filter((n) => n.midweekG > 0);
  const p = plan(dishes, [...input.starchCookedG.entries()].filter(([, g]) => g > 0).map(([starch, cookedG]) => ({ starch, cookedG })));
  let offset = 0;
  return {
    phases: PHASES.map((ph) => {
      const tasks = p.tasks.filter((t) => t.phase === ph.phase).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
      offset = tasks[0]?.start ?? offset;
      return { ...ph, offsetMin: offset, tasks };
    }),
    totalMin: p.totalMin,
    activeMin: p.activeMin,
    launchedMin: p.launchedMin,
    lateMin: p.lateMin,
    dishes: [
      ...[...input.preparations]
        .sort((a, b) => a.recipe.slug.localeCompare(b.recipe.slug))
        .map((d) => ({
          slug: d.recipe.slug, title: d.recipe.title, preparations: d.preparations, meals: d.occurrences, ingredients: preparationIngredients(d),
          batch: d.recipe.batch_cooking, cookMin: d.recipe.prep_active_min + d.recipe.temps_cuisson_autonome_min,
          ...(d.recipe.batch_cooking === false && d.recipe.ingredients.some((i) => i.base) ? { assembly: true } : {}),
        })),
      // Bases : ingrédients crus pour la quantité cuite au batch (avec le mini-batch : identiques à la liste de courses).
      ...bases.map((n) => ({
        slug: n.base.slug, title: n.base.title, preparations: 1, batch: true,
        cookMin: n.base.prep_active_min + n.base.temps_cuisson_autonome_min,
        ingredients: rawFor(n, batchG(n)).filter((i) => i.quantity > 0),
        base: {
          cookedG: batchG(n), fridgeG: n.fridgeG, freezerG: n.freezerG, frozenDates: n.frozenDates, frozenByDate: n.frozenByDate, users: n.users,
          vacuum: n.base.storage?.mode === "sous_vide",
          ...(n.midweekG > 0 ? { midweekG: n.midweekG, midweekDates: n.midweekDates } : {}),
        },
      })),
    ],
    ...(mids.length && input.midweekDate
      ? {
          midweek: {
            date: input.midweekDate,
            activeMin: mids.reduce((s, n) => s + n.base.prep_active_min * cookingRounds(n.base, n.midweekG), 0),
            items: mids.map((n) => ({
              slug: n.base.slug, title: n.base.title, cookedG: n.midweekG, dates: n.midweekDates,
              activeMin: n.base.prep_active_min * cookingRounds(n.base, n.midweekG),
              autonomousMin: n.base.temps_cuisson_autonome_min * cookingRounds(n.base, n.midweekG),
              ...(cookingRounds(n.base, n.midweekG) > 1 ? { rounds: cookingRounds(n.base, n.midweekG) } : {}),
              appliance: n.base.appliance,
              protein: n.base.base_type === "proteine", vacuum: n.base.storage?.mode === "sous_vide",
              ingredients: rawFor(n, n.midweekG),
            })),
          },
        }
      : {}),
  };
}
