import { EVENING_OFFICE_SESSION } from "./constants";
import type { CalendarEvent } from "./partner";
import type { SessionEval } from "./sessions";
import { normalizeText } from "./text";
import { fromMinutes, isoWeekday, toMinutes, type HHMM, type IsoDate } from "./time";
import { isTravelTitle, WORK_MODE_RULES } from "./workMode";

/**
 * Temps de cuisine du soir : minutes où au moins un adulte est à la maison et libre entre le début
 * de la fenêtre (17h00) et le dîner. Sert à choisir le type de dîner (prêt à réchauffer, assemblage,
 * cuisson du jour) et l'assemblage de la boîte du lendemain.
 *
 * Agenda « avec Florence » (agenda Athlète) : TOUS les événements minutés comptent.
 * - Lieu hors de la commune (ex. « Villefranche ») : un adulte part `travelMin` avant le début et
 *   rentre `travelMin` après la fin, sans repasser par la maison entre les deux.
 * - Lieu dans la commune, ou sans lieu : aucun trajet (enfants autonomes), le temps n'est pas réduit.
 */
export interface EveningRules {
  /** Commune du domicile : un événement qui s'y tient (ou sans lieu) ne demande aucun trajet. */
  homeTown: string;
  /** Trajet aller ou retour pour un événement hors de la commune (min). */
  travelMin: number;
  /** Minimum garanti chaque soir (assemblage), même un soir chargé : après le dîner s'il le faut. */
  baseMin: number;
  /** Au-delà, le temps libre n'est plus compté comme du temps de cuisine. */
  maxMin: number;
  /** À partir de ce temps, une cuisson du jour est possible. */
  cookMin: number;
  /** Début de la fenêtre de cuisine du soir. */
  windowStart: HHMM;
  /** Retour du bureau, en vélotaf comme en voiture. */
  officeHomeAt: HHMM;
  /**
   * Soirs sans cuisine (jours ISO, 1 = lundi) : activités des enfants, personne en cuisine avant le
   * dîner → dîner prêt à réchauffer ; le minimum garanti reste pour la boîte, après le dîner.
   */
  noCookWeekdays: readonly number[];
}

export const EVENING_RULES: EveningRules = {
  homeTown: "Fareins",
  travelMin: 20,
  baseMin: 15,
  maxMin: 60,
  cookMin: 30,
  windowStart: "17:00",
  officeHomeAt: "19:10",
  // Décision de l'Athlète (décembre 2026) : « jeudi et vendredi, c'est sûr que ce n'est pas possible à cause des activités ».
  noCookWeekdays: [4, 5],
};

/** Après une séance : douche avant de passer en cuisine (min). */
export const AFTER_SESSION_MIN = 15;

export interface BusySpan {
  from: number;
  to: number;
  label: string;
}

export interface EveningTrip {
  summary: string;
  location: string;
  /** Départ (début − trajet) et retour (fin + trajet). */
  from: HHMM;
  to: HHMM;
}

export type EveningCook = "athlete" | "conjoint" | "les_deux" | "personne";

