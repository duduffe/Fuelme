import cron, { type ScheduledTask } from "node-cron";
import { toLocalNow } from "./clock";
import { getEnv } from "./env";
import { intervalsClientFromEnv } from "./intervals/fromEnv";
import { runSync } from "./intervals/sync";
import { clearAthleteCalendar, syncAthleteCalendar } from "./athleteCalendar";
import { clearPartnerCalendar, syncPartnerCalendar } from "./partner";
import { getDb } from "./runtime";
import { BOT_COMMANDS, botTransport, createBot } from "./telegram/bot";
import { setNotifier } from "./telegram/notifier";
import { runNotifications } from "./telegram/runner";

const g = globalThis as unknown as { __fuelmeTasks?: ScheduledTask[] };

/** Tâches du processus serveur (une seule fois, même en hot-reload) : synchro intervals.icu, bot Telegram, notifications. */
export function startScheduler(): void {
  if (g.__fuelmeTasks) return;
  g.__fuelmeTasks = [];
  const env = getEnv();
  const now = () => toLocalNow(new Date(), env.APP_TIMEZONE);

  // --- intervals.icu ---
  const client = intervalsClientFromEnv(env);
  if (client) {
    const sync = async () => {
      await runSync(getDb(), client, now().date);
    };
    g.__fuelmeTasks.push(cron.schedule("*/30 * * * *", sync, { timezone: env.APP_TIMEZONE, name: "intervals-sync", noOverlap: true }));
    setTimeout(() => void sync(), 5_000);
    console.info("[fuelme] synchro intervals.icu planifiée toutes les 30 min");
  } else {
    console.info("[fuelme] intervals.icu non configuré (INTERVALS_API_KEY / INTERVALS_ATHLETE_ID) : synchro désactivée");
  }

  // --- Agenda du conjoint (flux iCal privé) ---
  if (env.PARTNER_ICAL_URL) {
    const url = env.PARTNER_ICAL_URL;
    const syncPartner = async () => {
      await syncPartnerCalendar(getDb(), url, now().date, env.APP_TIMEZONE);
    };
    g.__fuelmeTasks.push(cron.schedule("*/30 * * * *", syncPartner, { timezone: env.APP_TIMEZONE, name: "partner-ical", noOverlap: true }));
    setTimeout(() => void syncPartner(), 7_000);
    console.info("[fuelme] agenda du conjoint synchronisé toutes les 30 min");
  } else {
    clearPartnerCalendar(getDb());
  }

  // --- Agenda de l'Athlète (Bureau / Télétravail) ---
  if (env.ATHLETE_ICAL_URL) {
    const url = env.ATHLETE_ICAL_URL;
    const syncAthlete = async () => {
      await syncAthleteCalendar(getDb(), url, now().date, env.APP_TIMEZONE);
    };
    g.__fuelmeTasks.push(cron.schedule("*/30 * * * *", syncAthlete, { timezone: env.APP_TIMEZONE, name: "athlete-ical", noOverlap: true }));
    setTimeout(() => void syncAthlete(), 6_000);
    console.info("[fuelme] agenda Athlète (Bureau / Télétravail) synchronisé toutes les 30 min");
  } else {
    clearAthleteCalendar(getDb());
  }

  // --- Telegram (long-polling) ---
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ATHLETE_CHAT_ID) {
    console.info("[fuelme] Telegram non configuré (TELEGRAM_BOT_TOKEN / TELEGRAM_ATHLETE_CHAT_ID) : bot désactivé");
    return;
  }
  const chatIds = { athlete: env.TELEGRAM_ATHLETE_CHAT_ID, conjoint: env.TELEGRAM_CONJOINT_CHAT_ID };
  let notifierRef: Parameters<typeof setNotifier>[0] = null;
  const bot = createBot(env.TELEGRAM_BOT_TOKEN, { getDb, now, chatIds, notifier: () => notifierRef }, undefined, env.TELEGRAM_API_ROOT);
  notifierRef = { chatIds, transport: botTransport(bot) };
  setNotifier(notifierRef);

  void bot.api.setMyCommands(BOT_COMMANDS).catch((e: Error) => console.error("[fuelme] Telegram setMyCommands :", e.message));
  // Long-polling relancé automatiquement (409 : autre instance sur le même token, 401 : token invalide,
  // coupure réseau). Les boutons tapés pendant une coupure sont ignorés (drop_pending_updates) :
  // un zap rejoué des heures plus tard fausserait la règle J-1 des 19h00.
  let stopping = false;
  const poll = async () => {
    while (!stopping) {
      try {
        await bot.start({ drop_pending_updates: true, onStart: (me) => console.info(`[fuelme] bot Telegram @${me.username} démarré (long-polling)`) });
        return;
      } catch (e) {
        console.error("[fuelme] bot Telegram interrompu :", (e as Error).message, "— nouvel essai dans 60 s (un autre processus utilise-t-il le même token ?)");
        await new Promise((r) => setTimeout(r, 60_000));
      }
    }
  };
  void poll();

  // Notifications : vérifiées chaque minute (et au démarrage, avec rattrapage plafonné à 2 h).
  const tick = async () => {
    await runNotifications(getDb(), notifierRef, now());
  };
  g.__fuelmeTasks.push(cron.schedule("* * * * *", tick, { timezone: env.APP_TIMEZONE, name: "telegram-notifications", noOverlap: true }));
  setTimeout(() => void tick(), 10_000);

  const stop = async () => {
    stopping = true;
    await bot.stop().catch(() => undefined);
    process.exit(0);
  };
  process.once("SIGTERM", () => void stop());
  process.once("SIGINT", () => void stop());
}
