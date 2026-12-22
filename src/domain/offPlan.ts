import type { DayPlan, Intake } from "./dayPlan";
import { MEAL_SLOTS, type MealSlot } from "./types";

/**
 * « J'ai mangé autre chose » (Athlète, 22 décembre 2026) : un resto, un apéro ou un repas de fête se note en deux
 * touches, sans calories. L'appli dit ensuite quoi manger, **sans compensation** : jamais un repas sauté ni une
 * portion imposée plus petite. Le plan, les courses et la carte du conjoint ne changent pas.
 */
export const OFF_PLAN_SIZES = ["leger", "normal", "copieux"] as const;
export type OffPlanSize = (typeof OFF_PLAN_SIZES)[number];
export const OFF_PLAN_LABEL: Record<OffPlanSize, string> = { leger: "Léger", normal: "Normal", copieux: "Copieux" };
export const isOffPlanSize = (s: unknown): s is OffPlanSize => (OFF_PLAN_SIZES as readonly unknown[]).includes(s);

/** Clé de journal d'un extra pris en dehors des repas (« extra », « extra#2 »…), 9 par jour au plus. */
export const EXTRA_KEY = "extra";
export const isExtraKey = (key: string) => key.split("#")[0] === EXTRA_KEY;
export function nextExtraKey(used: Iterable<string>): string | null {
  const taken = new Set(used);
  for (let n = 1; n <= 9; n++) {
    const key = n === 1 ? EXTRA_KEY : `${EXTRA_KEY}#${n}`;
    if (!taken.has(key)) return key;
  }
  return null;
}

const NAME: Record<MealSlot, string> = { petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation", diner: "dîner" };
const clock = (t: string) => t.replace(/^0/, "").replace(":", " h ");
const isMain = (i: Pick<Intake, "kind">) => (MEAL_SLOTS as readonly string[]).includes(i.kind);

/** Repas qui nourrit une séance (juste après, avant une séance dure, Jour Rouge ou veille de grosse séance). */
function feedsSession(plan: Pick<DayPlan, "lunchColor" | "dinnerColor" | "j1">, i: Intake): boolean {
  const color = i.kind === "diner" ? plan.dinnerColor : plan.lunchColor;
  return i.postEffort || i.lowFat || !!i.riche?.preEffort || !!i.riche?.raceSoon || color === "rouge" || (i.kind === "diner" && plan.j1.active);
}

export interface OffPlanAdvice {
  /** Prochain repas, en une ligne. */
  next: string;
  /** Comment le prendre. */
  tips: string[];
}

/**
 * Quoi manger après un écart. `time` : heure de l'écart ; `logged` : prises déjà cochées. Sans autre repas
 * aujourd'hui, la suite est le petit-déjeuner de demain.
 */
export function offPlanAdvice(a: {
  plan: Pick<DayPlan, "intakes" | "lunchColor" | "dinnerColor" | "j1">;
  size: OffPlanSize;
  time: string;
  logged: ReadonlySet<string>;
  tomorrowBreakfast: string | null;
}): OffPlanAdvice {
  const next = a.plan.intakes.find((i) => isMain(i) && i.time > a.time && !i.locked && !a.logged.has(i.kind));
  if (!next) {
    const tips = ["Rien à rattraper : tu reprends simplement ta routine."];
    if (a.size === "copieux") tips.push("La balance peut monter un peu demain : c'est surtout de l'eau et du sel.");
    if (a.size === "leger") tips.push("Encore faim ce soir ? Un skyr et un fruit.");
    return { next: `La suite : demain, petit-déjeuner${a.tomorrowBreakfast ? ` à ${clock(a.tomorrowBreakfast)}` : ""}, comme d'habitude.`, tips };
  }
  const tips: string[] = [];
  if (feedsSession(a.plan, next)) tips.push("Garde ta portion entière : elle nourrit ta séance.");
  else if (a.size === "copieux") tips.push(next.starch ? "Moins faim ? Garde les protéines et les légumes, et prends des féculents selon ta faim." : "Moins faim ? Garde surtout les protéines.");
  else tips.push("Ta portion habituelle, à ta faim.");
  tips.push(a.size === "leger" ? "Faim avant ? Prends un skyr et un fruit." : "Ne saute rien pour compenser.");
  return { next: `Prochain repas : ${NAME[next.kind as MealSlot]} à ${clock(next.time)}, comme prévu.`, tips };
}
