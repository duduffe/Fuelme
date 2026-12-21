import { NOTIFICATION_RULES } from "./constants";
import type { DayPlan } from "./dayPlan";
import { movementSlotTiming } from "./movement";
import { compareLocal, isoWeekday, toMinutes, type HHMM, type LocalNow } from "./time";
import type { MealSlot } from "./types";

export const NOTIFICATION_TYPES = ["athlete_morning", "athlete_bag", "athlete_movement", "conjoint_evening", "athlete_evening", "weekly_summary"] as const;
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

function mealTimes(plan: DayPlan): Record<MealSlot, HHMM> {
  const t = (s: MealSlot) => plan.intakes.find((i) => i.kind === s)?.time ?? "12:00";
  return { petit_dejeuner: t("petit_dejeuner"), dejeuner: t("dejeuner"), collation: t("collation"), diner: t("diner") };
}

/** Début du mouvement quotidien et heure du rappel, d'après le créneau et les horaires réels du jour. */
export function movementTiming(plan: DayPlan): { start: HHMM; reminder: HHMM } | null {
  const slot = plan.movement.slot;
  return slot ? movementSlotTiming(slot, plan.isOfficeDay, mealTimes(plan)) : null;
}

export const movementStart = (plan: DayPlan): HHMM | null => movementTiming(plan)?.start ?? null;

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
  const timing = movementTiming(plan);
  if (timing && plan.movement.mode !== "covered" && plan.movement.status === "pending")
    out.push({
      type: "athlete_movement",
      role: "athlete",
      due: timing.reminder,
      expires: timing.start,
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
