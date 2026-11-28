import { fnv1a } from "@/domain/hash";
import { shoppingExport } from "@/domain/shopping";
import type { IsoDate, LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { esc } from "../telegram/format";
import { notify, type Notifier } from "../telegram/notifier";
import { liveWeek } from "./menu";

/** Lignes à acheter d'une semaine (`null` si le menu n'est pas généré). */
export function shoppingLines(db: Db, weekStart: IsoDate, now: LocalNow): string[] | null {
  const week = liveWeek(db, weekStart, now);
  return week ? shoppingExport(week.shopping.groups, week.shopping) : null;
}

const dm = (d: IsoDate) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Envoi de la liste restante sur Telegram (Athlète, ou Conjoint au choix). Découpée au-delà de 4000 caractères. */
export async function sendShoppingTelegram(
  db: Db,
  notifier: Notifier | null,
  weekStart: IsoDate,
  now: LocalNow,
  to: "athlete" | "conjoint",
): Promise<{ ok: boolean; message: string }> {
  const lines = shoppingLines(db, weekStart, now);
  if (!lines) return { ok: false, message: "Menu introuvable : génère d'abord la semaine" };
  if (lines.length === 0) return { ok: false, message: "Rien à acheter : tout est à la maison ou dans le chariot" };
  const text = [`🛒 <b>Courses — semaine du ${dm(weekStart)}</b> (${lines.length} article${lines.length > 1 ? "s" : ""})`, "", ...lines.map((l) => `• ${esc(l)}`)].join("\n");
  const ok = await notify(notifier, to, { text });
  const who = to === "athlete" ? "toi" : "ton conjoint";
  return ok
    ? { ok, message: `Liste envoyée sur Telegram à ${who} (${lines.length} article${lines.length > 1 ? "s" : ""})` }
    : { ok, message: `Envoi Telegram impossible (${to === "conjoint" ? "chat_id du conjoint" : "bot"} non configuré ou injoignable : Réglages → Connexions)` };
}

/** Identifiant de requête déterministe (déduplication côté Todoist). */
const requestId = (s: string) => `fuelme-${fnv1a(s).toString(16)}-${fnv1a(`x${s}`).toString(16)}`;

export const TODOIST_TASKS_URL = "https://api.todoist.com/api/v1/tasks";

/**
 * Connecteur Todoist facultatif : une tâche par article dans le projet `TODOIST_PROJECT_ID`.
 * Le jeton n'apparaît jamais dans les messages ni les logs.
 */
export async function sendShoppingTodoist(
  lines: readonly string[],
  cfg: { token: string; projectId: string },
  fetchImpl: typeof fetch = fetch,
  /** Clé stable (ex. semaine) : un renvoi après un échec partiel ne recrée pas les mêmes tâches. */
  idempotencyKey = "",
): Promise<{ ok: boolean; message: string }> {
  if (lines.length === 0) return { ok: false, message: "Rien à acheter : tout est à la maison ou dans le chariot" };
  let sent = 0;
  for (const content of lines) {
    try {
      const res = await fetchImpl(TODOIST_TASKS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          "Content-Type": "application/json",
          "X-Request-Id": requestId(`${idempotencyKey}|${cfg.projectId}|${content}`),
        },
        body: JSON.stringify({ content, project_id: cfg.projectId }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const message = `Todoist : HTTP ${res.status}${res.status === 401 || res.status === 403 ? " (jeton refusé)" : ""} — ${sent}/${lines.length} articles envoyés`;
        console.error("[fuelme]", message);
        return { ok: false, message };
      }
      sent += 1;
    } catch (e) {
      const message = `Todoist injoignable (${(e as Error).name}) — ${sent}/${lines.length} articles envoyés`;
      console.error("[fuelme]", message);
      return { ok: false, message };
    }
  }
  return { ok: true, message: `${sent} articles ajoutés à Todoist` };
}
