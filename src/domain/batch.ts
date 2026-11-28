import { STARCH_INFO } from "./constants";
import { PHASE_BY_APPLIANCE, type Appliance } from "./recipe.schema";
import { preparationIngredients, type Preparation, type Starch } from "./shopping";

/** Appareils des tâches féculents (en plus de ceux des recettes). */
export type BatchAppliance = Appliance | "monsieur_cuisine_varoma" | "plaque_induction";

export const PHASES = [
  { phase: 1, offsetMin: 0, title: "Cuissons longues autonomes", detail: "Cocotte Doufeu, four basse température 80 °C" },
  { phase: 2, offsetMin: 20, title: "Cuissons simultanées", detail: "Four 180 °C / Air Fry, Monsieur Cuisine (bol + Varoma), féculents Lego" },
  { phase: 3, offsetMin: 50, title: "Saisies minute", detail: "Wok inox, poêle fonte sur induction" },
  { phase: 4, offsetMin: 75, title: "Assemblage & conservation", detail: "Assemblage Lego, pesée des portions, mise sous vide FoodSaver" },
] as const;
export type Phase = (typeof PHASES)[number]["phase"];

/** Parc électroménager : nombre d'unités utilisables en parallèle. */
export const RESOURCES = {
  four: { label: "Four Samsung Dual Cook", capacity: 2 },
  doufeu: { label: "Cocotte Doufeu", capacity: 1 },
  mcc_bol: { label: "Monsieur Cuisine (bol)", capacity: 1 },
  mcc_varoma: { label: "Monsieur Cuisine (Varoma)", capacity: 1 },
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
  monsieur_cuisine_varoma: "mcc_varoma",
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
  phases: { phase: Phase; offsetMin: number; title: string; detail: string; tasks: BatchTask[] }[];
  /** Quantités à cuire par plat (identiques à la liste de courses : facteur foyer appliqué). */
  dishes?: { slug: string; title: string; preparations: number; ingredients: ReturnType<typeof preparationIngredients> }[];
  totalMin: number;
  activeMin: number;
}

interface PendingTask extends Omit<BatchTask, "start" | "end"> {
  earliest: number;
}

const ASSEMBLY_MIN = 5;

/**
 * Ordonnanceur déterministe : tâches triées par phase puis `temps_cuisson_autonome_min` décroissant,
 * placées au plus tôt à l'ouverture de leur phase (T+0 / 20 / 50 / 75) et dès qu'une unité de
 * l'appareil est libre. L'assemblage d'une recette attend la fin de toutes ses cuissons.
 */
