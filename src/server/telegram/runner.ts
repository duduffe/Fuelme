import { and, eq } from "drizzle-orm";
import { officeDayInfo } from "../plan";
import { allergyConflicts, getWeek, weekProgress } from "../services/menu";
import { esc } from "./format";
import { conjointSignature, type DayPlan } from "@/domain/dayPlan";
import { congratulation } from "@/domain/motivation";
import { inSession, stepToSend } from "@/domain/steps";
import { loadLaunch, loadMotivation, shortMotivationLines, STREAK_SENT_PREFIX, streakAlreadySent } from "../services/motivation";
import { closingText, DAY_DONE, loadSteps, toClose, type DayContext } from "../services/steps";
import { vacationFor } from "../vacations";
import { runWeek } from "../weekReady";
import type { Vacation } from "@/domain/vacation";
import { dueNotifications, toSend, type DueNotification, type NotificationType } from "@/domain/notifications";
import { addDays, weekStart, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadContext } from "./context";
import { congratulationMessage, conjointMessage, comebackMessage, vacationEndMessage, vacationMessage, weeklySummaryMessage } from "./messages";
import { getProof, sessionTitleOf } from "../services/careProofs";
import { CARE_ASK, careRows } from "./careMessages";
import { stepMessage } from "./stepMessages";
import { loadWeeklySummary } from "../services/weekly";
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

/** Appelé chaque minute : la consigne du moment, et les notifications échues (rattrapage ≤ 2 h), une seule fois chacune. */
export async function runNotifications(db: Db, notifier: Notifier | null, now: LocalNow): Promise<string[]> {
  // Un seul passage à la fois (tick de démarrage + tick cron) : jamais de double envoi.
  if (g.__fuelmeNotifRunning) return [];
  g.__fuelmeNotifRunning = true;
  try {
    return await runOnce(db, notifier, now);
  } finally {
    g.__fuelmeNotifRunning = false;
  }
}

async function runOnce(db: Db, notifier: Notifier | null, now: LocalNow): Promise<string[]> {
  const ctx = loadContext(db, now.date, now);
  // Pendant une séance, rien ne part vers l'Athlète : ce qui est dû attend la fin.
  const busy = inSession(ctx.plan, now.time);
  const vacation = vacationFor(db, now.date);
  if (vacation) return runVacation(db, notifier, now, ctx, vacation, busy);
  const due = dueNotifications(now.date, {
    conjoint: getSetting(db, "notify_conjoint"),
    weekly: { weekday: getSetting(db, "weekly_summary_day"), time: getSetting(db, "weekly_summary_time") },
  });
  const sent: string[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    if (busy && n.role === "athlete") continue;
    // Resto en famille : rien à préparer, donc rien à envoyer.
    if (n.type === "conjoint_evening" && ctx.card.familyOut) continue;
    if (!(await notify(notifier, n.role, n.type === "conjoint_evening" ? conjointMessage(ctx.card, now.date) : weeklyMessage(db, ctx.plan, now)))) continue;
    remember(db, now.date, n.type, n.type === "conjoint_evening" ? conjointSignature(ctx.plan) : null);
    sent.push(n.type);
    // Conflits allergie déjà signalés dans la carte : pas d'alerte séparée en doublon.
    if (n.type === "conjoint_evening" && ctx.allergy.length > 0) remember(db, now.date, "allergy_alert", allergyKey(ctx.allergy));
  }
  await alertAllergyIfNeeded(db, notifier, now, busy);
  if (busy) return sent;
  sent.push(...(await sendStep(db, notifier, now, ctx)));
  await congratulate(db, notifier, now);
  return sent;
}

/** Bilan du dimanche soir. */
function weeklyMessage(db: Db, plan: DayPlan, now: LocalNow) {
  return weeklySummaryMessage(loadWeeklySummary(db, now), shortMotivationLines(db, plan, now, "matin"), [
    ...bodyTrendLines(recentMeasures(db, now.date), now.date, loadTapeReminder(db, now.date).due),
    ...loadCheckpoint(db, now.date).lines,
    ...(loadLaunch(db, now.date)?.review ?? []).map((l) => `Lancement · ${l}`),
  ]);
}

/** « Demain, on reprend », le dernier soir des vacances. */
const VACATION_END_AT = "18:00";

/**
 * Vacances : silence, sauf un mot le premier matin, un autre le dernier soir, et le départ des séances prévues.
 * Même rattrapage que les autres messages.
 */
