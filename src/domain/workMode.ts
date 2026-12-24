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
  /** Parmi les titres ci-dessus, ceux qui s'affichent « Congés » (sauf si le titre dit aussi qu'on travaille). */
  leaveKeywords: ["congé", "congés", "rtt", "vacances"],
  workingKeywords: ["télétravail", "tt", "wfh"],
  travelKeywords: ["déplacement", "déplacements", "voyage"],
  officeKeywords: ["bureau", "présentiel", "presentiel", "site"],
  /** Titre annulé / reporté : jamais pris en compte. */
  cancelledRe: /\b(annulee?s?|reportee?s?)\b/,
} as const;

const clean = (s: string) => normalizeText(s).replace(/[-_–—/]/g, " ").replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcher(keywords: readonly string[]): { word: RegExp | null; prefix: RegExp | null; exact: Set<string> } {
  const words = keywords.map(clean).filter(Boolean);
  const alt = words.map(escape).join("|");
  return {
    word: words.length ? new RegExp(`(?<![a-z0-9])(${alt})(?![a-z0-9])`) : null,
    prefix: words.length ? new RegExp(`^(${alt})(?![a-z0-9])`) : null,
    exact: new Set(words),
  };
}

/** Titre qui COMMENCE par un mot-clé de déplacement (« Déplacement Client X », « Voyage Lyon »). */
export function isTravelTitle(summary: string, travelKeywords: readonly string[] = WORK_MODE_RULES.travelKeywords): boolean {
  const t = clean(summary);
  return !!t && !WORK_MODE_RULES.cancelledRe.test(t) && !!matcher(travelKeywords).prefix?.test(t);
}

const LEAVE = matcher(WORK_MODE_RULES.leaveKeywords).word!;
const WORKING = matcher(WORK_MODE_RULES.workingKeywords).word!;
const isLeaveTitle = (cleaned: string) => LEAVE.test(cleaned) && !WORKING.test(cleaned);

/** Un événement minuté couvre `date` s'il la touche (fin à 00:00 exclue : rien le jour de fin). */
function timedCovers(e: CalendarEvent, date: IsoDate): boolean {
  if (e.start.date > date || e.end.date < date) return false;
  return e.end.date > date || (e.end.time ?? "00:00") > "00:00" || e.start.date === date;
}

export interface WorkModeSignal {
  mode: WorkMode;
  office: boolean;
  reason: string;
  /** Congés à la maison : journée identique au Télétravail, seule l'étiquette change. */
  leave?: true;
}

/**
 * Télétravail : événement journée entière dont le titre contient le mot-clé (mot entier), ou événement
 * minuté commençant ce jour dont le TITRE ENTIER est le mot-clé. Déplacement : comme Télétravail en
 * journée entière ; minuté, titre qui COMMENCE par le mot-clé, sur chaque jour couvert. Bureau : titre entier uniquement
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
  let leaveHit: string | null = null;
  let officeHit: string | null = null;
  let travelHit: string | null = null;
  for (const e of events) {
    const t = clean(e.summary);
    if (!t || WORK_MODE_RULES.cancelledRe.test(t)) continue;
    const allDay = e.start.time === null;
    // Déplacement minuté : chaque jour couvert, titre qui commence par le mot-clé (« Déplacement Client X », mer. 06:00 → jeu. 20:40).
    if (!travelHit && !allDay && timedCovers(e, date) && !!travel.prefix?.test(t)) travelHit = e.summary;
    if (allDay ? !(e.start.date <= date && e.end.date > date) : e.start.date !== date) continue;
    // Télétravail : mot entier sur une journée entière. Bureau : TOUJOURS le titre entier (« Bureau de
    // vote », « Pas de bureau », « Visite site client » ne doivent jamais retirer le conjoint du déjeuner).
    if (allDay ? !!remote.word?.test(t) : remote.exact.has(t)) {
      remoteHit ??= e.summary;
      if (isLeaveTitle(t)) leaveHit ??= e.summary;
    }
    if (!travelHit && (allDay ? !!travel.word?.test(t) : travel.exact.has(t))) travelHit = e.summary;
    if (!officeHit && office.exact.has(t)) officeHit = e.summary;
  }
  // Télétravail > Déplacement > Bureau (dans le doute, à la maison).
  if (leaveHit) return { mode: "remote", office: false, reason: `« ${leaveHit} »`, leave: true };
  if (remoteHit) return { mode: "remote", office: false, reason: `« ${remoteHit} »` };
  if (travelHit) return { mode: "travel", office: false, reason: `« ${travelHit} »` };
  if (officeHit) return { mode: "office", office: true, reason: `« ${officeHit} »` };
  return null;
}
