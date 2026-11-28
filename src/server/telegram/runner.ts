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

export function sentToday(db: Db, date: string): Set<NotificationType> {
  return new Set(db.select().from(notificationsSent).where(eq(notificationsSent.date, date)).all().map((r) => r.type as NotificationType));
}

export function wasSent(db: Db, date: string, type: NotificationType): boolean {
  return !!db.select().from(notificationsSent).where(and(eq(notificationsSent.date, date), eq(notificationsSent.type, type))).get();
}

/** Appelé chaque minute : envoie les notifications échues (rattrapage ≤ 2 h), une seule fois chacune. */
export async function runNotifications(db: Db, notifier: Notifier | null, now: LocalNow): Promise<NotificationType[]> {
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
    db.insert(notificationsSent)
      .values({
        date: now.date,
        type: n.type,
        payloadHash: n.type === "conjoint_evening" ? dinnerSignature(ctx.plan) : null,
        sentAt: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run();
    sent.push(n.type);
  }
  return sent;
}