export interface EveningKitchen {
  /** Minutes de cuisine prévues ce soir : au moins `baseMin`, au plus `maxMin`. */
  minutes: number;
  /** Minutes réellement libres avant le dîner (au moins un adulte à la maison, trajets assurés). */
  freeMin: number;
  /** « cuisine » : une cuisson du jour est possible ; « assemblage » : finir un plat prêt / assembler. */
  level: "assemblage" | "cuisine";
  /** Qui peut être en cuisine avant le dîner. */
  who: EveningCook;
  /** Dont minutes où l'Athlète elle-même est libre (le reste repose sur le conjoint). */
  athleteFreeMin: number;
  /** Soir sans cuisine (réglage) : dîner prêt à réchauffer, rien avant le dîner. */
  reheatOnly: boolean;
  window: { from: HHMM; to: HHMM };
  trips: EveningTrip[];
  reasons: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const clean = (s: string) => normalizeText(s).replace(/[-_–—/]/g, " ").replace(/\s+/g, " ").trim();

/** Lieu dans la commune du domicile, ou non renseigné (considéré comme à la maison). */
export function isHomeTown(location: string | null | undefined, homeTown: string): boolean {
  const where = clean(location ?? "");
  if (!where) return true;
  const town = clean(homeTown);
  return !!town && new RegExp(`(?<![a-z0-9])${escape(town)}(?![a-z0-9])`).test(where);
}

/** Bornes d'un événement minuté sur la journée `date` (minutes), `null` s'il ne la touche pas. */
function spanOn(e: CalendarEvent, date: IsoDate): { from: number; to: number } | null {
  if (e.start.time === null || e.end.time === null) return null;
  if (e.start.date > date || e.end.date < date) return null;
  const from = e.start.date === date ? toMinutes(e.start.time) : 0;
  const to = e.end.date === date ? toMinutes(e.end.time) : 24 * 60;
  return to > from ? { from, to } : null;
}

/**
 * Trajets du soir : événements minutés de l'agenda hors de la commune, trajets compris.
 * Ignorés : journées entières, titres annulés / reportés, et les événements Bureau / Télétravail /
 * Déplacement (titre entier = mot-clé ; Déplacement : titre qui commence par le mot-clé), déjà
 * traités par le mode du jour.
 */
export function eveningTrips(
  date: IsoDate,
  events: readonly CalendarEvent[],
  rules: Pick<EveningRules, "homeTown" | "travelMin">,
  workKeywords: readonly string[] = [],
  travelKeywords: readonly string[] = WORK_MODE_RULES.travelKeywords,
): (EveningTrip & { fromMin: number; toMin: number })[] {
  const work = new Set(workKeywords.map(clean));
  const out: (EveningTrip & { fromMin: number; toMin: number })[] = [];
  for (const e of events) {
    const title = clean(e.summary);
    if (WORK_MODE_RULES.cancelledRe.test(title) || work.has(title) || isTravelTitle(e.summary, travelKeywords)) continue;
    if (isHomeTown(e.location, rules.homeTown)) continue;
    const span = spanOn(e, date);
    if (!span) continue;
    const fromMin = Math.max(0, span.from - rules.travelMin);
    const toMin = Math.min(24 * 60 - 1, span.to + rules.travelMin);
    out.push({ summary: e.summary, location: e.location ?? "", from: fromMin === 0 ? "00:00" : fromMinutes(fromMin), to: fromMinutes(toMin), fromMin, toMin });
  }
  return out.sort((a, b) => a.fromMin - b.fromMin);
}

/**
 * Indisponibilités de l'Athlète le soir (minutes de la journée) :
 * - Déplacement : toute la soirée ;
 * - Bureau : jusqu'au retour à `officeHomeAt` (vélotaf ou voiture) ;
 * - séance (cardio, musculation) : du début à la fin + douche ; natation : trajet aller et retour
 *   en plus ; un jour de Bureau, la séance du soir est suivie du vélotaf retour (fin + 45 min).
 */
export function athleteEveningBusy(
  input: {
    isOffice: boolean;
    isTravel: boolean;
    sessions: readonly (Pick<SessionEval, "start" | "end" | "category"> & { workout: { title: string; discipline: string } })[];
  },
  rules: Pick<EveningRules, "officeHomeAt" | "travelMin" | "windowStart">,
): BusySpan[] {
  if (input.isTravel) return [{ from: 0, to: 24 * 60, label: "Déplacement" }];
  const spans: BusySpan[] = [];
  const window = toMinutes(rules.windowStart);
  // Bureau : retour à l'heure réglée, en vélotaf comme en voiture (départ 17h30–18h, prudence : le plus tard).
  if (input.isOffice) spans.push({ from: 0, to: toMinutes(rules.officeHomeAt), label: `Retour du bureau vers ${rules.officeHomeAt}` });
  for (const s of input.sessions) {
    if (s.category !== "cardio" && s.category !== "strength") continue;
    const swim = s.workout.discipline === "swim";
    const after = input.isOffice ? EVENING_OFFICE_SESSION.dinnerAfterEndMin : AFTER_SESSION_MIN + (swim ? rules.travelMin : 0);
    const from = toMinutes(s.start) - (swim ? rules.travelMin : 0);
    const to = toMinutes(s.end) + after;
    if (to <= window) continue;
    spans.push({ from, to, label: `Séance « ${s.workout.title} » ${s.start}–${s.end}` });
  }
  return spans;
}

/**
 * Temps de cuisine du soir. Minute par minute dans la fenêtre [windowStart, dîner[ :
 * adultes libres = Athlète (hors indisponibilités) + conjoint (s'il dîne à la maison)
 * − trajets en cours (chaque trajet occupe un adulte). Libre si au moins un adulte reste.
 */
export function eveningKitchen(input: {
  date: IsoDate;
  dinnerTime: HHMM;
  events: readonly CalendarEvent[];
  athleteBusy: readonly BusySpan[];
  partnerHome: boolean;
  workKeywords?: readonly string[];
  /** Mots-clés Déplacement : un événement dont le titre commence par l'un d'eux n'est pas un trajet du soir. */
  travelKeywords?: readonly string[];
  rules?: EveningRules;
}): EveningKitchen {
  const rules = input.rules ?? EVENING_RULES;
  const from = toMinutes(rules.windowStart);
  const to = Math.max(from, toMinutes(input.dinnerTime));
  const trips = eveningTrips(input.date, input.events, rules, input.workKeywords, input.travelKeywords).filter((t) => t.toMin > from && t.fromMin < to);
  let free = 0;
  let athleteFreeMin = 0;
  const reheatOnly = rules.noCookWeekdays.includes(isoWeekday(input.date));
  for (let t = reheatOnly ? to : from; t < to; t++) {
    const athlete = input.athleteBusy.some((b) => t >= b.from && t < b.to) ? 0 : 1;
    const partner = input.partnerHome ? 1 : 0;
    const needed = trips.filter((x) => t >= x.fromMin && t < x.toMin).length;
    const left = athlete + partner - needed;
    if (left > 0) {
      free += 1;
      // L'Athlète est en cuisine si elle est libre et qu'il reste quelqu'un pour les trajets.
      if (athlete === 1 && partner + 1 - needed > 0) athleteFreeMin += 1;
    }
  }
  const minutes = Math.max(rules.baseMin, Math.min(free, rules.maxMin));
  const who: EveningCook = free === 0 ? "personne" : !input.partnerHome ? "athlete" : athleteFreeMin === 0 ? "conjoint" : "les_deux";
  const reasons: string[] = [];
  for (const b of input.athleteBusy) if (b.to > from && b.from < to) reasons.push(b.label);
  if (!input.partnerHome) reasons.push("Conjoint absent ce soir");
  for (const t of trips) reasons.push(`« ${t.summary} » à ${t.location} : départ ${t.from}, retour ${t.to}`);
  if (reheatOnly) reasons.push("Soir d'activités : dîner prêt à réchauffer");
  if (free < rules.baseMin) reasons.push(`Soir chargé : ${rules.baseMin} min d'assemblage, après le dîner s'il le faut`);
  return {
    minutes,
    freeMin: free,
    athleteFreeMin,
    reheatOnly,
    level: minutes >= rules.cookMin ? "cuisine" : "assemblage",
    who,
    window: { from: fromMinutes(from), to: fromMinutes(to) },
    trips: trips.map(({ fromMin: _f, toMin: _t, ...t }) => t),
    reasons,
  };
}
