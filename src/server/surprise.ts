import type { BatchSlot } from "@/domain/batchMove";
import { SHORT_LABEL } from "@/domain/checklist";
import type { CommuteMode } from "@/domain/constants";
import type { DayPlan } from "@/domain/dayPlan";
import { easyText } from "@/domain/easySession";
import type { Feeling } from "@/domain/feeling";
import { EXTRA_KEY, isExtraKey, isOffPlanSize, OFF_PLAN_LABEL, SKIPPED, SKIPPED_BREAKFAST } from "@/domain/offPlan";
import { dishName } from "@/domain/plate";
import type { SessionEval } from "@/domain/sessions";
import { DINNER_OUT, inSession } from "@/domain/steps";
import { canEase, eatenBy, fromTimeKey, remainingLine, sessionChangeLines, SURPRISE_RULES, surpriseChoices, type SurpriseState } from "@/domain/surprise";
import { de } from "@/domain/text";
import { clock, toMinutes, weekdayName, weekStart, type HHMM, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { VELOCITY_CHECK_EVERY_MIN, VELOCITY_FALLBACK_MIN } from "@/domain/velocity";
import type { Db } from "./db/client";
import { getSetting } from "./db/settings";
import { dinnerOutOn } from "./partner";
import { isOfficeDay, recoveryOn } from "./plan";
import { moveBatch, pendingBatch, slotLabel } from "./services/batchMove";
import { isDish, readyFoods } from "./services/cooked";
import { adviceAfter, clearMealLog, easyChoice, logExtra, logMeal, mealLogsFor, offPlanLogs, setBadNight, setCommuteMode, setDinnerOut, setEasy, setMealTime, setWorkMode } from "./services/day";
import { loadFeeling, saveFeeling } from "./services/feeling";
import { loseDish } from "./services/fridgeSync";
import { athleteRecipesForDate, loadMealPlan, menuDays } from "./services/menu";
import { getRecipe } from "./services/recipes";
import { rescueDish } from "./db/recipes";
import { postponeDinner, putRescue, repairWeek, restoreDinner } from "./services/repair";
import { loadSteps } from "./services/steps";
import { saveSurpriseNote, type SurpriseAnswer } from "./surpriseNote";
import { alertConjointIfDinnerChanged, fullWithAlerts, moveWithAlerts, unzapWithAlerts, zapWithAlerts } from "./telegram/alerts";
import { loadContext } from "./telegram/context";
import { notify, type Notifier } from "./telegram/notifier";
import { alertAllergyIfNeeded } from "./telegram/runner";
import { easedMessage } from "./telegram/stepMessages";
import { isVacation } from "./vacations";
import { changeLines } from "./weekReady";

/** Réponse à un imprévu : ce qui est noté, puis ce qui change. La consigne suivante s'affiche dessous. */
export type SurpriseResult = ({ ok: true } & SurpriseAnswer) | { ok: false; error: string };

const PLACES = {
  bureau: { mode: "office", title: "Tu vas au bureau aujourd'hui" },
  tt: { mode: "remote", title: "Tu travailles à la maison aujourd'hui" },
  conges: { mode: "leave", title: "Tu es en congés aujourd'hui" },
  deplacement: { mode: "travel", title: "Tu es en déplacement aujourd'hui" },
} as const;
const UP_TO_DATE = ["Ta journée est à jour."];
/** Bouton qui ne correspond plus à la journée : sur Telegram, l'appli le dit à sa façon. */
export const SURPRISE_STALE = "Ça a changé entre-temps : la liste est à jour";
const STALE = { ok: false, error: SURPRISE_STALE } as const;

const isMeal = (key: string): key is MealSlot => (MEAL_SLOTS as readonly string[]).includes(key);

/** Ce que la liste des imprévus doit savoir de la journée en cours. */
export function surpriseState(db: Db, now: LocalNow): SurpriseState {
  const batch = pendingBatch(db, now);
  return {
    logged: new Set(mealLogsFor(db, now.date).keys()), dinnerOut: dinnerOutOn(db, now.date) !== null,
    batch: batch && { late: batch.late, slots: batch.slots.map((s) => ({ ...s, label: capital(slotLabel(s, now.date)) })) },
  };
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Applique un choix de « Un imprévu ? » (voir `surpriseChoices`) et rend la phrase à lire. */
export async function answerSurprise(db: Db, notifier: Notifier | null, now: LocalNow, id: string): Promise<SurpriseResult> {
  const [what, a = "", b = ""] = id.split(":");
  if (what === "off") return answerOther(db, now, a, b);
  // Bouton d'un ancien message : le choix doit encore être dans la liste de maintenant.
  const { plan, tomorrowPlan } = loadContext(db, now.date, now);
  const listed = surpriseChoices(plan, tomorrowPlan, now, surpriseState(db, now)).flatMap((c) => [c.id, ...(c.options ?? []).map((o) => o.id)]);
  if (!listed.includes(id)) return STALE;
  switch (what) {
    case "zap": return zapWithAlerts(db, notifier, Number(a), now);
    case "unzap": return unzapWithAlerts(db, notifier, Number(a), now);
    case "full": return fullWithAlerts(db, notifier, Number(a), now);
    case "move": return b ? moveWithAlerts(db, notifier, Number(a), fromTimeKey(b)!, now) : STALE;
    case "late": return b ? answerLate(db, notifier, now, a as MainSlot, fromTimeKey(b)!) : STALE;
    case "skip": return answerNoBreakfast(db, now);
    case "ko": return answerNoDish(db, notifier, now, a as MainSlot);
    case "out": return a ? answerDinnerOut(db, notifier, now, a as "famille" | "seule" | "non") : STALE;
    case "batch": return b ? answerBatch(db, notifier, now, { date: a, time: fromTimeKey(b)! }) : STALE;
    case "night": return answerBadNight(db, notifier, now);
    case "feel":
      saveFeeling(db, now.date, a as Feeling);
      return { ok: true, title: a === "faim" ? "Tu as faim" : "Tu es à plat", lines: loadFeeling(db, now.date).advice };
    case "office": {
      const place = PLACES[a as keyof typeof PLACES];
      setWorkMode(db, now.date, place.mode);
      // Dîner modifié après la carte du Conjoint, ou repas devenu partagé : le Conjoint est prévenu.
      await alertConjointIfDinnerChanged(db, notifier, now);
      await alertAllergyIfNeeded(db, notifier, now);
      return { ok: true, title: place.title, lines: UP_TO_DATE };
    }
    case "commute":
      setCommuteMode(db, now.date, a as CommuteMode);
      return { ok: true, title: a === "voiture" ? "Tu y vas en voiture" : "Tu y vas à vélo", lines: UP_TO_DATE };
  }
  return STALE;
}

/** Repas remplacé, ou extra : la taille, puis la suite. */
function answerOther(db: Db, now: LocalNow, size: string, key: string): SurpriseResult {
  if (!isOffPlanSize(size) || !(isMeal(key) || key === EXTRA_KEY)) return STALE;
  const res = key === EXTRA_KEY ? logExtra(db, now.date, size, now) : logMeal(db, now.date, key, "hors_plan", now, size);
  if (!res.ok) return res;
  const log = offPlanLogs(db, now.date).filter((l) => (key === EXTRA_KEY ? isExtraKey(l.key) : l.key === key)).at(-1);
  const advice = log ? adviceAfter(db, log, now) : null;
  return { ok: true, title: `${isMeal(key) ? SHORT_LABEL[key] : "Extra"} : ${OFF_PLAN_LABEL[size].toLowerCase()}, c'est noté`, lines: advice ? [advice.next, ...advice.tips] : [] };
}

type MainSlot = "dejeuner" | "diner";
const loggedKeys = (db: Db, now: LocalNow) => new Set(mealLogsFor(db, now.date).keys());

/** Déjeuner ou dîner à une autre heure : la suite se recale. */
async function answerLate(db: Db, notifier: Notifier | null, now: LocalNow, slot: MainSlot, time: HHMM): Promise<SurpriseResult> {
  setMealTime(db, now.date, slot, time);
  await alertConjointIfDinnerChanged(db, notifier, now, slot === "diner");
  const after = remainingLine(loadMealPlan(db, now.date, now), time, new Set([...loggedKeys(db, now), slot]));
  return { ok: true, title: `${slot === "dejeuner" ? "Déjeuner" : "Dîner"} à ${clock(time)}`, lines: [after ?? "Rien d'autre ne change."] };
}

/** Petit-déjeuner oublié : maintenant s'il est encore temps, sinon réparti sur le déjeuner et la collation. */
function answerNoBreakfast(db: Db, now: LocalNow): SurpriseResult {
  const logged = loggedKeys(db, now);
  const plan = loadMealPlan(db, now.date, now);
  if (now.time < SURPRISE_RULES.breakfastUntil) {
    setMealTime(db, now.date, "petit_dejeuner", now.time);
    return { ok: true, title: "Prends ton petit-déjeuner maintenant", lines: ["Le reste de ta journée ne bouge pas."] };
  }
  const res = logMeal(db, now.date, "petit_dejeuner", "hors_plan", now, SKIPPED);
  if (!res.ok) return res;
  const added = plan.isOfficeDay ? SKIPPED_BREAKFAST.office : SKIPPED_BREAKFAST.home;
  const eaten = eatenBy(plan, now, logged);
  const left = (["dejeuner", "collation"] as const).filter((s) => !eaten.has(s));
  const where = left.length === 2 ? "Au déjeuner, puis à la collation" : left[0] === "dejeuner" ? "Au déjeuner" : "À la collation";
  return { ok: true, title: "Petit-déjeuner pas pris : je l'ai réparti", lines: left.length ? [`${where}, ajoute ${added}.`] : ["Rien à rattraper."] };
}

/**
 * Plat raté, oublié, ingrédient manquant : un seul remplaçant, choisi d'office. D'abord un plat déjà cuisiné qui n'est
 * prévu nulle part, puis le secours (placard et congélateur à la maison, à acheter près du bureau). S'il manque aussi,
 * un plat à emporter : il y a toujours une réponse.
 */
async function answerNoDish(db: Db, notifier: Notifier | null, now: LocalNow, slot: MainSlot): Promise<SurpriseResult> {
  const office = isOfficeDay(db, now.date) && slot === "dejeuner";
  const current = athleteRecipesForDate(db, now.date)[slot];
  const spare = office ? undefined : readyFoods(db, now).find((f) => isDish(f) && !f.expired && f.left >= 1 && f.planned.length === 0 && f.recipe.id !== current?.id);
  const instead = spare?.recipe ?? rescueDish(db, office, menuDays(db, weekStart(now.date), now).find((d) => d.date === now.date)?.avoid?.[slot]);
  if (!instead || instead.id === current?.id) {
    const res = logMeal(db, now.date, slot, "hors_plan", now);
    return res.ok ? { ok: true, title: `${slot === "dejeuner" ? "Déjeuner" : "Dîner"} à emporter`, lines: [DINNER_OUT] } : res;
  }
  if (current) loseDish(db, now.date, slot, current.id, now);
  putRescue(db, now.date, slot, instead.id, now);
  repairWeek(db, weekStart(now.date), now);
  await alertConjointIfDinnerChanged(db, notifier, now, slot === "diner");
  const min = spare ? 0 : instead.prep_active_min + instead.temps_cuisson_autonome_min;
  return {
    ok: true, title: `À la place : ${dishName(instead.title)}${min ? `, ${min} min` : ""}`,
    lines: [spare ? "C'est déjà cuisiné, il n'y a qu'à réchauffer." : office ? "Tout s'achète près du bureau : la liste est dans ta consigne." : "La recette est dans ta consigne."],
  };
}

/** Resto ce soir : le repas est noté, et le plat prévu passe à un autre soir si toute la famille sort. */
async function answerDinnerOut(db: Db, notifier: Notifier | null, now: LocalNow, who: "famille" | "seule" | "non"): Promise<SurpriseResult> {
  if (who === "non") {
    const was = dinnerOutOn(db, now.date);
    if (!was) return STALE;
    if (was.who === "famille") restoreDinner(db, now, was);
    setDinnerOut(db, now.date, null);
    clearMealLog(db, now.date, "diner");
    await alertConjointIfDinnerChanged(db, notifier, now, true);
    return { ok: true, title: "Tu dînes à la maison", lines: ["Le plat prévu est de retour ce soir."] };
  }
  // Avant de noter le repas : si toute la famille sort, personne ne mange le plat prévu.
  setDinnerOut(db, now.date, { who, dish: null, movedTo: null, replaced: null });
  const res = logMeal(db, now.date, "diner", "hors_plan", now);
  if (!res.ok) { setDinnerOut(db, now.date, null); return res; }
  const dish = athleteRecipesForDate(db, now.date).diner;
  const moved = who === "famille" ? postponeDinner(db, now) : { dish: null, movedTo: null, replaced: null };
  setDinnerOut(db, now.date, { who, ...moved });
  if (who === "seule") await alertConjointIfDinnerChanged(db, notifier, now, true);
  const lines = [DINNER_OUT];
  if (who === "seule") lines.push("Le dîner de la maison ne change pas pour la famille.", ...(loadContext(db, now.date, now).card.keepBox ? ["Ton conjoint te garde une portion pour ta boîte de demain."] : []));
  else if (moved.movedTo) lines.push(`« ${dishName(dish!.title)} » passe à ${weekdayName(moved.movedTo)} soir.`, ...waiting(db, moved.replaced, moved.movedTo));
  else if (dish) lines.push(dish.batch_cooking === false ? `Garde les ingrédients de « ${dishName(dish.title)} » au congélateur.` : `Mets « ${dishName(dish.title)} » au congélateur en rentrant.`);
  return { ok: true, title: "Resto ce soir, c'est noté", lines };
}

/** Le plat du soir où passe celui d'aujourd'hui attend : sa viande reste au congélateur. */
function waiting(db: Db, replaced: number | null, date: IsoDate): string[] {
  const r = replaced === null ? null : getRecipe(db, replaced);
  return r ? [`« ${dishName(r.title)} », prévu ${weekdayName(date)}, attend une autre semaine : laisse sa viande ou son poisson au congélateur.`] : [];
}

/** Batch replacé : quand, ce qu'on mange d'ici là, et ce qui ne se garde pas cru. */
async function answerBatch(db: Db, notifier: Notifier | null, now: LocalNow, slot: BatchSlot): Promise<SurpriseResult> {
  const { repairs, freeze, leftover, check } = moveBatch(db, now, pendingBatch(db, now)!, slot);
  await alertConjointIfDinnerChanged(db, notifier, now);
  const until = loadSteps(db, slot.date, now).steps.find((s) => s.id === "batch")?.lines.at(-1)?.text;
  const cold = (what: readonly string[], why: string) => (what.length ? [`Mets au congélateur maintenant, ${why} : ${what.join(", ")}.`] : []);
  return {
    ok: true, title: `Batch ${slotLabel(slot, now.date)}`,
    lines: [
      ...(until ? [until] : []),
      ...changeLines(db, repairs.filter((r) => r.date <= slot.date), now),
      ...check.map((name) => `Regarde la date du paquet ${de(name)} : si elle est passée, jette-le, et touche « Fais sans ce plat » pendant le batch.`),
      ...cold(leftover, "pour une autre semaine"), ...cold(freeze, "pour le batch"),
    ],
  };
}

const REST_WELL = "Pas de café après 14 h, et au lit à 22 h.";

/** Séances restantes en version facile, et ce que ça change à table depuis `before`. */
function easeSessions(db: Db, now: LocalNow, before: DayPlan, sessions: readonly SessionEval[]): string[] {
  for (const e of sessions) setEasy(db, Number(e.workout.id), true);
  const after = loadMealPlan(db, now.date, now);
  const eased = after.sessions.filter((e) => e.workout.eased).map((e) => `${easyText(e.workout)}.`);
  return [
    ...(eased.length ? [...eased, "Rien à rattraper."] : ["Ta séance ne change pas."].slice(before.sessions.length ? 0 : 1)),
    ...sessionChangeLines(before, after, athleteRecipesForDate(db, now.date), eatenBy(before, now, loggedKeys(db, now)), { dejeuner: "Déjeuner", diner: "Ce soir" }, after.isOfficeDay),
    REST_WELL,
  ];
}

/** Très mauvaise nuit : la version facile de la séance, un dîner un peu plus copieux, rien à rattraper. */
async function answerBadNight(db: Db, notifier: Notifier | null, now: LocalNow): Promise<SurpriseResult> {
  const before = loadMealPlan(db, now.date, now);
  setBadNight(db, now.date, true);
  const lines = easeSessions(db, now, before, canEase(before, now));
  await alertConjointIfDinnerChanged(db, notifier, now);
  return { ok: true, title: "Mauvaise nuit : journée plus douce", lines };
}

/** Avant cette heure, la nuit n'est pas finie : les données du matin ne disent encore rien. */
const MORNING_FROM: HHMM = "05:00";

/** Séances du jour que Fuelme peut encore alléger ; si Velocity décide, seulement celles dont il n'a rien dit. */
function undecided(db: Db, now: LocalNow, plan: DayPlan, leadMin: number): SessionEval[] {
  const byVelocity = getSetting(db, "session_easing") === "velocity";
  return canEase(plan, now).filter(
    (e) => easyChoice(db, Number(e.workout.id)) === null && (!byVelocity || (!e.workout.coach && toMinutes(e.start) - toMinutes(now.time) <= leadMin)),
  );
}

/**
 * Données du matin dans le rouge (2 signaux sur 3 : sommeil, variabilité, cœur au repos) : la séance passe d'office en
 * version facile, avec un seul message. « Je fais ma séance complète » la remet, et l'appli n'y revient plus.
 * Si Velocity allège les séances (Réglages) : seulement en secours, 45 min avant une séance dont il n'a rien décidé.
 */
export async function easeIfTired(db: Db, notifier: Notifier | null, now: LocalNow): Promise<boolean> {
  if (now.time < MORNING_FROM || isVacation(db, now.date) || !recoveryOn(db, now.date).maintenance) return false;
  const before = loadMealPlan(db, now.date, now);
  if (inSession(before, now.time)) return false;
  const sessions = undecided(db, now, before, VELOCITY_FALLBACK_MIN);
  if (!sessions.length) return false;
  const answer = { title: "Tu as mal récupéré cette nuit : séance plus douce", lines: easeSessions(db, now, before, sessions) };
  saveSurpriseNote(db, now, answer);
  await notify(notifier, "athlete", easedMessage(answer, sessions.map((e) => e.workout), now.date));
  await alertConjointIfDinnerChanged(db, notifier, now);
  return true;
}

/**
 * Secours si Velocity est muet, vérifié toutes les 5 min : 45 min avant une séance sans décision, intervals.icu est relu
 * une fois (`sync`), puis Fuelme allège lui-même si la nuit a été mauvaise. Sans effet si c'est Fuelme qui allège.
 */
export async function velocityFallback(db: Db, sync: () => Promise<unknown>, notifier: Notifier | null, clockNow: () => LocalNow): Promise<boolean> {
  const now = clockNow();
  if (getSetting(db, "session_easing") !== "velocity" || now.time < MORNING_FROM || isVacation(db, now.date)) return false;
  const earliest = VELOCITY_FALLBACK_MIN - VELOCITY_CHECK_EVERY_MIN;
  const due = undecided(db, now, loadMealPlan(db, now.date, now), VELOCITY_FALLBACK_MIN).some((e) => toMinutes(e.start) - toMinutes(now.time) > earliest);
  if (!due) return false;
  await sync();
  return easeIfTired(db, notifier, clockNow());
}