async function runVacation(db: Db, notifier: Notifier | null, now: LocalNow, ctx: DayContext, v: Vacation & { back: string }, busy: boolean): Promise<string[]> {
  if (busy) return [];
  const due: DueNotification[] = [
    ...(v.from === now.date ? [{ type: "athlete_morning" as const, role: "athlete" as const, due: getSetting(db, "notify_athlete_morning") }] : []),
    ...(v.to === now.date ? [{ type: "athlete_evening" as const, role: "athlete" as const, due: VACATION_END_AT }] : []),
  ];
  const sent: string[] = [];
  for (const n of toSend(due, now.date, now, sentToday(db, now.date))) {
    const msg = n.type === "athlete_morning"
      ? vacationMessage(v, ctx.plan.sessions)
      : vacationEndMessage(weekProgress(getWeek(db, weekStart(v.back))).hasMenu, loadMotivation(db, now).meals.current);
    if (!(await notify(notifier, n.role, msg))) continue;
    remember(db, now.date, n.type, "vacances");
    sent.push(n.type);
  }
  sent.push(...(await sendStep(db, notifier, now, ctx)));
  await congratulate(db, notifier, now);
  return sent;
}

const STEP_PREFIX = "step:";
/** Consigne dépassée avant d'avoir pu partir : elle n'est pas envoyée après coup. */
const STEP_MISSED = "passee";
const COMEBACK_SENT = "comeback";

/**
 * La consigne du moment, une seule fois, à son heure. Un envoi manqué est réessayé à la minute suivante ; après un
 * arrêt, seule la dernière consigne échue part (moins d'une heure de retard), les autres sont oubliées sans bruit.
 */
async function sendStep(db: Db, notifier: Notifier | null, now: LocalNow, ctx: DayContext): Promise<string[]> {
  if (!notifier?.chatIds.athlete) return [];
  const day = loadSteps(db, now.date, now, ctx);
  const rows = [...sentToday(db, now.date)].filter(([type]) => type.startsWith(STEP_PREFIX));
  const { send, skip } = stepToSend(day.steps, now.time, new Set(rows.map(([type]) => type.slice(STEP_PREFIX.length))), day.done);
  if (send) {
    const first = !rows.some(([, key]) => key !== STEP_MISSED);
    const yesterday = addDays(now.date, -1);
    const firstSession = day.steps.find((s) => s.kind === "seance");
    const msg = stepMessage(send, now.date, {
      ...(send.id === DAY_DONE ? { closing: `${send.lines.length ? "Puis touche" : "Touche"} ${closingText(db, day)}` } : {}),
      motivation: send.id === DAY_DONE ? shortMotivationLines(db, ctx.plan, now, "soir") : send.id === firstSession?.id ? shortMotivationLines(db, ctx.plan, now, "seance") : [],
      ...(send.id === DAY_DONE ? { care: { ask: CARE_ASK, rows: careRows(now.date, getProof(db, now.date), sessionTitleOf(ctx.plan) !== null) } } : {}),
      yesterday: first && toClose(db, yesterday, now) ? yesterday : null,
    });
    if (!(await notify(notifier, "athlete", msg))) return [];
  }
  for (const id of skip) remember(db, now.date, `${STEP_PREFIX}${id}`, STEP_MISSED);
  if (!send) return [];
  remember(db, now.date, `${STEP_PREFIX}${send.id}`, send.time);
  return [`${STEP_PREFIX}${send.id}`];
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

function remember(db: Db, date: string, type: string, key: string | null) {
  const sentAt = new Date().toISOString();
  db.insert(notificationsSent)
    .values({ date, type, payloadHash: key, sentAt })
    .onConflictDoUpdate({ target: [notificationsSent.date, notificationsSent.type], set: { payloadHash: key, sentAt } })
    .run();
}

/**
 * Alerte allergie : un repas partagé avec le conjoint (agenda ou bascule) tombe sur un plat
 * « Sans conjoint (autres plats avec œufs) ». L'appli change d'abord le plat elle-même (`runWeek`) ; l'alerte ne part
 * que si rien ne convient, ou pendant la séance de l'Athlète.
 * - Athlète : prévenue dès que le conflit apparaît (à toute heure), avec un bouton « Changer le plat ».
 * - Conjoint : prévenu si la carte de 17h30 est déjà partie (avant, la carte porte le bandeau).
 * Une fois par conflit et par destinataire ; à nouveau s'il réapparaît après avoir été résolu. `holdAthlete` : elle est
 * en séance, son alerte attend la fin.
 */
export async function alertAllergyIfNeeded(db: Db, notifier: Notifier | null, now: LocalNow, holdAthlete = false): Promise<boolean> {
  if (allergyConflicts(db, now.date).length > 0) await runWeek(db, notifier, now);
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
  if (!holdAthlete && db.select().from(notificationsSent).where(whereOf("allergy_alert_athlete")).get()?.payloadHash !== key) {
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
