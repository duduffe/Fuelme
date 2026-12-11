import { STARCH_INFO } from "./constants";
import type { DayPlan } from "./dayPlan";
import { formatDuration } from "./fuelingText";
import type { Recipe } from "./recipe.schema";
import { hasAssumedStart, type SessionEval } from "./sessions";
import type { HHMM } from "./time";
import type { DayColor, MealSlot } from "./types";

const hour = (t: HHMM) => t.replace(":", " h ");
const range = ([a, b]: readonly [number, number]) => (a === b ? `${a}` : `${a}–${b}`);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const COLOR_NAME: Record<DayColor, string> = { vert: "Jour Vert", jaune: "Jour Jaune", rouge: "Jour Rouge" };

/**
 * Résumé de la journée pour le bandeau de l'accueil (Athlète, 11 décembre 2026 : « un résumé de la journée
 * en haut : séance à faire à quelle heure, combien de collations ») : quelques lignes courtes, ce qu'il y a
 * à faire et rien d'autre (pas de cibles chiffrées).
 */
export function daySummary(plan: DayPlan, extra: { thawTonight?: readonly string[] } = {}): string[] {
  const out: string[] = [];
  const sessions = plan.sessions.filter((e) => e.category === "cardio" || e.category === "strength");
  if (sessions.length === 0) out.push("Pas de séance aujourd'hui");
  for (const e of sessions) {
    const state = e.workout.status === "completed" ? " · faite" : hasAssumedStart(e.workout) ? " · horaire supposé" : "";
    out.push(`Séance à ${hour(e.start)} : « ${e.workout.title} » (${formatDuration(e.workout.durationMin)})${state}`);
  }
  for (const f of plan.intraFueling) out.push(`Pendant « ${f.title} » : ${range(f.totalCarbsG)} g de glucides`);

  const count = (kinds: readonly string[]) => plan.intakes.filter((i) => kinds.includes(i.kind)).length;
  const meals = count(["petit_dejeuner", "dejeuner", "diner"]);
  const snacks = count(["collation"]);
  const before = count(["tampon", "tampon_seance", "pont"]);
  const shakers = count(["shaker"]);
  const parts = [plural(meals, "repas", "repas"), ...(snacks ? [plural(snacks, "collation", "collations")] : [])];
  const extras = [
    ...(before ? [plural(before, "prise avant l'effort", "prises avant l'effort")] : []),
    ...(shakers ? [plural(shakers, "shaker après la séance", "shakers après les séances")] : []),
  ];
  out.push(`À manger : ${parts.join(" et ")}${extras.length ? `, plus ${extras.join(" et ")}` : ""}`);

  if (plan.j1.active) out.push(`Ce soir : dîner de ${COLOR_NAME[plan.dinnerColor]}, pour la séance de demain`);
  if (plan.lateDinner) out.push(`Dîner décalé à ${hour(plan.lateDinner.time)}, après la séance`);
  // Déjà rédigé (« Sortir « … » du congélateur ce soir (déjeuner) ») : repris tel quel.
  for (const t of extra.thawTonight ?? []) out.push(t);
  return out;
}

type BagRecipe = Pick<Recipe, "title"> & { starch_included?: boolean; lego?: { starch_options: readonly (keyof typeof STARCH_INFO)[] } };

/**
 * « Dans mon sac » un jour de Bureau (Athlète, 11 décembre 2026 : « quoi mettre dans mon sac pour soutenir
 * mon corps ou mon effort ») : ce qui se mange ou se boit hors de la maison ce jour-là. Vide hors Bureau.
 */
export function officeBag(plan: DayPlan, recipes: Partial<Record<MealSlot, BagRecipe | null | undefined>>): string[] {
  if (!plan.isOfficeDay) return [];
  const out: string[] = [];
  const intake = (k: string) => plan.intakes.find((i) => i.kind === k);
  const breakfast = recipes.petit_dejeuner;
  if (breakfast) out.push(`Petit-déjeuner : ${breakfast.title}`);
  const lunch = recipes.dejeuner;
  const starch = intake("dejeuner")?.starch;
  const kind = lunch?.lego?.starch_options[0];
  if (lunch)
    out.push(`Boîte du déjeuner : ${lunch.title}${lunch.starch_included ? " (plat complet)" : starch ? ` + ${starch.value} g de ${(kind ? STARCH_INFO[kind].label : "féculents").toLowerCase()} (poids cuit)` : ""}`);
  else out.push("Déjeuner : aucun plat prévu au menu");
  const snack = recipes.collation;
  if (snack) out.push(`Collation : ${snack.title}`);
  for (const k of ["tampon", "tampon_seance", "pont"]) {
    const i = intake(k);
    const what = i?.notes[0]?.split(" — ")[0];
    if (i && what) out.push(`${i.label} de ${hour(i.time)} : ${what}`);
  }
  const shaker = intake("shaker");
  if (shaker) out.push(`Shaker vide + ${shaker.protein.value} g de Clear Whey / HiPRO, pour après la séance`);
  for (const f of plan.intraFueling) out.push(`Pour « ${f.title} » : ${range(f.totalCarbsG)} g de glucides (gels ou boisson)`);
  // Toujours dans le sac (« je prendrai des électrolytes dans mon sac, comme ça je serai toujours prête ») ; pas de rappel d'hydratation.
  out.push("Électrolytes");
  return out;
}

/**
 * Chronologie du jour : les prises (par leur rang dans `plan.intakes`) et les séances, à leur heure. À heure
 * égale, la prise passe avant la séance. Une séance zappée reste à sa place (pour pouvoir la rétablir).
 */
export function dayTimeline(plan: Pick<DayPlan, "intakes" | "sessions">): ({ time: HHMM; k: number; session: null } | { time: HHMM; k: -1; session: SessionEval })[] {
  return [
    ...plan.intakes.map((i, k) => ({ time: i.time, k, session: null })),
    ...plan.sessions.map((e) => ({ time: e.start, k: -1 as const, session: e })),
  ].sort((a, b) => a.time.localeCompare(b.time) || Number(!!a.session) - Number(!!b.session) || a.k - b.k);
}
