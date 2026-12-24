import { COOK_TIMER_MAX, splitDueTimers, withTimer, type CookTimer } from "@/domain/cookView";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { esc } from "../telegram/format";
import { notify, type Notifier } from "../telegram/notifier";

/** Enregistre un minuteur de cuisine ; le message part à l'heure de fin (`fireDueCookTimers`). */
export function startCookTimer(db: Db, t: CookTimer): void {
  setSetting(db, "cook_timers", withTimer(getSetting(db, "cook_timers"), t));
}

export function stopCookTimer(db: Db, key: string): void {
  setSetting(db, "cook_timers", getSetting(db, "cook_timers").filter((t) => t.key !== key));
}

/** Tous les minuteurs d'un même travail (clés `prefix…`), remplacés d'un coup. */
export function replaceCookTimers(db: Db, prefix: string, timers: readonly CookTimer[]): void {
  setSetting(db, "cook_timers", [...getSetting(db, "cook_timers").filter((t) => !t.key.startsWith(prefix)), ...timers].slice(-COOK_TIMER_MAX));
}

/** Envoie à l'Athlète les minuteurs échus (une fois) ; renvoie leurs clés. Sans Telegram : simplement retirés. */
export async function fireDueCookTimers(db: Db, notifier: Notifier | null, nowMs: number): Promise<string[]> {
  const all = getSetting(db, "cook_timers");
  const { due, rest } = splitDueTimers(all, nowMs);
  if (rest.length !== all.length) setSetting(db, "cook_timers", rest);
  for (const t of due) await notify(notifier, "athlete", { text: `⏱ <b>${esc(t.title ?? "C'est prêt !")}</b>\n${esc(t.label)}` });
  return due.map((t) => t.key);
}

let armed: ReturnType<typeof setTimeout> | undefined;
/** Le prochain minuteur part à l'heure exacte ; la vérification de chaque minute rattrape un redémarrage du serveur. */
export function armCookTimers(db: Db, notifier: () => Notifier | null): void {
  clearTimeout(armed);
  const next = Math.min(...getSetting(db, "cook_timers").map((t) => t.endsAt));
  if (!Number.isFinite(next)) return;
  armed = setTimeout(() => void fireDueCookTimers(db, notifier(), Date.now()).catch(() => undefined).finally(() => armCookTimers(db, notifier)), Math.max(0, next - Date.now()) + 500);
  armed.unref?.();
}
