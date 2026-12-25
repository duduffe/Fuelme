import { EVENING_RULES } from "@/domain/evening";
import { officeBagItems } from "@/domain/daySummary";
import { LAUNCH_CHECKS, launchDay } from "@/domain/season";
import { batchTime, daySteps, MIDWEEK_STEP, tripTime, vacationSteps, type Step } from "@/domain/steps";
import { addDays, isoWeekday, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { weekToPrepare } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { loadContext } from "../telegram/context";
import { isVacation } from "../vacations";
import { logMeal, mealLogsFor, setMovementStatus } from "./day";
import { athleteRecipesForDate, buyOnTheWay, starchSources } from "./menu";
import { cartAll, finishBatch, markMidweek } from "./fridgeSync";
import { loadMidweek, loadWeekTasks } from "./weekTasks";

/** Pesées du plan : lundi, mercredi et vendredi au réveil. */
const WEIGH_IN_WEEKDAYS: readonly number[] = [1, 3, 5];
/** Marque de « Journée suivie ». */
export const DAY_DONE = "soir";

export type DayContext = ReturnType<typeof loadContext>;
export interface DaySteps { date: IsoDate; steps: Step[]; done: Set<string>; closed: boolean }

/** La suite du mercredi, et non le batch du dimanche. */
const isMidweek = (s: Pick<Step, "id">) => s.id.startsWith(MIDWEEK_STEP);

/** Consignes d'une journée et ce qui est déjà fait. En vacances : seulement les départs en séance. */
export function loadSteps(db: Db, date: IsoDate, now: LocalNow, ctx: DayContext = loadContext(db, date, now)): DaySteps {
  const marks = new Set(getSetting(db, "steps_done")[date] ?? []);
  const closed = marks.has(DAY_DONE);
  const goMin = getSetting(db, "session_go_min");
  const tomorrow = addDays(date, 1);
  const [away, off] = [isVacation(db, date), isVacation(db, tomorrow)];
  if (away && off) return { date, steps: vacationSteps({ plan: ctx.plan, goMin }), done: marks, closed };
  const tomorrowDishes = off ? {} : athleteRecipesForDate(db, tomorrow);
  const lunch = ctx.recipes.dejeuner;
  const logs = mealLogsFor(db, date);
  const homeAt = { ...EVENING_RULES, ...getSetting(db, "evening_kitchen") }.officeHomeAt;
  // En déplacement, ni courses ni batch : les courses reviennent le lendemain.
  const tasks = ctx.plan.isTravelDay ? null : loadWeekTasks(db, date, now);
  const midweek = ctx.plan.isTravelDay ? null : loadMidweek(db, date, now);
  const next = off || ctx.tomorrowPlan.isTravelDay ? null : loadWeekTasks(db, tomorrow, now);
  const nextTripAt = next?.trip && !next.done.courses ? tripTime(ctx.tomorrowPlan, homeAt) : null;
  const all = daySteps({
    plan: ctx.plan,
    dishes: ctx.recipes,
    lunchIsLeftover: !!lunch && athleteRecipesForDate(db, addDays(date, -1)).diner?.id === lunch.id,
    wakeAt: getSetting(db, "notify_athlete_morning"),
    weighIn: WEIGH_IN_WEEKDAYS.includes(isoWeekday(date)),
    tape: ctx.tapeToday,
    creatineG: ctx.creatineG,
    homeAt,
    partnerHome: ctx.presence.diner.present,
    tasks: ctx.tonight?.tasks ?? [],
    dinnerOut: ctx.dinnerOut !== null,
    eatenOtherwise: new Set([...logs].filter(([, status]) => status === "hors_plan").map(([slot]) => slot)),
    starchFrom: starchSources(db),
    servings: ctx.servings,
    goMin,
    later: date > now.date,
    trip: tasks?.trip ?? null,
    batch: tasks?.batch ?? null,
    midweek,
    tomorrow: {
      dishes: tomorrowDishes, bag: off ? [] : officeBagItems(ctx.tomorrowPlan, tomorrowDishes), untimed: ctx.tomorrowPlan.untimed?.today ?? [], vacation: off,
      tripAt: nextTripAt,
      batch: next?.batch && !next.done.batch ? { at: batchTime(ctx.tomorrowPlan, next.batch, nextTripAt), min: next.batch.span.untilMin, takeOut: next.batch.takeOut } : null,
    },
  });
  // Dernier jour de vacances : ce qu'il faut pour demain, et rien d'autre.
  const steps = away ? vacationSteps({ plan: ctx.plan, goMin }, { buy: buyOnTheWay(db, tomorrow, now), bag: all.find((s) => s.id === DAY_DONE)! }) : all;
  const done = new Set(marks);
  for (const s of steps) {
    const session = s.kind === "seance" ? ctx.plan.sessions.find((e) => `seance:${e.workout.id}` === s.id) : undefined;
    if ((s.logKeys.length > 0 && s.logKeys.every((k) => logs.has(k))) || session?.workout.status === "completed" || (s.kind === "marche" && ctx.plan.movement.status === "done") || (s.kind === "courses" && tasks?.done.courses) || (s.kind === "batch" && (isMidweek(s) ? midweek?.done : tasks?.done.batch))) done.add(s.id);
  }
  return { date, steps, done, closed };
}

/** Garde les marques d'aujourd'hui et d'hier : au-delà, elles ne servent plus. */
function saveMarks(db: Db, date: IsoDate, marks: ReadonlySet<string>, now: LocalNow) {
  const recent = Object.entries(getSetting(db, "steps_done")).filter(([d]) => d !== date && d >= addDays(now.date, -1));
  setSetting(db, "steps_done", Object.fromEntries([...recent, [date, [...marks]]]));
}

const LOGGABLE = (date: IsoDate, now: LocalNow) => date === now.date || date === addDays(now.date, -1);

/** « Fait » sur une consigne : note ses prises comme prévues. `false` si elle n'est plus au programme. */
export function markStep(db: Db, date: IsoDate, id: string, now: LocalNow): boolean {
  if (id === DAY_DONE) return closeDay(db, date, now);
  if (!LOGGABLE(date, now)) return false;
  const day = loadSteps(db, date, now);
  const step = day.steps.find((s) => s.id === id);
  if (!step) return false;
  const logs = mealLogsFor(db, date);
  for (const k of step.logKeys) if (!logs.has(k)) logMeal(db, date, k, "valide", now);
  if (step.kind === "marche") setMovementStatus(db, date, "done");
  finishTask(db, step, date, now);
  saveMarks(db, date, new Set([...(getSetting(db, "steps_done")[date] ?? []), id]), now);
  return true;
}

/** Courses ou batch faits : la semaine qui vient le sait aussi. */
function finishTask(db: Db, step: Step, date: IsoDate, now: LocalNow) {
  if (step.kind === "courses") cartAll(db, weekToPrepare(date), now, true);
  if (step.kind === "batch" && isMidweek(step)) markMidweek(db, weekStart(date), now);
  else if (step.kind === "batch") finishBatch(db, weekToPrepare(date), now);
}

/**
 * « Journée suivie » : le seul geste du soir. Tout ce qui n'a pas été noté autrement l'est comme prévu : prises, marche,
 * courses, batch, règles du lancement. Une prise notée « autre chose » ou une séance pas faite reste telle quelle. Possible le lendemain.
 */
export function closeDay(db: Db, date: IsoDate, now: LocalNow): boolean {
  if (!LOGGABLE(date, now) || isVacation(db, date)) return false;
  const { steps, done } = loadSteps(db, date, now);
  const logs = mealLogsFor(db, date);
  for (const s of steps) if (!done.has(s.id)) finishTask(db, s, date, now);
  for (const s of steps) for (const k of s.logKeys) if (!logs.has(k)) logMeal(db, date, k, "valide", now);
  if (steps.some((s) => s.kind === "marche")) setMovementStatus(db, date, "done");
  // Lancement : ses règles sont tenues aussi, sauf celles de l'assiette si un repas ou un extra a été noté « autre chose ».
  if (launchDay(getSetting(db, "season_plan"), date) !== null) {
    const kept = [...logs.values()].includes("hors_plan") ? (["bouger"] as const) : LAUNCH_CHECKS;
    const all = getSetting(db, "launch_checks");
    setSetting(db, "launch_checks", { ...all, [date]: [...new Set([...(all[date] ?? []), ...kept])] });
  }
  saveMarks(db, date, new Set([...(getSetting(db, "steps_done")[date] ?? []), DAY_DONE]), now);
  return true;
}

/** Ce que « Journée suivie » affirme en plus des repas : les règles du lancement, les courses ou le batch pas encore notés. */
export function closingTerms(db: Db, { date, steps, done }: Pick<DaySteps, "date" | "steps" | "done">): string[] {
  const left = (kind: Step["kind"], midweek = false) => steps.some((s) => s.kind === kind && isMidweek(s) === midweek && !done.has(s.id));
  return [
    ...(launchDay(getSetting(db, "season_plan"), date) === null ? [] : ["mangé les portions du plan, sans alcool"]),
    ...(left("courses") ? ["fait les courses"] : []),
    ...(left("batch") ? ["fait le batch"] : []),
    ...(left("batch", true) ? ["cuit la suite de la semaine"] : []),
  ];
}

/** Le seul geste du soir : « Journée suivie », si tu as … */
export function closingText(db: Db, day: Pick<DaySteps, "date" | "steps" | "done">): string {
  const terms = closingTerms(db, day);
  return `« Journée suivie »${terms.length ? `, si tu as ${terms.join(" et ")}` : ""}.`;
}

/** Il reste des prises à valider ce jour-là, et « Journée suivie » n'a pas été touché. */
export function toClose(db: Db, date: IsoDate, now: LocalNow): boolean {
  if (isVacation(db, date)) return false;
  const { steps, closed } = loadSteps(db, date, now);
  const logs = mealLogsFor(db, date);
  return !closed && steps.some((s) => s.logKeys.some((k) => !logs.has(k)));
}
