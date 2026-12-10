import type { BatchPlan, BatchTask } from "./batch";
import { parseSteps, type CookStep } from "./cookView";
import { normalizeText } from "./text";

/** Étapes d'une recette réparties pour le batch : avant / pendant la cuisson, puis après (finition, mise en boîte). */
export interface StepPhases {
  before: CookStep[];
  after: CookStep[];
}

const TAG_RE = /^\[(prep|cuisson|fin)\]\s*/i;
const FINISH_RE = /\b(sous vide|mettre en boite|en boites?|repartir|portionner|congeler|trancher|effilocher|au moment de servir|servir)\b/;

/**
 * Répartit les étapes d'une fiche. Marquage facultatif en début de ligne : `[prep]`, `[cuisson]`, `[fin]`.
 * Sans marquage : l'étape de cuisson est celle qui cite la plus longue durée (si la recette cuit seule) ;
 * ce qui suit est la finition. Sans durée : les dernières étapes de rangement (« répartir », « sous vide »…)
 * sont la finition. Dans le doute, tout est « avant » : rien n'est jamais perdu.
 */
export function stepPhases(r: { steps_md: string | null | undefined; temps_cuisson_autonome_min: number }): StepPhases {
  const raw = parseSteps(r.steps_md);
  const tags = raw.map((s) => TAG_RE.exec(s.text)?.[1]?.toLowerCase() ?? null);
  const steps = raw.map((s) => ({ ...s, text: s.text.replace(TAG_RE, "") }));
  if (tags.some(Boolean)) {
    // Une étape sans marquage suit la précédente.
    let current = "prep";
    const phase = tags.map((t) => (current = t ?? current));
    return { before: steps.filter((_, i) => phase[i] !== "fin"), after: steps.filter((_, i) => phase[i] === "fin") };
  }
  let cut = steps.length;
  if (r.temps_cuisson_autonome_min > 0) {
    let best = -1;
    let bestMin = 0;
    steps.forEach((s, i) => {
      const m = Math.max(0, ...s.timers);
      if (m >= bestMin && m > 0) { best = i; bestMin = m; }
    });
    if (best >= 0) cut = best + 1;
  }
  // Étapes de rangement en fin de fiche.
  while (cut > 1 && cut === steps.length && FINISH_RE.test(normalizeText(steps[cut - 1]!.text)) && steps[cut - 1]!.timers.length === 0) cut -= 1;
  return { before: steps.slice(0, cut), after: steps.slice(cut) };
}

export interface RunbookItem {
  id: string;
  /** Minutes depuis le début du batch. */
  at: number;
  kind: "cuisson" | "feculent" | "boite";
  title: string;
  recipeSlug: string | null;
  appliance: BatchTask["appliance"];
  ovenTempC: number | null;
  activeMin: number;
  /** Cuisson qui tourne seule ensuite (0 : rien à attendre). */
  autonomousMin: number;
  /** Fin de la cuisson (minutes depuis le début). */
  readyAt: number;
  /** Étapes concrètes de la fiche à faire maintenant (vide : le titre suffit). */
  steps: string[];
  /** Cuisson principale : la suite de la fiche (fin de cuisson, finition), rappelée à la mise en boîte. */
  later: string[];
  /** Pesées (cuisson principale d'un plat ou d'une base). */
  ingredients: { name: string; quantity: number; unit: string }[];
  /** Ce qui cuit tout seul pendant ce temps : libellé et fin. */
  running: { label: string; readyAt: number }[];
  /** Temps mort avant cette tâche (rien à faire, les cuissons tournent). */
  waitBeforeMin: number;
  kidsTask: string | null;
}

/**
 * Déroulé unique du batch : les tâches de l'ordonnanceur dans l'ordre réel (heure de début), chacune avec
 * les étapes de sa fiche (préparation et lancement au début de la cuisson, finition à la mise en boîte),
 * ses pesées, ce qui tourne pendant ce temps et les temps morts.
 */
export function batchRunbook(
  plan: Pick<BatchPlan, "phases" | "dishes">,
  recipes: ReadonlyMap<string, { steps_md: string | null; temps_cuisson_autonome_min: number }>,
): RunbookItem[] {
  const tasks = plan.phases.flatMap((p) => p.tasks).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const dishes = new Map((plan.dishes ?? []).map((d) => [d.slug, d]));
  let busyUntil = 0;
  return tasks.map((t) => {
    const recipe = t.recipeSlug ? recipes.get(t.recipeSlug) : undefined;
    const phases = recipe ? stepPhases(recipe) : { before: [], after: [] };
    const main = t.kind === "cuisson" && t.id.endsWith("#0");
    const steps = main ? phases.before : t.kind === "assemblage" ? phases.after : [];
    const waitBeforeMin = Math.max(0, t.start - busyUntil);
    busyUntil = Math.max(busyUntil, t.start + t.activeMin);
    return {
      id: t.id,
      at: t.start,
      kind: t.kind === "assemblage" ? "boite" : t.kind,
      title: t.label,
      recipeSlug: t.recipeSlug,
      appliance: t.appliance,
      ovenTempC: t.ovenTempC,
      activeMin: t.activeMin,
      autonomousMin: t.autonomousMin,
      readyAt: t.end,
      steps: steps.map((s) => s.text),
      later: main ? phases.after.map((s) => s.text) : [],
      ingredients: main ? mergeIngredients(dishes.get(t.recipeSlug ?? "")?.ingredients ?? []) : [],
      running: tasks
        .filter((o) => o.id !== t.id && o.autonomousMin > 0 && o.start + o.activeMin <= t.start && o.end > t.start)
        .map((o) => ({ label: o.label, readyAt: o.end })),
      waitBeforeMin,
      kidsTask: t.kidsTask,
    };
  });
}

/** Même ingrédient sur deux lignes (part famille + supplément athlète) : une seule pesée. */
function mergeIngredients(list: readonly { name: string; quantity: number; unit: string }[]): RunbookItem["ingredients"] {
  const out: RunbookItem["ingredients"] = [];
  for (const { name, quantity, unit } of list) {
    const same = out.find((x) => x.name === name && x.unit === unit);
    if (same) same.quantity += quantity;
    else out.push({ name, quantity, unit });
  }
  return out;
}

/** « 14:35 » : heure réelle d'un moment du batch, à partir de l'heure de début (minuit dépassé : on continue). */
export function runbookClock(startHHMM: string, atMin: number): string {
  const [h, m] = startHHMM.split(":").map(Number);
  const total = (((h ?? 0) * 60 + (m ?? 0) + atMin) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
