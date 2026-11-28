import { normalizeText } from "./text";
import type { CalendarEvent } from "./partner";
import type { IsoDate } from "./time";

/**
 * Bureau / Télétravail de l'Athlète déduit de son agenda (`ATHLETE_ICAL_URL`).
 * Priorité (côté serveur) : bascule manuelle > agenda à jour > jours par défaut des Réglages.
 */
export type WorkMode = "office" | "remote" | "travel";

export const WORK_MODE_RULES = {
  remoteKeywords: ["télétravail", "teletravail", "tt", "wfh", "congé", "congés", "conges", "rtt", "vacances"],
  travelKeywords: ["déplacement", "déplacements", "voyage"],
  officeKeywords: ["bureau", "présentiel", "presentiel", "site"],
  /** Titre annulé / reporté : jamais pris en compte. */
  cancelledRe: /\b(annule|annulee|reporte|reportee)\b/,
} as const;

const clean = (s: string) => normalizeText(s).replace(/[-_–—/]/g, " ").replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcher(keywords: readonly string[]): { word: RegExp | null; exact: Set<string> } {
  const words = keywords.map(clean).filter(Boolean);
  return { word: words.length ? new RegExp(`(?<![a-z0-9])(${words.map(escape).join("|")})(?![a-z0-9])`) : null, exact: new Set(words) };
}

export interface WorkModeSignal {
  mode: WorkMode;
  office: boolean;
  reason: string;
}

/**
 * Télétravail : événement journée entière dont le titre contient le mot-clé (mot entier), ou événement
 * minuté commençant ce jour dont le TITRE ENTIER est le mot-clé. Bureau : titre entier uniquement
 * (journée entière ou minuté) — fail-safe allergie. « Point TT équipe », « Bureau de vote » ignorés.
 * Les deux types le même jour → Télétravail (dans le doute, à la maison : verrou allergie actif).
 */
export function workModeFromAgenda(
  date: IsoDate,
  events: readonly CalendarEvent[],
  remoteKeywords: readonly string[],
  officeKeywords: readonly string[],
  travelKeywords: readonly string[] = [],
): WorkModeSignal | null {
  const remote = matcher(remoteKeywords);
  const office = matcher(officeKeywords);
  const travel = matcher(travelKeywords);
  let remoteHit: string | null = null;
  let officeHit: string | null = null;
  let travelHit: string | null = null;
  for (const e of events) {
    const t = clean(e.summary);
    if (!t || WORK_MODE_RULES.cancelledRe.test(t)) continue;
    const allDay = e.start.time === null;
    if (allDay ? !(e.start.date <= date && e.end.date > date) : e.start.date !== date) continue;
    // Télétravail : mot entier sur une journée entière. Bureau : TOUJOURS le titre entier (« Bureau de
    // vote », « Pas de bureau », « Visite site client » ne doivent jamais retirer le conjoint du déjeuner).
    if (!remoteHit && (allDay ? !!remote.word?.test(t) : remote.exact.has(t))) remoteHit = e.summary;
    if (!travelHit && (allDay ? !!travel.word?.test(t) : travel.exact.has(t))) travelHit = e.summary;
    if (!officeHit && office.exact.has(t)) officeHit = e.summary;
  }
  // Télétravail > Déplacement > Bureau (dans le doute, à la maison).
  if (remoteHit) return { mode: "remote", office: false, reason: `« ${remoteHit} »` };
  if (travelHit) return { mode: "travel", office: false, reason: `« ${travelHit} »` };
  if (officeHit) return { mode: "office", office: true, reason: `« ${officeHit} »` };
  return null;
}
