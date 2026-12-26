import cron, { type ScheduledTask } from "node-cron";
import { fireDueCookTimers } from "./services/cookTimers";
import { toLocalNow } from "./clock";
import { getConfig } from "./connections";
import { getEnv } from "./env";
import { intervalsClientFromEnv } from "./intervals/fromEnv";
import { runSync } from "./intervals/sync";
import { clearAthleteCalendar, syncAthleteCalendar } from "./athleteCalendar";
import { clearPartnerCalendar, syncPartnerCalendar } from "./partner";
import { getDb } from "./runtime";
import { clearGarminCycle, syncGarminCycle } from "./garmin/sync";
import { syncWithings } from "./withings/sync";
import { BOT_COMMANDS, botTransport, createBot } from "./telegram/bot";
import { getNotifier, setNotifier } from "./telegram/notifier";
import { runNotifications } from "./telegram/runner";
import { easeIfTired, velocityFallback } from "./surprise";
import { refreshUsual } from "./usual";
import { runWeek } from "./weekReady";

const g = globalThis as unknown as {
  __fuelmeTasks?: ScheduledTask[];
  /** Arrêt du bot en cours (redémarrage après un changement de connexions). */
  __fuelmeStopBot?: (() => Promise<void>) | null;
  __fuelmeTimers?: ReturnType<typeof setTimeout>[];
  __fuelmeSignals?: boolean;
  __fuelmeUnknownChat?: UnknownChat | null;
  /** File d'attente des redémarrages (jamais deux en parallèle). */
  __fuelmeRestart?: Promise<void>;
};

export interface UnknownChat {
  id: string;
  /** Prénom / @pseudo Telegram, pour reconnaître SA conversation avant de l'autoriser. */
  name: string;
  at: string;
}
/** Une suggestion plus ancienne n'est plus proposée. */
export const UNKNOWN_CHAT_TTL_MS = 15 * 60_000;

/** Dernier chat Telegram non autorisé ayant écrit au bot (aide à trouver son chat_id dans Réglages). */
export function lastUnknownChat(nowMs = Date.now()): UnknownChat | null {
  const c = g.__fuelmeUnknownChat;
  return c && nowMs - Date.parse(c.at) < UNKNOWN_CHAT_TTL_MS ? c : null;
}

/**
 * Redémarre les tâches après un changement de connexions (Réglages) : synchros, agendas, bot Telegram.
 * Sans effet si le planificateur n'a jamais démarré (tests, build).
 */
export function restartScheduler(): Promise<void> {
  // Sérialisé : deux enregistrements simultanés ne laissent jamais deux bots ni deux séries de tâches.
  const run = () => doRestart().catch((e: Error) => console.error("[fuelme] redémarrage des tâches :", e.message));
  g.__fuelmeRestart = (g.__fuelmeRestart ?? Promise.resolve()).then(run, run);
  return g.__fuelmeRestart;
}

async function doRestart(): Promise<void> {
  if (!g.__fuelmeTasks) return;
  for (const t of g.__fuelmeTasks) await Promise.resolve(t.destroy()).catch(() => undefined);
  for (const t of g.__fuelmeTimers ?? []) clearTimeout(t);
  // Arrêt du bot borné à 5 s : une connexion Telegram bloquée ne fige pas l'enregistrement.
  const stop = g.__fuelmeStopBot;
  if (stop) await Promise.race([stop().catch(() => undefined), new Promise((r) => setTimeout(r, 5_000))]);
  g.__fuelmeStopBot = null;
  g.__fuelmeUnknownChat = null;
  setNotifier(null);
  g.__fuelmeTasks = undefined;
  startScheduler();
}

