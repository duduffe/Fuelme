import { SHORT_LABEL } from "@/domain/checklist";
import type { Feeling } from "@/domain/feeling";
import { EXTRA_KEY, isExtraKey, OFF_PLAN_LABEL, OFF_PLAN_SIZES, type OffPlanSize } from "@/domain/offPlan";
import { zappable } from "@/domain/surprise";
import { toMinutes, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { isOfficeDay } from "./plan";
import { adviceAfter, logExtra, logMeal, offPlanLogs, setCommuteMode, setWorkMode } from "./services/day";
import { loadFeeling, saveFeeling } from "./services/feeling";
import { alertConjointIfDinnerChanged, unzapWithAlerts, zapWithAlerts } from "./telegram/alerts";
import { loadContext } from "./telegram/context";
import type { Notifier } from "./telegram/notifier";
import { alertAllergyIfNeeded } from "./telegram/runner";

/** Réponse à un imprévu : ce qui est noté, puis ce qui change. La consigne suivante s'affiche dessous. */
export interface SurpriseAnswer {
  title: string;
  lines: string[];
}
export type SurpriseResult = ({ ok: true } & SurpriseAnswer) | { ok: false; error: string };

const PLACES = {
  bureau: { mode: "office", title: "Tu vas au bureau aujourd'hui" },
  tt: { mode: "remote", title: "Tu travailles à la maison aujourd'hui" },
  deplacement: { mode: "travel", title: "Tu es en déplacement aujourd'hui" },
} as const;
const UP_TO_DATE = ["Ta journée est à jour."];
const STALE = { ok: false, error: "Ça a changé entre-temps : la liste est à jour" } as const;

const isMeal = (key: string): key is MealSlot => (MEAL_SLOTS as readonly string[]).includes(key);

/** Applique un choix de « Un imprévu ? » (voir `surpriseChoices`) et rend la phrase à lire. */
export async function answerSurprise(db: Db, notifier: Notifier | null, now: LocalNow, id: string): Promise<SurpriseResult> {
  const [what, a = "", b = ""] = id.split(":");
  if (what === "zap" || what === "unzap") {
    const { plan, tomorrowPlan } = loadContext(db, now.date, now);
    const list = what === "zap" ? zappable(plan, tomorrowPlan) : [...plan.sessions, ...tomorrowPlan.sessions].filter((e) => e.workout.status === "skipped");
    if (!list.some((e) => e.workout.id === a)) return STALE;
    return (what === "zap" ? zapWithAlerts : unzapWithAlerts)(db, notifier, Number(a), now);
  }
  if (what === "off" && (OFF_PLAN_SIZES as readonly string[]).includes(a) && (isMeal(b) || b === EXTRA_KEY)) {
    const size = a as OffPlanSize;
    const res = b === EXTRA_KEY ? logExtra(db, now.date, size, now) : logMeal(db, now.date, b, "hors_plan", now, size);
    if (!res.ok) return res;
    const log = offPlanLogs(db, now.date).filter((l) => (b === EXTRA_KEY ? isExtraKey(l.key) : l.key === b)).at(-1);
    const advice = log ? adviceAfter(db, log, now) : null;
    return { ok: true, title: `${isMeal(b) ? SHORT_LABEL[b] : "Extra"} : ${OFF_PLAN_LABEL[size].toLowerCase()}, c'est noté`, lines: advice ? [advice.next, ...advice.tips] : [] };
  }
  if (what === "feel" && (a === "faim" || a === "fatigue")) {
    saveFeeling(db, now.date, a satisfies Feeling);
    return { ok: true, title: a === "faim" ? "Tu as faim" : "Tu es à plat", lines: loadFeeling(db, now.date).advice };
  }
  if (what === "office" && a in PLACES) {
    const place = PLACES[a as keyof typeof PLACES];
    setWorkMode(db, now.date, place.mode);
    // Dîner modifié après la carte du Conjoint, ou repas devenu partagé : le Conjoint est prévenu.
    await alertConjointIfDinnerChanged(db, notifier, now);
    await alertAllergyIfNeeded(db, notifier, now);
    return { ok: true, title: place.title, lines: UP_TO_DATE };
  }
  if (what === "commute" && (a === "velotaf" || a === "voiture")) {
    if (!isOfficeDay(db, now.date)) return STALE;
    setCommuteMode(db, now.date, a);
    return { ok: true, title: a === "voiture" ? "Tu y vas en voiture" : "Tu y vas à vélo", lines: UP_TO_DATE };
  }
  return STALE;
}

/** La réponse reste sur l'accueil le temps de la lire et de l'appliquer. */
const NOTE_SHOWN_MIN = 60;

export const saveSurpriseNote = (db: Db, now: LocalNow, a: SurpriseAnswer) => setSetting(db, "surprise_note", { date: now.date, time: now.time, title: a.title, lines: a.lines });

export function loadSurpriseNote(db: Db, now: LocalNow): SurpriseAnswer | null {
  const n = getSetting(db, "surprise_note");
  return n && n.date === now.date && toMinutes(now.time) - toMinutes(n.time) < NOTE_SHOWN_MIN ? { title: n.title, lines: n.lines } : null;
}
