import { COMMUTE_RULES, STARCH_INFO, clearWheyPowderG } from "./constants";
import type { DayPlan } from "./dayPlan";
import { formatDuration } from "./fuelingText";
import { plateOf } from "./plate";
import type { Recipe } from "./recipe.schema";
import type { SessionEval } from "./sessions";
import type { HHMM } from "./time";
import type { DayColor, MealSlot } from "./types";

const hour = (t: HHMM) => t.replace(":", " h ");
const range = ([a, b]: readonly [number, number]) => (a === b ? `${a}` : `${a}–${b}`);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const COLOR_NAME: Record<DayColor, string> = { vert: "Jour Vert", jaune: "Jour Jaune", rouge: "Jour Rouge" };

/**
 * Résumé de la journée pour le bandeau de l'accueil : trois lignes courtes au plus (Athlète, 12 décembre
 * 2026 : bandeau « trop gros »). Les séances et leur heure ; puis, par priorité, le plat à sortir du
 * congélateur ce matin, le dîner renforcé de la veille d'une grosse séance, le dîner décalé. Le nombre de
 * repas et de collations n'est rappelé que hors Bureau (au Bureau, « Dans mon sac » le dit déjà). Les
 * glucides de séance sont dans la carte de la séance.
 */
export function daySummary(plan: DayPlan, extra: { thawMorning?: readonly string[] } = {}): string[] {
  const sessions = plan.sessions.filter((e) => (e.category === "cardio" || e.category === "strength") && e.workout.status !== "skipped");
  const one = (e: SessionEval) => `${hour(e.start)} ${e.workout.title} (${formatDuration(e.workout.durationMin)})${e.workout.status === "completed" ? " ✓" : ""}`;
  const out = [sessions.length === 0 ? "Pas de séance aujourd'hui" : `${sessions.length > 1 ? "Séances" : "Séance"} : ${sessions.map(one).join(" · ")}`];
  const more: string[] = [...(extra.thawMorning ?? [])];
  if (plan.j1.active) more.push(`Ce soir : dîner de ${COLOR_NAME[plan.dinnerColor]}, pour la séance de demain`);
  if (plan.lateDinner) more.push(`Dîner décalé à ${hour(plan.lateDinner.time)}, après la séance`);
  if (!plan.isOfficeDay && !plan.isTravelDay) {
    const count = (kinds: readonly string[]) => plan.intakes.filter((i) => kinds.includes(i.kind)).length;
    const snacks = count(["collation"]);
    more.push(`${count(["petit_dejeuner", "dejeuner", "diner"])} repas${snacks ? ` et ${plural(snacks, "collation", "collations")}` : ""}`);
  }
  return [...out, ...more.slice(0, 2)];
}

type BagRecipe = Pick<Recipe, "title"> & { starch_included?: boolean; lego?: { starch_options: readonly (keyof typeof STARCH_INFO)[] }; ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number };

/** Une chose à mettre dans le sac : clé stable, libellé court (bouton), texte complet. */
export interface BagItem {
  key: string;
  label: string;
  text: string;
}

/**
 * « Dans mon sac » un jour de Bureau (Athlète, 11 décembre 2026 : « quoi mettre dans mon sac pour soutenir
 * mon corps ou mon effort ») : ce qui se mange ou se boit hors de la maison ce jour-là. Vide hors Bureau.
 */
export function officeBagItems(plan: DayPlan, recipes: Partial<Record<MealSlot, BagRecipe | null | undefined>>): BagItem[] {
  if (!plan.isOfficeDay) return [];
  const out: BagItem[] = [];
  const put = (key: string, label: string, text: string) => out.push({ key, label, text });
  const intake = (k: string) => plan.intakes.find((i) => i.kind === k);
  const plate = (slot: MealSlot) => { const i = intake(slot); return i ? plateOf(i, recipes[slot]) : null; };
  const withNuts = (slot: MealSlot) => { const nuts = plate(slot)?.nuts; return nuts ? `, avec ${nuts}` : ""; };
  const breakfast = recipes.petit_dejeuner;
  if (breakfast) put("petit_dejeuner", "Petit-déj", `Petit-déjeuner : ${breakfast.title}${withNuts("petit_dejeuner")}`);
  const lunch = recipes.dejeuner;
  const side = plate("dejeuner");
  if (lunch) put("dejeuner", "Boîte déjeuner", `Boîte du déjeuner : ${lunch.title}${lunch.starch_included ? " (plat complet)" : side?.starch ? ` + ${side.starch} (poids cuit)` : ""}`);
  else put("dejeuner", "Déjeuner", "Déjeuner : aucun plat prévu au menu");
  // L'huile voyage à part : les crudités restent croquantes.
  if (side?.starter) put("entree", side.starter.startsWith("crudités") ? "Crudités" : "Huile", `Entrée du déjeuner : ${side.starter}${side.starter.includes("huile") ? ", dans un petit pot" : ""}`);
  if (side?.dessert) put("dessert", "Dessert", `Dessert du déjeuner : ${side.dessert}`);
  const snack = recipes.collation;
  if (snack) put("collation", "Collation", `Collation : ${snack.title}${withNuts("collation")}`);
  for (const [k, label] of [["tampon", "Tampon"], ["tampon_seance", "Mini-tampon"], ["pont", "Pont liquide"]] as const) {
    const i = intake(k);
    const what = i?.notes[0]?.split(" — ")[0];
    // Le tampon pris à la maison avant le départ (7 h 00, vélotaf à 7 h 15) n'a rien à faire dans le sac.
    if (i && what && i.time >= COMMUTE_RULES.outbound) put(k, label, `${i.label} de ${hour(i.time)} : ${what}`);
  }
  const shaker = intake("shaker");
  if (shaker) put("shaker", "Shaker + whey", `Shaker vide + ${clearWheyPowderG(shaker.protein.value)} g de Clear Whey (${shaker.protein.value} g de protéines), pour après la séance`);
  for (const [n, f] of plan.intraFueling.entries()) put(`glucides_${n + 1}`, plan.intraFueling.length > 1 ? `Glucides séance ${n + 1}` : "Glucides séance", `Pour « ${f.title} » : ${range(f.totalCarbsG)} g de glucides (gels ou boisson)`);
  // Toujours dans le sac (« je prendrai des électrolytes dans mon sac, comme ça je serai toujours prête ») ; pas de rappel d'hydratation.
  put("electrolytes", "Électrolytes", "Électrolytes");
  return out;
}

export const officeBag = (...args: Parameters<typeof officeBagItems>): string[] => officeBagItems(...args).map((i) => i.text);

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
