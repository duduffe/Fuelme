import cron, { type ScheduledTask } from "node-cron";
import { toLocalNow } from "./clock";
import { getEnv } from "./env";
import { intervalsClientFromEnv } from "./intervals/fromEnv";
import { runSync } from "./intervals/sync";
import { getDb } from "./runtime";

const g = globalThis as unknown as { __fuelmeTasks?: ScheduledTask[] };

/** Tâches planifiées du processus serveur (une seule fois, même en hot-reload). Le bot Telegram s'ajoutera au jalon 4. */
export function startScheduler(): void {
  if (g.__fuelmeTasks) return;
  g.__fuelmeTasks = [];
  const env = getEnv();
  const client = intervalsClientFromEnv(env);
  if (!client) {
    console.info("[fuelme] intervals.icu non configuré (INTERVALS_API_KEY / INTERVALS_ATHLETE_ID) : synchro désactivée");
    return;
  }
  const sync = async () => {
    await runSync(getDb(), client, toLocalNow(new Date(), env.APP_TIMEZONE).date);
  };
  g.__fuelmeTasks.push(
    cron.schedule("*/30 * * * *", sync, { timezone: env.APP_TIMEZONE, name: "intervals-sync", noOverlap: true }),
  );
  setTimeout(() => void sync(), 5_000);
  console.info("[fuelme] synchro intervals.icu planifiée toutes les 30 min");
}
