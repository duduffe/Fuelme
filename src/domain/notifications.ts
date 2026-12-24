import { NOTIFICATION_RULES } from "./constants";
import type { DayPlan } from "./dayPlan";
import { compareLocal, isoWeekday, toMinutes, type HHMM, type LocalNow } from "./time";

export const NOTIFICATION_TYPES = ["athlete_morning", "athlete_bag", "athlete_movement", "conjoint_evening", "athlete_evening", "weekly_summary"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface DueNotification {
  type: NotificationType;
  role: "athlete" | "conjoint";
  due: HHMM;
}

/** Notifications prévues pour la journée du plan. */
export function dueNotifications(
  plan: DayPlan,
  times: { morning: HHMM; evening: HHMM; conjoint: HHMM; weekly?: { weekday: number; time: HHMM } },
): DueNotification[] {
  const out: DueNotification[] = [
    { type: "athlete_morning", role: "athlete", due: times.morning },
    { type: "conjoint_evening", role: "conjoint", due: times.conjoint },
    { type: "athlete_evening", role: "athlete", due: times.evening },
  ];
  // Check-list du sac, juste après le brief, les jours de Bureau.
  if (plan.isOfficeDay) out.splice(1, 0, { type: "athlete_bag", role: "athlete", due: times.morning });
  // Bilan de la semaine (défaut dimanche 14h30, avant le batch).
  if (times.weekly && isoWeekday(plan.date) === times.weekly.weekday) out.push({ type: "weekly_summary", role: "athlete", due: times.weekly.time });
  // La marche des jours sans séance ni vélotaf : au moment de partir.
  if (plan.movement.start && plan.movement.status === "pending") out.push({ type: "athlete_movement", role: "athlete", due: plan.movement.start });
  return out.sort((a, b) => toMinutes(a.due) - toMinutes(b.due));
}

/**
 * Notifications à envoyer maintenant : échues, pas encore envoyées, et en retard de moins de 2 h
 * (après un redémarrage, le brief de 06h15 n'arrive jamais en fin de journée).
 */
export function toSend(
  due: readonly DueNotification[],
  date: string,
  now: LocalNow,
  alreadySent: ReadonlyMap<NotificationType, string | null> | ReadonlySet<NotificationType>,
): DueNotification[] {
  if (now.date !== date) return [];
  return due.filter((n) => {
    if (alreadySent.has(n.type)) return false;
    const late = toMinutes(now.time) - toMinutes(n.due);
    return compareLocal({ date, time: n.due }, now) <= 0 && late <= NOTIFICATION_RULES.maxCatchUpMin;
  });
}