/** Tâches du processus serveur (une seule fois, même en hot-reload) : synchro intervals.icu, bot Telegram, notifications. */
export function startScheduler(): void {
  if (g.__fuelmeTasks) return;
  g.__fuelmeTasks = [];
  g.__fuelmeTimers = [];
  const later = (fn: () => void, ms: number) => g.__fuelmeTimers!.push(setTimeout(fn, ms));
  // Connexions saisies dans Réglages prioritaires sur `.env`.
  const env = getConfig(getDb(), getEnv());
  const now = () => toLocalNow(new Date(), env.APP_TIMEZONE);

  // --- intervals.icu ---
  const client = intervalsClientFromEnv(env);
  if (client) {
    const sync = async () => {
      await runSync(getDb(), client, now());
      // Nuit difficile lue dans les données du matin : la séance du jour s'allège toute seule.
      await easeIfTired(getDb(), getNotifier(), now());
    };
    g.__fuelmeTasks.push(cron.schedule("*/30 * * * *", sync, { timezone: env.APP_TIMEZONE, name: "intervals-sync", noOverlap: true }));
    // Velocity choisi pour alléger, mais muet : décalé de 3 min pour ne jamais tomber pendant la synchro ci-dessus.
    const fallback = async () => {
      await velocityFallback(getDb(), () => runSync(getDb(), client, now()), getNotifier(), now);
    };
    g.__fuelmeTasks.push(cron.schedule("3-58/5 * * * *", fallback, { timezone: env.APP_TIMEZONE, name: "velocity-fallback", noOverlap: true }));
    later(() => void sync(), 5_000);
    console.info("[fuelme] synchro intervals.icu planifiée toutes les 30 min");
  } else {
    console.info("[fuelme] intervals.icu non configuré (INTERVALS_API_KEY / INTERVALS_ATHLETE_ID) : synchro désactivée");
    // Les séances habituelles des semaines qui arrivent s'écrivent alors ici, chaque nuit.
    const usual = () => refreshUsual(getDb(), now());
    g.__fuelmeTasks.push(cron.schedule("5 3 * * *", usual, { timezone: env.APP_TIMEZONE, name: "usual-sessions", noOverlap: true }));
    later(usual, 5_000);
  }

  // --- Garmin Connect (clé personnelle) : cycle, pour le suivi du poids ---
  if (env.GARMIN_PERSONAL_API_KEY) {
    const key = env.GARMIN_PERSONAL_API_KEY;
    const syncGarmin = async () => {
      const r = await syncGarminCycle(getDb(), key, now().date);
      if (!r.skipped) console.info(`[fuelme] Garmin (cycle) : ${r.ok ? "lu" : `échec, ${r.message}`}`);
    };
    g.__fuelmeTasks.push(cron.schedule("23 */6 * * *", syncGarmin, { timezone: env.APP_TIMEZONE, name: "garmin-cycle", noOverlap: true }));
    later(() => void syncGarmin(), 8_000);
    console.info("[fuelme] cycle Garmin Connect lu toutes les 6 h");
  } else {
    clearGarminCycle(getDb());
  }

  // --- Withings : poids et composition corporelle (autorisation donnée dans Réglages) ---
  if (env.WITHINGS_CLIENT_ID && env.WITHINGS_CLIENT_SECRET && env.WITHINGS_REFRESH_TOKEN) {
    const syncW = async () => {
      const r = await syncWithings(getDb(), now().date);
      if (!r.ok) console.info(`[fuelme] Withings : échec, ${r.message}`);
    };
    g.__fuelmeTasks.push(cron.schedule("11,41 * * * *", syncW, { timezone: env.APP_TIMEZONE, name: "withings-weight", noOverlap: true }));
    later(() => void syncW(), 9_000);
    console.info("[fuelme] pesées Withings lues toutes les 30 min");
  }

  // --- Agenda du conjoint (flux iCal privé) ---
  if (env.PARTNER_ICAL_URL) {
    const url = env.PARTNER_ICAL_URL;
    const syncPartner = async () => {
      await syncPartnerCalendar(getDb(), url, now().date, env.APP_TIMEZONE);
    };
    g.__fuelmeTasks.push(cron.schedule("*/30 * * * *", syncPartner, { timezone: env.APP_TIMEZONE, name: "partner-ical", noOverlap: true }));
    later(() => void syncPartner(), 7_000);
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
    later(() => void syncAthlete(), 6_000);
    console.info("[fuelme] agenda Athlète (Bureau / Télétravail) synchronisé toutes les 30 min");
  } else {
    clearAthleteCalendar(getDb());
  }

  // --- Menu de la semaine : prêt le vendredi à 18 h, réparé juste après chaque synchro ---
  const week = async () => {
    await runWeek(getDb(), getNotifier(), now());
  };
  g.__fuelmeTasks.push(cron.schedule("2,32 * * * *", week, { timezone: env.APP_TIMEZONE, name: "week-ready", noOverlap: true }));
  later(() => void week().catch((e: Error) => console.error("[fuelme] menu de la semaine :", e.message)), 20_000);

  // --- Telegram (long-polling) ---
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.info("[fuelme] Telegram non configuré (jeton du bot) : bot désactivé");
    return;
  }
  // Sans chat_id Athlète, le bot démarre quand même : il ignore tout le monde en silence mais retient le
  // dernier chat_id vu, proposé dans Réglages → Connexions.
  if (!env.TELEGRAM_ATHLETE_CHAT_ID) console.info("[fuelme] Telegram : chat_id Athlète manquant — écris au bot puis reporte l'identifiant dans Réglages");
  const chatIds = { athlete: env.TELEGRAM_ATHLETE_CHAT_ID, conjoint: env.TELEGRAM_CONJOINT_CHAT_ID };
  let notifierRef: Parameters<typeof setNotifier>[0] = null;
  const onUnknownChat = (id: string, name: string) => {
    g.__fuelmeUnknownChat = { id, name: name.slice(0, 60), at: new Date().toISOString() };
  };
  const bot = createBot(env.TELEGRAM_BOT_TOKEN, { getDb, now, chatIds, notifier: () => notifierRef, onUnknownChat }, undefined, env.TELEGRAM_API_ROOT);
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
  if (env.TELEGRAM_ATHLETE_CHAT_ID) {
    const tick = async () => {
      await runNotifications(getDb(), notifierRef, now());
      // Minuteurs de cuisine : rattrapage (l'envoi à l'heure exacte est programmé au lancement du minuteur).
      await fireDueCookTimers(getDb(), notifierRef, Date.now());
    };
    g.__fuelmeTasks.push(cron.schedule("* * * * *", tick, { timezone: env.APP_TIMEZONE, name: "telegram-notifications", noOverlap: true }));
    later(() => void tick(), 10_000);
  }

  g.__fuelmeStopBot = async () => {
    stopping = true;
    await bot.stop().catch(() => undefined);
  };
  // Signaux enregistrés une seule fois : ils arrêtent le bot COURANT (après un redémarrage aussi).
  if (!g.__fuelmeSignals) {
    g.__fuelmeSignals = true;
    const stop = async () => {
      await g.__fuelmeStopBot?.().catch(() => undefined);
      process.exit(0);
    };
    process.once("SIGTERM", () => void stop());
    process.once("SIGINT", () => void stop());
  }
}
