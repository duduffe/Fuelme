import { STARCH_INFO } from "./constants";
import { canonicalLine } from "./ingredientCanon";
import { PHASE_BY_APPLIANCE, type Appliance, type Recipe } from "./recipe.schema";
import { formatQuantity, kitchenUp, preparationIngredients, type Preparation, type Starch } from "./shopping";
import { batchG, cookingRounds, withCookingRounds, type BaseNeed } from "./bases";
import { baseBoxes, dishBoxes, starchBoxes, type Box, type StarchMeal } from "./batchBoxes";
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
  /** À faire seulement quand ces étapes sont finies, cuisson comprise. */
  after?: string[];
  /** Repos avant cette étape, après la dernière cuisson attendue (mise sous vide : jamais brûlant). */
  restMin?: number;
  /** Unité de l'appareil (four : 0 = moitié du haut, 1 = moitié du bas). */
  unit?: number;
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
    /** Mise en boîtes du dimanche, repas par repas (absent : cuisson du jour, ou plan enregistré avant). */
    boxes?: Box[];
    /** Base du batch : grammes cuits à préparer, répartition frigo / congélateur, plats qui l'utilisent. */
    /** `cookedG` : grammes cuits au batch du dimanche ; `midweekG` : au mini-batch du mercredi. */
    base?: {
      cookedG: number; fridgeG: number; freezerG: number; frozenDates: string[]; frozenByDate?: Record<string, number>; users: string[]; vacuum: boolean;
      midweekG?: number; midweekDates?: string[];
    };
  }[];
  /** Féculents du dimanche : grammes cuits, et leurs boîtes. */
  starches?: { starch: Starch; cookedG: number; pot: boolean; boxes: Box[] }[];
  /** Mini-batch du mercredi soir (étape 4 bis) : bases cuites pour les repas du jeudi au dimanche. */
  midweek?: {
    date: string;
    /** Travail cumulé (temps actifs des bases). */
    activeMin: number;
    items: {
      slug: string; title: string; cookedG: number; dates: string[]; activeMin: number; autonomousMin: number;
      /** Un sachet par jour, en grammes (absent : plan enregistré avant). */
      byDate?: Record<string, number>;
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

type Todo = Omit<BatchTask, "start" | "end" | "unit">;

const ASSEMBLY_MIN = 5;
const STARCH_ACTIVE_MIN = 5;
/** Un plat brûlant ne se met pas sous vide : il tiédit d'abord. */
const COOL_BEFORE_VACUUM_MIN = 15;

/** Four en deux moitiés : à cette température d'un côté, l'autre se règle seulement entre ces deux-là (notice Samsung). */
const OVEN_HALVES: readonly (readonly [set: number, from: number, to: number])[] = [
  [40, 40, 45], [60, 50, 75], [80, 65, 105], [100, 80, 135], [120, 90, 160], [140, 105, 190], [160, 120, 220], [180, 135, 250], [200, 145, 250], [220, 160, 250], [250, 170, 250],
];
const OVEN_DEFAULT_C: Partial<Record<BatchAppliance, number>> = { four_basse_temp: 100, four_180: 180, air_fry: 200 };
const ovenC = (t: Pick<BatchTask, "appliance" | "ovenTempC">) => t.ovenTempC ?? OVEN_DEFAULT_C[t.appliance] ?? 180;

/** Ces deux températures tiennent-elles en même temps, une par moitié de four ? */
export function ovenHalvesAgree(a: number, b: number): boolean {
  const accepts = (set: number, other: number) => {
    const i = Math.max(1, OVEN_HALVES.findIndex(([t]) => t >= set));
    const [t0, from0, to0] = OVEN_HALVES[i - 1]!;
    const [t1, from1, to1] = OVEN_HALVES[i]!;
    const k = Math.min(1, Math.max(0, (set - t0) / (t1 - t0)));
    return other >= from0 + k * (from1 - from0) && other <= to0 + k * (to1 - to0);
  };
  return a === b || (accepts(a, b) && accepts(b, a));
}

/** Moitiés de four possibles, la préférée d'abord : l'Air Fry ne marche qu'en haut, le reste se met en bas quand il a le choix. */
const unitsFor = (t: Pick<BatchTask, "appliance" | "resource">): readonly number[] =>
  t.resource === "four" ? (t.appliance === "air_fry" ? [0] : [1, 0]) : t.resource ? Array.from({ length: RESOURCES[t.resource].capacity }, (_, i) => i) : [];

/** La cuisine à un moment donné : depuis quand la cuisinière est libre, et tout ce qui est déjà lancé ou fait. */
export interface Kitchen {
  cookFree: number;
  placed: readonly BatchTask[];
}

/** Ordre de priorité des cuissons : phase, puis la plus longue d'abord. */
const byPriority = (a: Todo, b: Todo) =>
  a.phase - b.phase || b.autonomousMin - a.autonomousMin || a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id);

/**
 * Ordonnanceur déterministe, **une seule cuisinière** : les temps actifs s'enchaînent sans jamais se
 * chevaucher, les cuissons autonomes tournent en parallèle sur les appareils libres.
 * Priorité : phase (1 cuissons longues → 2 simultanées → 3 saisies → 4 mises en boîte), puis
 * `temps_cuisson_autonome_min` décroissant. À chaque pas, la tâche qui peut démarrer le plus tôt
 * (cuisinière libre, appareil libre, étapes attendues finies) ; à égalité, la plus prioritaire. La mise en boîte
 * d'un plat attend la fin de toutes ses cuissons. Deux moitiés de four seulement si leurs températures vont ensemble.
 *
 * `kitchen` : reprend un batch en cours, avec les heures réelles de ce qui est déjà lancé.
 */
export function schedule(todo: readonly Todo[], kitchen: Kitchen = { cookFree: 0, placed: [] }): BatchTask[] {
  const ends = new Map<string, number>();
  const free: Partial<Record<Resource, number[]>> = {};
  const oven: { temp: number; end: number }[] = [];
  const unitOf = (t: Todo) => {
    if (!t.resource) return { unit: undefined, at: 0 };
    const units = (free[t.resource] ??= Array<number>(RESOURCES[t.resource].capacity).fill(0));
    let unit = -1;
    for (const u of unitsFor(t)) if (unit < 0 || units[u]! < units[unit]!) unit = u;
    let at = units[unit]!;
    // Températures trop éloignées pour partager le four : on attend que l'autre plat en soit sorti.
    if (t.resource === "four") for (const o of oven) if (o.end > at && !ovenHalvesAgree(o.temp, ovenC(t))) at = o.end;
    return { unit, at };
  };
  const place = (t: BatchTask) => {
    ends.set(t.id, t.end);
    if (!t.resource) return;
    (free[t.resource] ??= Array<number>(RESOURCES[t.resource].capacity).fill(0))[t.unit ?? 0] = t.end;
    if (t.resource === "four") oven.push({ temp: ovenC(t), end: t.end });
  };
  for (const t of kitchen.placed) place({ ...t, unit: unitOf(t).unit });

  const known = new Set([...ends.keys(), ...todo.map((t) => t.id)]);
  const waits = todo.map((t) => ({ t, after: (t.after ?? []).filter((id) => known.has(id)) }));
  const cooking = waits.filter((x) => x.t.kind !== "assemblage").sort((x, y) => byPriority(x.t, y.t));
  const boxing = waits.filter((x) => x.t.kind === "assemblage");
  const isOpen = (x: { after: string[] }) => x.after.every((id) => ends.has(id));
  const earliest = (x: { t: Todo; after: string[] }) => x.after.reduce((m, id) => Math.max(m, ends.get(id)! + (x.t.restMin ?? 0)), 0);
  const out: BatchTask[] = [];
  let { cookFree } = kitchen;
  while (cooking.length > 0 || boxing.length > 0) {
    const ready = boxing.filter(isOpen).map((x) => ({ x, at: earliest(x) })).sort((a, b) => a.at - b.at || a.x.t.id.localeCompare(b.x.t.id));
    let best: { x: (typeof waits)[number]; start: number; unit: number | undefined } | null = null;
    for (const { x, at: from } of [...cooking.filter(isOpen).map((x) => ({ x, at: earliest(x) })), ...ready]) {
      const { t } = x;
      const { unit, at } = unitOf(t);
      const start = Math.max(cookFree, at, from);
      const b = best?.x.t;
      // Même appareil, même phase, même instant : la cuisson la plus courte d'abord. L'appareil finit au même moment, mais
      // la dernière cuisson est lancée plus tôt (trois sauces de 10 à 20 min avant 30 min de vapeur, et non après).
      const shorter = !!best && !!b && start === best.start && !!t.resource && t.resource === b.resource && t.phase === b.phase && t.kind !== "assemblage" && b.kind !== "assemblage" &&
        t.activeMin + t.autonomousMin < b.activeMin + b.autonomousMin;
      if (!best || start < best.start || shorter) best = { x, start, unit };
    }
    // Étapes qui s'attendent l'une l'autre (fiche mal remplie) : la première passe quand même.
    const { x, start, unit } = best ?? { x: (cooking[0] ?? boxing[0])!, start: cookFree, unit: undefined };
    const placed: BatchTask = { ...x.t, start, end: start + x.t.activeMin + x.t.autonomousMin, ...(unit !== undefined ? { unit } : {}) };
    place(placed);
    out.push(placed);
    cookFree = start + x.t.activeMin;
    const from = x.t.kind === "assemblage" ? boxing : cooking;
    from.splice(from.indexOf(x), 1);
  }
  return out;
}

type StarchInfo = { label: string; appliance: BatchAppliance; cookMin: number; roundCookedG?: number };
/**
 * Au-delà d'une fournée de panier vapeur (pommes de terre, plus lourdes à peser que le riz depuis le 12 décembre 2026) :
 * tout se cuit en une fois à l'eau, à la casserole, comme le riz de la semaine, plutôt qu'en deux fournées vapeur à la
 * suite qui bloquent le robot.
 */
const boiledInPot = (starch: Starch, cookedG: number | null) => {
  const { roundCookedG }: StarchInfo = STARCH_INFO[starch];
  return cookedG !== null && !!roundCookedG && cookedG > roundCookedG;
};

interface PlanDish {
  recipe: BatchRecipe;
  preparations: number;
  /** Libellés imposés (bases : grammes cuits, frigo / congélateur). */
  label?: string;
  assemblyLabel?: string;
}

function plan(dishes: readonly PlanDish[], starches: readonly { starch: Starch; cookedG: number | null }[]) {
  const todo: Todo[] = [];
  const batch = dishes.filter((d) => d.recipe.batch_cooking !== false);

  for (const p of batch) {
    const r = p.recipe;
    const mult = p.preparations > 1 ? ` (×${p.preparations})` : "";
    const steps = [
      { label: `${p.label ?? `${r.title}${mult}`}${r.egg_status === "athlete_seule" ? " 🥚 contient des œufs (portions sans le conjoint)" : ""}`, appliance: r.appliance as BatchAppliance, active: r.prep_active_min, auto: r.temps_cuisson_autonome_min, temp: r.oven_temp_c ?? null, kids: r.kids_task ?? null, first: false },
      ...(r.extra_tasks ?? []).map((t) => ({ label: `${t.label} — ${r.title}`, appliance: t.appliance as BatchAppliance, active: t.prep_active_min, auto: t.temps_cuisson_autonome_min, temp: t.oven_temp_c, kids: null, first: !!t.first })),
    ].flatMap((s, i) => (s.appliance === "aucun" && s.auto === 0 && s.active === 0 ? [] : [{ ...s, id: `${r.slug}#${i}` }]));
    // Cuisson dont la principale a besoin (lentilles d'un gratin) : elle passe avant.
    const first = steps.filter((s) => s.first).map((s) => s.id);
    for (const s of steps)
      todo.push({
        id: s.id, kind: "cuisson", phase: PHASE_OF[s.appliance], label: s.label, recipeSlug: r.slug, appliance: s.appliance,
        resource: RESOURCE_OF[s.appliance], activeMin: s.active, autonomousMin: s.auto, ovenTempC: s.temp, kidsTask: s.kids,
        ...(first.length > 0 && s.id === `${r.slug}#0` ? { after: first } : {}),
      });
    const vacuum = r.storage?.mode === "sous_vide";
    todo.push({
      id: `${r.slug}#assemblage`, kind: "assemblage", phase: 4,
      label: p.assemblyLabel ?? `Assembler, peser et ${vacuum ? "mettre sous vide" : r.storage?.mode === "congelateur" ? "congeler (au frigo : les portions servies dans les 2 jours)" : "mettre en boîtes"} — ${r.title}`,
      recipeSlug: r.slug, appliance: vacuum ? "foodsaver" : "aucun", resource: vacuum ? "foodsaver" : null,
      activeMin: ASSEMBLY_MIN, autonomousMin: 0, ovenTempC: null, kidsTask: null, after: steps.map((s) => s.id), ...(vacuum ? { restMin: COOL_BEFORE_VACUUM_MIN } : {}),
    });
  }

  for (const { starch, cookedG } of [...starches].sort((a, b) => a.starch.localeCompare(b.starch))) {
    const info: StarchInfo = STARCH_INFO[starch];
    const pot = boiledInPot(starch, cookedG);
    const appliance: BatchAppliance = pot ? "plaque_induction" : info.appliance;
    todo.push({
      id: `starch#${starch}`, kind: "feculent", phase: 2,
      label: `${cookedG === null ? info.label : `${pot ? info.label.replace(" (vapeur)", "") : info.label} — ${Math.round(cookedG)} g cuits pour la semaine`}${pot ? " (à l'eau, à la casserole : trop pour une fournée vapeur)" : ""}`,
      recipeSlug: null, appliance, resource: RESOURCE_OF[appliance], activeMin: STARCH_ACTIVE_MIN, autonomousMin: info.cookMin,
      ovenTempC: appliance === "air_fry" ? 200 : null, kidsTask: null,
    });
  }
  if (starches.length)
    todo.push({
      id: "starch#pesee", kind: "assemblage", phase: 4, label: "Portionner et peser les féculents Lego : 3 jours au frigo, les portions suivantes au congélateur (elles se réchauffent encore surgelées)",
      recipeSlug: null, appliance: "aucun", resource: null, activeMin: ASSEMBLY_MIN * starches.length, autonomousMin: 0,
      ovenTempC: null, kidsTask: "Remplir les boîtes de féculents sur la balance", after: todo.filter((t) => t.kind === "feculent").map((t) => t.id),
    });

  // Rôti à basse température : le reste du four ne peut pas chauffer en même temps. On le lance en premier ou en dernier,
  // selon ce qui laisse finir plus tôt celle qui cuisine.
  const ovens = todo.filter((t) => t.resource === "four");
  const cool = ovens.filter((t) => ovens.some((o) => ovenC(o) > ovenC(t) && !ovenHalvesAgree(ovenC(o), ovenC(t))));
  const tries = [schedule(todo)];
  if (cool.length > 0)
    tries.push(schedule(todo.map((t) => (cool.includes(t) ? { ...t, after: [...(t.after ?? []), ...ovens.filter((o) => !ovenHalvesAgree(ovenC(o), ovenC(t))).map((o) => o.id)] } : t))));
  const launchedAt = (tasks: readonly BatchTask[]) => tasks.filter((t) => t.kind !== "assemblage").reduce((m, t) => Math.max(m, t.start + t.activeMin), 0);
  const endOf = (tasks: readonly BatchTask[]) => tasks.reduce((m, t) => Math.max(m, t.end), 0);
  const placed = tries.reduce((a, b) => (launchedAt(b) < launchedAt(a) || (launchedAt(b) === launchedAt(a) && endOf(b) < endOf(a)) ? b : a));
  const launchedMin = launchedAt(placed);
  return {
    tasks: placed,
    totalMin: endOf(placed),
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

/** Temps en cuisine : travail cumulé, ou moment où tout est lancé si c'est plus tard. */
const busyMin = (plan: { activeMin: number; launchedMin?: number }): number => Math.max(plan.activeMin, plan.launchedMin ?? 0);
/** Face à l'objectif, des cuissons qui finissent au-delà de 5 h (longs mijotés en file sur la même cocotte) comptent comme un dépassement. */
export const batchWork = (plan: { activeMin: number; launchedMin?: number; totalMin: number }, maxWorkMin: number): number =>
  Math.max(busyMin(plan), plan.totalMin > BATCH_END_MAX_MIN ? maxWorkMin + plan.totalMin - BATCH_END_MAX_MIN : 0);

/** Temps que le mini-batch du mercredi doit au moins retirer au dimanche : pour moins, il ne vaut pas une séance de plus. */
export const MIDWEEK_RELIEF_MIN = 15;
/** Le batch du dimanche ; allégé par le mercredi (`lighter`) seulement s'il dépasse l'objectif sans lui, et s'il y gagne vraiment. */
export function withMidweek(alone: BatchPlan, lighter: () => BatchPlan | undefined, maxWorkMin: number): BatchPlan {
  const shared = busyMin(alone) > maxWorkMin ? lighter() : undefined;
  return shared && busyMin(alone) - busyMin(shared) >= MIDWEEK_RELIEF_MIN ? shared : alone;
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
  /** Féculents repas par repas, pour les boîtes. */
  starchMeals?: readonly StarchMeal[];
  /** Jour du batch, s'il a été déplacé. */
  batchDay?: IsoDate;
}): BatchPlan {
  const bases = input.bases ?? [];
  const rawFor = (n: BaseNeed, cookedG: number) =>
    n.base.ingredients.map((ing) => {
      const l = canonicalLine(ing.name, ing.quantity, ing.unit, true);
      return { name: l.name, unit: l.unit, scope: ing.scope, quantity: kitchenUp((l.quantity * cookedG) / n.base.base_yield_g!, l.unit) };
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
  const starches = [...input.starchCookedG.entries()].filter(([, g]) => g > 0).map(([starch, cookedG]) => ({ starch, cookedG }));
  const p = plan(dishes, starches);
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
    starches: starches.map((s) => ({ ...s, pot: boiledInPot(s.starch, s.cookedG), boxes: starchBoxes((input.starchMeals ?? []).filter((m) => m.starch === s.starch), input.batchDay) })),
    dishes: [
      ...[...input.preparations]
        .sort((a, b) => a.recipe.slug.localeCompare(b.recipe.slug))
        .map((d) => ({
          slug: d.recipe.slug, title: d.recipe.title, preparations: d.preparations, meals: d.occurrences, ingredients: preparationIngredients(d),
          batch: d.recipe.batch_cooking, cookMin: d.recipe.prep_active_min + d.recipe.temps_cuisson_autonome_min,
          ...(d.recipe.batch_cooking === false && d.recipe.ingredients.some((i) => i.base) ? { assembly: true } : {}),
          ...(d.recipe.batch_cooking !== false ? { boxes: dishBoxes(d, input.batchDay) } : {}),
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
        boxes: baseBoxes({ ...n, vacuum: n.base.storage?.mode === "sous_vide" }),
      })),
    ],
    ...(mids.length && input.midweekDate
      ? {
          midweek: {
            date: input.midweekDate,
            activeMin: mids.reduce((s, n) => s + n.base.prep_active_min * cookingRounds(n.base, n.midweekG), 0),
            items: mids.map((n) => ({
              slug: n.base.slug, title: n.base.title, cookedG: n.midweekG, dates: n.midweekDates, byDate: n.midweekByDate,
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

/** Le mini-batch du mercredi, comme un batch à part : ses cuissons dans l'ordre, puis un sachet par jour. */
export function midweekPlan(mid: NonNullable<BatchPlan["midweek"]>, recipes: ReadonlyMap<string, BaseNeed["base"]>): BatchPlan {
  const bases = mid.items.flatMap((m): BaseNeed[] => {
    const base = recipes.get(m.slug);
    return base?.base_yield_g
      ? [{
          base, cookedG: m.cookedG, factor: m.cookedG / base.base_yield_g, fridgeG: m.cookedG, fridgeByDate: m.byDate ?? {},
          freezerG: 0, frozenDates: [], frozenByDate: {}, midweekG: 0, midweekDates: [], midweekByDate: {}, users: [],
        }]
      : [];
  });
  return scheduleBatch({ preparations: [], starchCookedG: new Map(), bases, batchDay: mid.date });
}
