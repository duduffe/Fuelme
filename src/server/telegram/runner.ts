import { and, eq } from "drizzle-orm";
import { allergyConflicts } from "../services/menu";
import { esc } from "./format";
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
        ? morningBrief(ctx.plan, ctx.recipes, zappable(ctx.plan, ctx.tomorrowPlan).length > 0, { oil: ctx.oil, allergy: ctx.card.allergyAlerts })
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
    // Conflits allergie déjà signalés dans la carte : pas d'alerte séparée en doublon.
    if (n.type === "conjoint_evening" && ctx.allergy.length > 0) {
      const key = allergyKey(ctx.allergy);
      db.insert(notificationsSent)
        .values({ date: now.date, type: "allergy_alert", payloadHash: key, sentAt })
        .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash: key, sentAt } })
        .run();
    }
  }
  await alertAllergyIfNeeded(db, notifier, now);
  return sent;
}

const allergyKey = (conflicts: readonly { slot: string; recipe: { id: number } }[]) =>
  conflicts.map((c) => `${c.slot}:${c.recipe.id}`).sort().join(",");

/**
 * Alerte allergie : un repas partagé avec le conjoint (agenda ou bascule) tombe sur un plat
 * « Sans conjoint / œufs libres ». Avant 17h30 la carte du soir porte le bandeau ; après, on
 * prévient le Conjoint (et l'Athlète, avec un bouton « Changer le plat »), une fois par conflit.
 */
export async function alertAllergyIfNeeded(db: Db, notifier: Notifier | null, now: LocalNow): Promise<boolean> {
  if (!wasSent(db, now.date, "conjoint_evening")) return false;
  const conflicts = allergyConflicts(db, now.date);
  const where = and(eq(notificationsSent.date, now.date), eq(notificationsSent.type, "allergy_alert"));
  if (conflicts.length === 0) {
    // Conflit résolu : s'il réapparaît plus tard, il sera de nouveau signalé.
    db.delete(notificationsSent).where(where).run();
    return false;
  }
  const key = allergyKey(conflicts);
  if (db.select().from(notificationsSent).where(where).get()?.payloadHash === key) return false;
  const lines = conflicts.map(
    (c) => `⚠️ <b>ALLERGIE ŒUFS</b> : « ${esc(c.recipe.title)} » (œufs libres) est prévu au ${c.slot === "diner" ? "dîner" : "déjeuner"}, que vous partagez (${esc(c.reason)}).`,
  );
  const toConjoint = await notify(notifier, "conjoint", { text: `${lines.join("\n")}\nNe pas en manger : l'Athlète change le plat.` });
  await notify(notifier, "athlete", {
    text: `${lines.join("\n")}\nChange le plat en 1 tap :`,
    keyboard: { inline_keyboard: conflicts.map((c) => [{ text: `🔄 Changer le ${c.slot === "diner" ? "dîner" : "déjeuner"}`, callback_data: `swap:${now.date}:${c.slot}` }]) },
  });
  if (toConjoint)
    db.insert(notificationsSent)
      .values({ date: now.date, type: "allergy_alert", payloadHash: key, sentAt: new Date().toISOString() })
      .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash: key, sentAt: new Date().toISOString() } })
      .run();
  return toConjoint;
}
