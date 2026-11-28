import { MOVEMENT_SLOT_START, NOTIFICATION_RULES } from "./constants";
import type { DayPlan } from "./dayPlan";
import { compareLocal, fromMinutes, toMinutes, type HHMM, type LocalNow } from "./time";

export const NOTIFICATION_TYPES = ["athlete_morning", "athlete_movement", "conjoint_evening", "athlete_evening"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface DueNotification {
  type: NotificationType;
  role: "athlete" | "conjoint";
  due: HHMM;
  /** Au-delà, la notification n'a plus de sens (rappel mouvement : début du créneau). */
  expires?: HHMM;
  /** Clé de contenu : un rappel mouvement est renvoyé si le créneau change. */
  key?: string;
}

/** Heure de début du mouvement quotidien selon le créneau et les horaires réels des prises du jour. */
export function movementStart(plan: DayPlan): HHMM | null {
  const slot = plan.movement.slot;
  if (!slot) return null;
  const rule = MOVEMENT_SLOT_START[slot];
  const anchor = plan.intakes.find((i) => i.kind === rule.after)?.time;
  return anchor ? fromMinutes(toMinutes(anchor) + rule.offsetMin) : null;
}

/** Notifications prévues pour la journée du plan. */
export function dueNotifications(plan: DayPlan, times: { morning: HHMM; evening: HHMM; conjoint: HHMM }): DueNotification[] {
  const out: DueNotification[] = [
    { type: "athlete_morning", role: "athlete", due: times.morning },
    { type: "conjoint_evening", role: "conjoint", due: times.conjoint },
    { type: "athlete_evening", role: "athlete", due: times.evening },
  ];
  const start = movementStart(plan);
  if (start && plan.movement.mode !== "covered" && plan.movement.status === "pending")
    out.push({
      type: "athlete_movement",
      role: "athlete",
      due: fromMinutes(toMinutes(start) - NOTIFICATION_RULES.movementReminderLeadMin),
      expires: start,
      key: plan.movement.slot ?? undefined,
    });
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
    if (alreadySent.has(n.type)) {
      // Rappel mouvement déjà envoyé pour un AUTRE créneau : on renvoie pour le nouveau.
      const sentKey = alreadySent instanceof Map ? alreadySent.get(n.type) : undefined;
      if (!(n.key && sentKey !== undefined && sentKey !== n.key)) return false;
    }
    if (n.expires && toMinutes(now.time) >= toMinutes(n.expires)) return false;
    const late = toMinutes(now.time) - toMinutes(n.due);
    return compareLocal({ date, time: n.due }, now) <= 0 && late <= NOTIFICATION_RULES.maxCatchUpMin;
  });
}
