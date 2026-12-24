import { fractionText, mealShares } from "./servings";
import type { Preparation, Starch } from "./shopping";
import { needsThaw, starchFrozenOn } from "./storage";
import { weekdayName, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/** Une boîte du batch : pour quel repas, quelle part, et où elle va. */
export interface Box {
  /** « Ta boîte de mardi midi », « Le dîner de jeudi ». */
  label: string;
  /** « un cinquième du plat », « le reste », « 180 g ». */
  amount: string;
  /** « mardi », pour la ranger. */
  day: string;
  freezer: boolean;
}

/** Grammes d'un féculent cuits au batch pour un repas de l'Athlète. */
export interface StarchMeal {
  starch: Starch;
  date: IsoDate;
  slot: MealSlot;
  cookedG: number;
}

const WHEN: Record<MealSlot, string> = { petit_dejeuner: "matin", dejeuner: "midi", collation: "après-midi", diner: "soir" };

type Meal = NonNullable<Preparation["meals"]>[number];

const isAlone = (m: Meal) => (m.athlete ?? true) && m.weight <= 1 + 1e-9;
function labelOf(m: Meal): string {
  const day = weekdayName(m.date);
  if (m.slot === "petit_dejeuner") return `Ton petit-déjeuner de ${day}`;
  if (m.slot === "collation") return `Ta collation de ${day}`;
  return isAlone(m) ? `Ta boîte de ${day} ${WHEN[m.slot]}` : `Le ${m.slot === "diner" ? "dîner" : "déjeuner"} de ${day}`;
}

/** Les boîtes d'un plat du batch, une par repas : tes parts d'abord, puis la plus grande, qui prend le reste. */
export function dishBoxes(p: Preparation, batchDay?: IsoDate): Box[] {
  const shares = mealShares(p);
  const meals = (p.meals ?? []).map((m, i) => ({ m, share: shares[i]!, freezer: needsThaw(p.recipe, m.date, batchDay) }));
  const rank = (x: (typeof meals)[number]) => Number(!isAlone(x.m));
  meals.sort((a, b) => rank(a) - rank(b) || a.m.date.localeCompare(b.m.date));
  const equal = meals.length > 1 && meals.every((x) => Math.abs(x.share - meals[0]!.share) < 0.02);
  return meals.map(({ m, share, freezer }, i) => ({
    label: labelOf(m), day: weekdayName(m.date), freezer,
    amount: meals.length === 1 ? "tout le plat" : equal && meals.length > 2 ? `une part sur ${meals.length}` : i === meals.length - 1 ? "le reste" : `${fractionText(share)} du plat`,
  }));
}

/** Boîtes d'une base : un sachet par jour quand elle se met sous vide ou au congélateur, sinon un seul pot. */
export function baseBoxes(b: { fridgeByDate: Record<IsoDate, number>; frozenByDate: Record<IsoDate, number>; fridgeG: number; vacuum: boolean }): Box[] {
  const grams = (g: number) => `${g.toLocaleString("fr-FR")} g`;
  const fridge = Object.entries(b.fridgeByDate).sort(([x], [y]) => x.localeCompare(y));
  const days = fridge.map(([d]) => weekdayName(d));
  return [
    ...(fridge.length > 1 && !b.vacuum
      ? [{ label: `Un seul pot pour ${days.slice(0, -1).join(", ")} et ${days.at(-1)}`, amount: grams(b.fridgeG), day: days[0]!, freezer: false }]
      : fridge.map(([d, g], i) => ({ label: `Pour ${weekdayName(d)}`, amount: i > 0 && i === fridge.length - 1 ? "le reste" : grams(fridge.length === 1 ? b.fridgeG : g), day: weekdayName(d), freezer: false }))),
    ...Object.entries(b.frozenByDate).sort(([x], [y]) => x.localeCompare(y)).map(([d, g]) => ({ label: `Pour ${weekdayName(d)}`, amount: grams(g), day: weekdayName(d), freezer: true })),
  ];
}

/** Boîtes d'un féculent (`label` : ses repas) : une seule au frigo pour les premiers jours, puis un sachet par repas au congélateur. */
export function starchBoxes(meals: readonly StarchMeal[], batchDay?: IsoDate): Box[] {
  const sorted = [...meals].filter((m) => m.cookedG > 0).sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot));
  const at = (m: StarchMeal) => `${weekdayName(m.date)} ${WHEN[m.slot]}`;
  const inFridge = (m: StarchMeal) => !starchFrozenOn(m.date, batchDay);
  const fridge = sorted.filter(inFridge);
  const names = fridge.map(at);
  return [
    ...(fridge.length ? [{ label: names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : names[0]!, amount: `${fridge.reduce((s, m) => s + m.cookedG, 0).toLocaleString("fr-FR")} g`, day: weekdayName(fridge[0]!.date), freezer: false }] : []),
    ...sorted.filter((m) => !inFridge(m)).map((m) => ({ label: at(m), amount: `${m.cookedG.toLocaleString("fr-FR")} g`, day: weekdayName(m.date), freezer: true })),
  ];
}

/** « Ta boîte de mardi midi : un cinquième du plat, au frigo. » */
export const boxLine = (b: Box, vacuum = false): string => `${b.label} : ${b.amount}, ${vacuum ? "sous vide, " : ""}au ${b.freezer ? "congélateur" : "frigo"}.`;