export function scheduleBatch(input: {
  preparations: readonly Preparation[];
  starchCookedG: ReadonlyMap<Starch, number>;
}): BatchPlan {
  const pending: PendingTask[] = [];
  const offset = (p: Phase) => PHASES.find((x) => x.phase === p)!.offsetMin;

  for (const p of input.preparations) {
    const r = p.recipe;
    if (!r.batch_cooking) continue;
    const mult = p.preparations > 1 ? ` (×${p.preparations})` : "";
    const steps = [
      { label: `${r.title}${mult}${r.egg_status === "athlete_seule" ? " 🥚 contient des œufs (portions sans le conjoint)" : ""}`, appliance: r.appliance as BatchAppliance, active: r.prep_active_min, auto: r.temps_cuisson_autonome_min, temp: r.oven_temp_c, kids: r.kids_task },
      ...r.extra_tasks.map((t) => ({ label: `${t.label} — ${r.title}`, appliance: t.appliance as BatchAppliance, active: t.prep_active_min, auto: t.temps_cuisson_autonome_min, temp: t.oven_temp_c, kids: null })),
    ];
    steps.forEach((s, i) => {
      if (s.appliance === "aucun" && s.auto === 0 && s.active === 0) return;
      const phase = PHASE_OF[s.appliance];
      pending.push({
        id: `${r.slug}#${i}`, kind: "cuisson", phase, label: s.label, recipeSlug: r.slug, appliance: s.appliance,
        resource: RESOURCE_OF[s.appliance], activeMin: s.active, autonomousMin: s.auto, ovenTempC: s.temp, kidsTask: s.kids,
        earliest: offset(phase),
      });
    });
  }

  for (const [starch, cooked] of [...input.starchCookedG.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (cooked <= 0) continue;
    const info = STARCH_INFO[starch];
    pending.push({
      id: `starch#${starch}`, kind: "feculent", phase: 2, label: `${info.label} — ${Math.round(cooked)} g cuits pour la semaine`,
      recipeSlug: null, appliance: info.appliance, resource: RESOURCE_OF[info.appliance], activeMin: 5, autonomousMin: info.cookMin,
      ovenTempC: info.appliance === "air_fry" ? 200 : null, kidsTask: null, earliest: offset(2),
    });
  }

  pending.sort(
    (a, b) => a.phase - b.phase || b.autonomousMin - a.autonomousMin || a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id),
  );

  const free: Record<string, number[]> = {};
  const place = (t: PendingTask): BatchTask => {
    let start = t.earliest;
    let unit = -1;
    if (t.resource) {
      const units = (free[t.resource] ??= Array(RESOURCES[t.resource].capacity).fill(0) as number[]);
      unit = units.indexOf(Math.min(...units));
      start = Math.max(start, units[unit]!);
    }
    const end = start + t.activeMin + t.autonomousMin;
    if (t.resource) free[t.resource]![unit] = end;
    const { earliest: _, ...rest } = t;
    return { ...rest, start, end };
  };

  const placed = pending.map(place);

  // Assemblage Lego + pesée + conservation, après toutes les cuissons de la recette (décalage des cuissons longues).
  const assemblies: PendingTask[] = [];
  for (const p of input.preparations) {
    const r = p.recipe;
    if (!r.batch_cooking) continue;
    const done = Math.max(offset(4), ...placed.filter((t) => t.recipeSlug === r.slug).map((t) => t.end));
    const vacuum = r.storage?.mode === "sous_vide";
    assemblies.push({
      id: `${r.slug}#assemblage`, kind: "assemblage", phase: 4,
      label: `Assembler, peser et ${vacuum ? "mettre sous vide" : r.storage?.mode === "congelateur" ? "congeler" : "mettre en boîtes"} — ${r.title}`,
      recipeSlug: r.slug, appliance: vacuum ? "foodsaver" : "aucun", resource: vacuum ? "foodsaver" : null,
      activeMin: ASSEMBLY_MIN * p.preparations, autonomousMin: 0, ovenTempC: null, kidsTask: null, earliest: done,
    });
  }
  const starchDone = placed.filter((t) => t.kind === "feculent").map((t) => t.end);
  if (starchDone.length)
    assemblies.push({
      id: "starch#pesee", kind: "assemblage", phase: 4, label: "Portionner et peser les féculents Lego",
      recipeSlug: null, appliance: "aucun", resource: null, activeMin: ASSEMBLY_MIN * starchDone.length, autonomousMin: 0,
      ovenTempC: null, kidsTask: "Remplir les boîtes de féculents sur la balance", earliest: Math.max(offset(4), ...starchDone),
    });
  assemblies.sort((a, b) => a.earliest - b.earliest || a.id.localeCompare(b.id));
  const all = [...placed, ...assemblies.map(place)];

  return {
    phases: PHASES.map((ph) => ({
      ...ph,
      tasks: all.filter((t) => t.phase === ph.phase).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)),
    })),
    totalMin: all.reduce((m, t) => Math.max(m, t.end), 0),
    activeMin: all.reduce((s, t) => s + t.activeMin, 0),
    dishes: [...input.preparations]
      .sort((a, b) => a.recipe.slug.localeCompare(b.recipe.slug))
      .map((p) => ({ slug: p.recipe.slug, title: p.recipe.title, preparations: p.preparations, ingredients: preparationIngredients(p) })),
  };
}
