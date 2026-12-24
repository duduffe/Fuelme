import { and, eq } from "drizzle-orm";
import { officeDayInfo } from "../plan";
import { allergyConflicts, getWeek, weekProgress } from "../services/menu";
import { esc } from "./format";
import { conjointSignature, type DayPlan } from "@/domain/dayPlan";
import { congratulation, intakeReminders, intakeRemindersToSend, remindersToSend, sessionReminders } from "@/domain/motivation";
import { loadLaunch, loadMotivation, shortMotivationLines, STREAK_SENT_PREFIX, streakAlreadySent } from "../services/motivation";
import { mealLogsFor } from "../services/day";
import { loadFeeling } from "../services/feeling";
import { isVacation, vacationFor } from "../vacations";
import type { Vacation } from "@/domain/vacation";
import { dueNotifications, toSend, type DueNotification, type NotificationType } from "@/domain/notifications";
import { addDays, toMinutes, weekStart, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadContext } from "./context";
import {
  congratulationMessage, conjointMessage, eveningBrief, intakeReminderMessage, bagMessage, briefFrom, movementReminder, sessionReminderMessage,
  comebackMessage, vacationEndMessage, vacationMessage,
  weeklySummaryMessage,
} from "./messages";
import { loadWeeklySummary } from "../services/weekly";
import { loadBag } from "../services/bag";
import { loadTapeReminder, recentMeasures } from "../services/body";
import { loadCheckpoint } from "../services/checkpoint";
import { bodyTrendLines } from "@/domain/bodyTrend";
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
  const vacation = vacationFor(db, now.date);
  if (vacation) return runVacation(db, notifier, now, ctx.plan, vacation);
  const due = dueNotifications(ctx.plan, {
    morning: getSetting(db, "notify_athlete_morning"),
    evening: getSetting(db, "notify_athlete_evening"),
    conjoint: getSetting(db, "notify_conjoint"),
    weekly: { weekday: getSetting(db, "weekly_summary_day"), time: getSetting(db, "weekly_summary_time") },
  });
  const sent: NotificationType[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    const bag = n.type === "athlete_bag" ? loadBag(db, now.date, now) : [];
    // Sac déjà bouclé la veille au soir : pas de message pour rien.
    if (n.type === "athlete_bag" && bag.every((i) => i.packed)) {
      if (notifier) remember(db, now.date, n.type, "deja_pret");
      continue;
    }
    const msg =
      n.type === "athlete_morning"
        ? briefFrom(ctx, shortMotivationLines(db, ctx.plan, now, "matin"))
        : n.type === "athlete_bag"
        ? bagMessage(now.date, bag, "aujourd'hui")
        : n.type === "athlete_movement"
          ? movementReminder(ctx.plan, n.expires ? toMinutes(n.expires) - toMinutes(n.due) : 30)
          : n.type === "conjoint_evening"
            ? conjointMessage(ctx.card, now.date)
            : n.type === "weekly_summary"
              ? (() => {
                  const w = loadWeeklySummary(db, now);
                  return weeklySummaryMessage(w.summary, w.nextWeekMenuReady, shortMotivationLines(db, ctx.plan, now, "matin"), [...bodyTrendLines(recentMeasures(db, now.date), now.date, loadTapeReminder(db, now.date).due), ...loadCheckpoint(db, now.date).lines, ...(loadLaunch(db, now.date)?.review ?? []).map((l) => `Lancement · ${l}`)]);
                })()
              : eveningBrief(ctx.plan, ctx.tomorrowPlan, ctx.card, ctx.tomorrowRecipes, shortMotivationLines(db, ctx.plan, now, "soir"), ctx.tonight, ctx.checks, { tomorrowVacation: isVacation(db, addDays(now.date, 1)), askFeeling: loadFeeling(db, now.date).today === null });
    if (!(await notify(notifier, n.role, msg))) continue;
    const payloadHash = n.type === "conjoint_evening" ? conjointSignature(ctx.plan) : (n.key ?? null);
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
  await remindIntakes(db, notifier, now, ctx.plan, ctx.recipes);
  await remindSessions(db, notifier, now, ctx.plan);
  await congratulate(db, notifier, now);
  return sent;
}

/**
 * Vacances : silence, sauf un mot le premier matin, un autre le dernier soir, et les rappels des séances prévues.
 * Mêmes heures et même rattrapage que le brief du matin et celui du soir.
 */
