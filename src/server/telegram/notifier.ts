import type { OutgoingMessage } from "./format";

/** Transport d'envoi (grammY en production, faux transport en test). */
export interface Transport {
  send(chatId: string, msg: OutgoingMessage): Promise<void>;
}

export interface Notifier {
  chatIds: { athlete?: string; conjoint?: string };
  transport: Transport;
}

const g = globalThis as unknown as { __fuelmeNotifier?: Notifier | null };

export const setNotifier = (n: Notifier | null) => {
  g.__fuelmeNotifier = n;
};
export const getNotifier = (): Notifier | null => g.__fuelmeNotifier ?? null;

/** Envoie au rôle ; `false` si le bot n'est pas configuré ou si l'envoi échoue (réessayé plus tard). */
export async function notify(n: Notifier | null, role: "athlete" | "conjoint", msg: OutgoingMessage): Promise<boolean> {
  const chatId = n?.chatIds[role];
  if (!n || !chatId) return false;
  try {
    await n.transport.send(chatId, msg);
    return true;
  } catch (e) {
    console.error(`[fuelme] Telegram (${role}) :`, (e as Error).message);
    return false;
  }
}
