import { toMinutes, type LocalNow } from "@/domain/time";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";

/** Ce qui vient de changer : le fait, puis la suite. */
export interface SurpriseAnswer {
  title: string;
  lines: string[];
}

/** La réponse reste sur l'accueil le temps de la lire et de l'appliquer. */
const NOTE_SHOWN_MIN = 60;

export const saveSurpriseNote = (db: Db, now: LocalNow, a: SurpriseAnswer) => setSetting(db, "surprise_note", { date: now.date, time: now.time, title: a.title.slice(0, 300), lines: a.lines });

export function loadSurpriseNote(db: Db, now: LocalNow): SurpriseAnswer | null {
  const n = getSetting(db, "surprise_note");
  return n && n.date === now.date && toMinutes(now.time) - toMinutes(n.time) < NOTE_SHOWN_MIN ? { title: n.title, lines: n.lines } : null;
}
