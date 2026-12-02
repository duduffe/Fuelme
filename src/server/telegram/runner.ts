import { and, eq } from "drizzle-orm";
import { officeDayInfo } from "../plan";
import { allergyConflicts } from "../services/menu";
import { esc } from "./format";
import { dinnerSignature, type DayPlan } from "@/domain/dayPlan";
import { remindersToSend, sessionReminders } from "@/domain/motivation";
import { motivationLines } from "../services/motivation";
import { dueNotifications, toSend, type NotificationType } from "@/domain/notifications";
import { toMinutes, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadContext } from "./context";
import { conjointMessage, eveningBrief, morningBrief, movementReminder, sessionReminderMessage, weeklySummaryMessage, zappable } from "./messages";
import { loadWeeklySummary } from "../services/weekly";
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
    weekly: { weekday: getSetting(db, "weekly_summary_day"), time: getSetting(db, "weekly_summary_time") },
  });
  const sent: NotificationType[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    const msg =
      n.type === "athlete_morning"
        ? morningBrief(ctx.plan, ctx.recipes, zappable(ctx.plan, ctx.tomorrowPlan).length > 0, {
            oil: ctx.oil, allergy: ctx.card.allergyAlerts, motivation: motivationLines(db, ctx.plan, now, "matin"),
          })
        : n.type === "athlete_movement"
          ? movementReminder(ctx.plan, n.expires ? toMinutes(n.expires) - toMinutes(n.due) : 30)
          : n.type === "conjoint_evening"
            ? conjointMessage(ctx.card, now.date)
            : n.type === "weekly_summary"
              ? (() => {
                  const w = loadWeeklySummary(db, now);
                  return weeklySummaryMessage(w.summary, w.nextWeekMenuReady, motivationLines(db, ctx.plan, now, "matin"));
                })()
              : eveningBrief(ctx.plan, ctx.tomorrowPlan, ctx.card, ctx.tomorrowRecipes, motivationLines(db, ctx.plan, now, "soir"));
    if (!(await notify(notifier, n.role, msg))) continue;
    const payloadHash = n.type === "conjoint_evening" ? dinnerSignature(ctx.plan) : (n.key ?? null);
    const sentAt = new Date().toISOString();
    db.insert(notificationsSent)
      .values({ date: now.date, type: n.type, payloadHash, sentAt })
      .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash, sentAt } })
      .run();
    sent.push(n.type);
    // Conflits allergie déjà signalés dans la carte : pas d'alerte séparée en doublon.
    if (n.type === "conjoint_evening" && ctx.allergy.length > 0) remember(db, now.date, "allergy_alert", allergyKey(ctx.allergy));
  }
  await alertAllergyIfNeeded(db, notifier, now);
  await remindSessions(db, notifier, now, ctx.plan);
  return sent;
}

const SESSION_PREFIX = "session:";

/**
 * Rappel avant chaque séance encore à faire (délai réglable, 0 = désactivé) : une fois par séance,
 * jamais après son début. Série en cours et mantra joints pour donner l'élan.
 */
export async function remindSessions(db: Db, notifier: Notifier | null, now: LocalNow, plan: DayPlan): Promise<string[]> {
  const reminders = sessionReminders(plan, getSetting(db, "session_reminder_min"));
  if (reminders.length === 0) return [];
  const already = new Set(
    db.select().from(notificationsSent).where(eq(notificationsSent.date, now.date)).all()
      .filter((r) => r.type.startsWith(SESSION_PREFIX)).map((r) => r.type.slice(SESSION_PREFIX.length)),
  );
  const sent: string[] = [];
  for (const r of remindersToSend(reminders, plan.date, now, already)) {
    if (!(await notify(notifier, "athlete", sessionReminderMessage(r, plan, now, motivationLines(db, plan, now, "seance"))))) continue;
    remember(db, now.date, `${SESSION_PREFIX}${r.workoutId}`, r.start);
    sent.push(r.workoutId);
  }
  return sent;
}

const allergyKey = (conflicts: readonly { slot: string; recipe: { id: number } }[]) =>
  conflicts.map((c) => `${c.slot}:${c.recipe.id}`).sort().join(",");

function remember(db: Db, date: string, type: string, key: string) {
  const sentAt = new Date().toISOString();
  db.insert(notificationsSent)
    .values({ date, type, payloadHash: key, sentAt })
    .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash: key, sentAt } })
    .run();
}

/**
 * Alerte allergie : un repas partagé avec le conjoint (agenda ou bascule) tombe sur un plat
 * « Sans conjoint (autres plats avec œufs) ».
 * - Athlète : prévenue dès que le conflit apparaît (à toute heure), avec un bouton « Changer le plat ».
 * - Conjoint : prévenu si la carte de 17h30 est déjà partie (avant, la carte porte le bandeau).
 * Une fois par conflit et par destinataire ; à nouveau s'il réapparaît après avoir été résolu.
 */
export async function alertAllergyIfNeeded(db: Db, notifier: Notifier | null, now: LocalNow): Promise<boolean> {
  const conflicts = allergyConflicts(db, now.date);
  const whereOf = (type: string) => and(eq(notificationsSent.date, now.date), eq(notificationsSent.type, type));
  if (conflicts.length === 0) {
    db.delete(notificationsSent).where(whereOf("allergy_alert")).run();
    db.delete(notificationsSent).where(whereOf("allergy_alert_athlete")).run();
    return false;
  }
  const key = allergyKey(conflicts);
  const lines = conflicts.map(
    (c) => `⚠️ <b>ALLERGIE ŒUFS</b> : « ${esc(c.recipe.title)} » (contient des œufs) est prévu au ${c.slot === "diner" ? "dîner" : "déjeuner"}, que vous partagez (${esc(c.reason)}).`,
  );
  if (db.select().from(notificationsSent).where(whereOf("allergy_alert_athlete")).get()?.payloadHash !== key) {
    const ok = await notify(notifier, "athlete", {
      text: `${lines.join("\n")}\nChange le plat en 1 tap :`,
      keyboard: { inline_keyboard: conflicts.map((c) => [{ text: `🔄 Changer le ${c.slot === "diner" ? "dîner" : "déjeuner"}`, callback_data: `swap:${now.date}:${c.slot}` }]) },
    });
    if (ok) remember(db, now.date, "allergy_alert_athlete", key);
  }
  // Déjeuner familial pendant un déplacement de l'Athlète : le Conjoint est prévenu tout de suite
  // (l'Athlète est absente) ; sinon seulement après la carte de 17h30 (avant, la carte porte le bandeau).
  const awayLunch = officeDayInfo(db, now.date).travel && conflicts.some((c) => c.slot === "dejeuner");
  if (!awayLunch && !wasSent(db, now.date, "conjoint_evening")) return false;
  if (db.select().from(notificationsSent).where(whereOf("allergy_alert")).get()?.payloadHash === key) return false;
  const toConjoint = await notify(notifier, "conjoint", { text: `${lines.join("\n")}\nNe pas en manger : l'Athlète change le plat.` });
  if (toConjoint) remember(db, now.date, "allergy_alert", key);
  return toConjoint;
}
