import { splitDueTimers, withTimer, type CookTimer } from "@/domain/cookView";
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

/** Envoie à l'Athlète les minuteurs échus (une fois) ; renvoie leurs clés. Sans Telegram : simplement retirés. */
export async function fireDueCookTimers(db: Db, notifier: Notifier | null, nowMs: number): Promise<string[]> {
  const all = getSetting(db, "cook_timers");
  const { due, rest } = splitDueTimers(all, nowMs);
  if (rest.length !== all.length) setSetting(db, "cook_timers", rest);
  for (const t of due) await notify(notifier, "athlete", { text: `⏱ <b>C'est prêt !</b>\n${esc(t.label)}` });
  return due.map((t) => t.key);
}
