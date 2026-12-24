import type { DayPlan } from "@/domain/dayPlan";
import { streakLine } from "@/domain/motivation";
import { launchDay, SEASON_RULES } from "@/domain/season";
import { nowAndNext, type Step } from "@/domain/steps";
import { addDays, isoWeekday, toMinutes, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { weekSteps, type WeekStep } from "@/domain/weekNav";
import type { WeekDay } from "@/components/WeekStrip";
import type { Db } from "./db/client";
import { getSetting } from "./db/settings";
import { loadDayPlan } from "./plan";
import { loadCheckpoint } from "./services/checkpoint";
import { defaultMenuWeek, getWeek, weekProgress } from "./services/menu";
import { loadMotivation } from "./services/motivation";
import { DAY_DONE, loadSteps, toClose, type DayContext, type DaySteps } from "./services/steps";
import { loadContext } from "./telegram/context";
import { isVacation, isVacationWeek } from "./vacations";

/** Les sept jours du bandeau. `known` : plans déjà calculés pour la page. */
export function loadWeekDays(db: Db, date: IsoDate, now: LocalNow, known: readonly DayPlan[] = []): WeekDay[] {
  const monday = weekStart(date);
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    const p = known.find((k) => k.date === day) ?? loadDayPlan(db, day, now);
    return { date: day, weekday: isoWeekday(day), color: p.classification.color, isOffice: p.isOfficeDay, isTravel: p.isTravelDay, isVacation: isVacation(db, day), isLeave: p.isLeaveDay, commute: p.commute };
  });
}

/** Prochaine étape de la semaine à préparer (la suivante à partir du vendredi) : menu, courses ou batch. */
export function weekTodo(db: Db, now: LocalNow): { week: IsoDate; step: WeekStep } | null {
  const week = defaultMenuWeek(now.date);
  if (isVacationWeek(db, week)) return null;
  const step = weekSteps(weekProgress(getWeek(db, week)), week, now.date).steps.find((x) => x.state === "todo");
  return step ? { week, step } : null;
}

export interface Home {
  ctx: DayContext;
  day: DaySteps;
  now: Step | null;
  /** Consigne suivante ; après la dernière du jour, la première de demain. */
  next: { step: Step; tomorrow: boolean } | null;
  /** Secondes avant que l'écran doive avancer. */
  changesInS: number;
  /** Hier n'est pas validé : proposé jusqu'à midi. */
  yesterday: IsoDate | null;
  /** Une seule ligne de motivation. */
  line: string;
  /** Le point des 4 semaines attend une réponse. */
  checkpointDue: boolean;
  /** Pendant le lancement, « Journée suivie » vaut aussi pour ses règles. */
  launch: boolean;
}

const YESTERDAY_UNTIL = "12:00";

/** L'accueil de l'Athlète : la consigne de maintenant et la suivante. */
export function loadHome(db: Db, now: LocalNow): Home {
  const ctx = loadContext(db, now.date, now);
  const day = loadSteps(db, now.date, now, ctx);
  const at = nowAndNext(day.steps, now.time, day.done);
  const tomorrow = at.next ? null : (loadSteps(db, addDays(now.date, 1), now).steps[0] ?? null);
  const change = at.now?.until ?? at.next?.time ?? "23:59";
  const changesInS = Math.max(1, Math.min(toMinutes(change), at.next ? toMinutes(at.next.time) : Infinity) - toMinutes(now.time)) * 60;
  const yesterday = addDays(now.date, -1);
  const { meals, stake, offPlanToday } = loadMotivation(db, now);
  const launch = launchDay(getSetting(db, "season_plan"), now.date);
  return {
    ctx, day, now: at.now,
    next: at.next ? { step: at.next, tomorrow: false } : tomorrow ? { step: tomorrow, tomorrow: true } : null,
    changesInS,
    yesterday: now.time < YESTERDAY_UNTIL && toClose(db, yesterday, now) ? yesterday : null,
    line: [launch === null ? "" : `Lancement, jour ${launch} sur ${SEASON_RULES.launchDays}.`, offPlanToday && !meals.todayDone ? "" : streakLine(meals, stake)].filter(Boolean).join(" "),
    checkpointDue: loadCheckpoint(db, now.date).view.due,
    launch: launch !== null,
  };
}

/** Le bouton du soir : « Journée suivie » à la place de « Fait ». */
export const isEvening = (s: Step): boolean => s.id === DAY_DONE;
