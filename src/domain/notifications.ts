import { NOTIFICATION_RULES } from "./constants";
import { compareLocal, isoWeekday, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";

/** `athlete_morning` et `athlete_evening` : premier matin et dernier soir des vacances. */
export const NOTIFICATION_TYPES = ["athlete_morning", "conjoint_evening", "athlete_evening", "weekly_summary"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface DueNotification {
  type: NotificationType;
  role: "athlete" | "conjoint";
  due: HHMM;
}

/** À côté des consignes de l'Athlète (`daySteps`) : la carte du conjoint, et le bilan de la semaine. */
export function dueNotifications(date: IsoDate, times: { conjoint: HHMM; weekly?: { weekday: number; time: HHMM } }): DueNotification[] {
  const out: DueNotification[] = [{ type: "conjoint_evening", role: "conjoint", due: times.conjoint }];
  // Bilan de la semaine (défaut dimanche 14h30, avant le batch).
  if (times.weekly && isoWeekday(date) === times.weekly.weekday) out.push({ type: "weekly_summary", role: "athlete", due: times.weekly.time });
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