async function runVacation(db: Db, notifier: Notifier | null, now: LocalNow, plan: DayPlan, v: Vacation & { back: string }): Promise<NotificationType[]> {
  const due: DueNotification[] = [
    ...(v.from === now.date ? [{ type: "athlete_morning" as const, role: "athlete" as const, due: getSetting(db, "notify_athlete_morning") }] : []),
    ...(v.to === now.date ? [{ type: "athlete_evening" as const, role: "athlete" as const, due: getSetting(db, "notify_athlete_evening") }] : []),
  ];
  const sent: NotificationType[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    const msg = n.type === "athlete_morning"
      ? vacationMessage(v, plan.sessions)
      : vacationEndMessage(weekProgress(getWeek(db, weekStart(v.back))).hasMenu, loadMotivation(db, now).meals.current);
    if (!(await notify(notifier, n.role, msg))) continue;
    remember(db, now.date, n.type, "vacances");
    sent.push(n.type);
  }
  await remindSessions(db, notifier, now, plan);
  await congratulate(db, notifier, now);
  return sent;
}

const SESSION_PREFIX = "session:";
const INTAKE_PREFIX = "intake:";
const COMEBACK_SENT = "comeback";

const sentWith = (db: Db, date: string, prefix: string) =>
  new Set(
    db.select().from(notificationsSent).where(eq(notificationsSent.date, date)).all()
      .filter((r) => r.type.startsWith(prefix)).map((r) => r.type.slice(prefix.length)),
  );

/**
 * Rappels d'une séance encore à faire : « préparation » (1 h avant par défaut) puis « départ »
 * (5 min avant), une fois chacun, jamais après le début. Délais réglables, 0 = désactivé.
 */
export async function remindSessions(db: Db, notifier: Notifier | null, now: LocalNow, plan: DayPlan): Promise<string[]> {
  if (!notifier) return [];
  const reminders = sessionReminders(plan, { prepMin: getSetting(db, "session_reminder_min"), goMin: getSetting(db, "session_go_min") });
  const sent: string[] = [];
  for (const r of remindersToSend(reminders, plan.date, now, sentWith(db, now.date, SESSION_PREFIX))) {
    if (!(await notify(notifier, "athlete", sessionReminderMessage(r, plan, now, shortMotivationLines(db, plan, now, "seance"))))) continue;
    remember(db, now.date, `${SESSION_PREFIX}${r.id}`, r.start);
    sent.push(r.id);
  }
  return sent;
}

/** Rappel « quoi manger » 15 min (réglable) avant chaque prise liée à une séance, tant qu'elle n'est pas validée. */
export async function remindIntakes(db: Db, notifier: Notifier | null, now: LocalNow, plan: DayPlan, recipes: Parameters<typeof intakeReminderMessage>[1]): Promise<string[]> {
  if (!notifier) return [];
  const reminders = intakeReminders(plan, getSetting(db, "intake_reminder_min"));
  if (reminders.length === 0) return [];
  const logged = new Set(mealLogsFor(db, now.date).keys());
  const sent: string[] = [];
  for (const r of intakeRemindersToSend(reminders, plan.date, now, sentWith(db, now.date, INTAKE_PREFIX), logged)) {
    if (!(await notify(notifier, "athlete", intakeReminderMessage(r, recipes, now.date)))) continue;
    remember(db, now.date, `${INTAKE_PREFIX}${r.key}`, r.intake.time);
    sent.push(r.key);
  }
  return sent;
}

/**
 * Félicitations : envoyées une fois la série **complétée** (le palier vient d'être atteint par la
 * réussite du jour), jamais à l'avance. Pour la série « Repas », le plaisir gagné est noté
 * (il s'affiche ensuite sur le tableau de bord).
 */
export async function congratulate(db: Db, notifier: Notifier | null, now: LocalNow): Promise<string[]> {
  if (!notifier) return [];
  const m = loadMotivation(db, now);
  const items: { type: string; c: NonNullable<ReturnType<typeof congratulation>> }[] = [];
  const meals = congratulation(m.meals, m.rewards);
  if (meals) items.push({ type: `${STREAK_SENT_PREFIX}journee:${m.meals.milestone}`, c: meals });
  if (m.sport.milestone !== null) items.push({ type: `${STREAK_SENT_PREFIX}sport:${m.sport.milestone}`, c: { title: `Sport : ${m.sport.milestone} semaines !`, reward: null, next: null } });
  const due = items.filter((x) => !streakAlreadySent(db, now.date, x.type));
  if (due.length > 0) {
    if (!(await notify(notifier, "athlete", congratulationMessage(due.map((x) => x.c))))) return [];
    for (const x of due) remember(db, now.date, x.type, x.c.reward ?? "");
    return due.map((x) => x.type);
  }
  // Retour après un jour manqué : une fois, et seulement si aucun palier n'est franchi aujourd'hui.
  if (!m.comeback || items.length > 0 || streakAlreadySent(db, now.date, COMEBACK_SENT)) return [];
  if (!(await notify(notifier, "athlete", comebackMessage()))) return [];
  remember(db, now.date, COMEBACK_SENT, "");
  return [COMEBACK_SENT];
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
