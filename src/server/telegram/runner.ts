import { and, eq } from "drizzle-orm";
import { dinnerSignature } from "@/domain/dayPlan";
import { dueNotifications, toSend, type NotificationType } from "@/domain/notifications";
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadContext } from "./context";
import { conjointMessage, eveningBrief, morningBrief, movementReminder, zappable } from "./messages";
import { notify, type Notifier } from "./notifier";

export function sentToday(db: Db, date: string): Map<NotificationType, string | null> {
  return new Map(
    db.select().from(notificationsSent).where(eq(notificationsSent.date, date)).all().map((r) => [r.type as NotificationType, r.payloadHash]),
  );
}

const g = globalThis as unknown as { __fuelmeNotifRunning?: boolean };

export function wasSent(db: Db, date: string, type: NotificationType): boolean {
  return !!db.select().from(notificationsSent).where(and(eq(notificationsSent.date, date), eq(notificationsSent.type, type))).get();
}

/** Appelé chaque minute : envoie les notifications échues (rattrapage ≤ 2 h), une seule fois chacune. */
export async function runNotifications(db: Db, notifier: Notifier | null, now: LocalNow): Promise<NotificationType[]> {
  // Un seul passage à la fois (tick de démarrage + tick cron) : jamais de double envoi.
  if (g.__fuelmeNotifRunning) return [];
  g.__fuelmeNotifRunning = true;
  try {
    return await runOnce(db, notifier, now);
  } finally {
    g.__fuelmeNotifRunning = false;
  }
}

async function runOnce(db: Db, notifier: Notifier | null, now: LocalNow): Promise<NotificationType[]> {
  const ctx = loadContext(db, now.date, now);
  const due = dueNotifications(ctx.plan, {
    morning: getSetting(db, "notify_athlete_morning"),
    evening: getSetting(db, "notify_athlete_evening"),
    conjoint: getSetting(db, "notify_conjoint"),
  });
  const sent: NotificationType[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    const msg =
      n.type === "athlete_morning"
        ? morningBrief(ctx.plan, ctx.recipes, zappable(ctx.plan, ctx.tomorrowPlan).length > 0)
        : n.type === "athlete_movement"
          ? movementReminder(ctx.plan)
          : n.type === "conjoint_evening"
            ? conjointMessage(ctx.card, now.date)
            : eveningBrief(ctx.plan, ctx.tomorrowPlan, ctx.card, ctx.tomorrowRecipes);
    if (!(await notify(notifier, n.role, msg))) continue;
    const payloadHash = n.type === "conjoint_evening" ? dinnerSignature(ctx.plan) : (n.key ?? null);
    const sentAt = new Date().toISOString();
    db.insert(notificationsSent)
      .values({ date: now.date, type: n.type, payloadHash, sentAt })
      .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash, sentAt } })
      .run();
    sent.push(n.type);
  }
  return sent;
}
