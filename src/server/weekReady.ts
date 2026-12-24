import { emptySlots } from "@/domain/menu";
import { dishName } from "@/domain/plate";
import { inSession, STEP_RULES } from "@/domain/steps";
import { addDays, isoWeekday, weekStart, type LocalNow } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { weekMomentPassed } from "@/domain/weekNav";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { loadDayPlan, officeDayInfo } from "./plan";
import { generateWeek, getWeek, menuDays } from "./services/menu";
import { listRecipes } from "./services/recipes";
import { repairWeek, type Repair } from "./services/repair";
import { saveSurpriseNote, type SurpriseAnswer } from "./surpriseNote";
import { alertConjointIfDinnerChanged } from "./telegram/alerts";
import { esc } from "./telegram/format";
import { notify, type Notifier } from "./telegram/notifier";
import { isVacation, isVacationWeek } from "./vacations";

/**
 * Le menu sans y penser : celui de la semaine suivante se fait tout seul le vendredi à 18 h (les plats déjà choisis à la
 * main restent), et les deux semaines se réparent dès qu'un agenda ou une séance change. Rend les repas qui ont changé.
 */
export function keepWeekReady(db: Db, now: LocalNow): Repair[] {
  const week = weekStart(now.date);
  const next = addDays(week, 7);
  if (weekMomentPassed(next, "menu", now) && getSetting(db, "menu_ready_week") !== next && !isVacationWeek(db, next)) {
    if (Object.values(emptySlots(getWeek(db, next)?.menu ?? {}, menuDays(db, next, now))).some((n) => n > 0)) generateWeek(db, next, now);
    setSetting(db, "menu_ready_week", next);
  }
  // Pendant une séance, rien ne bouge pour aujourd'hui : son message ne pourrait pas partir.
  const today = !inSession(loadDayPlan(db, now.date, now), now.time);
  return [...repairWeek(db, week, now, today ? now.date : addDays(now.date, 1)), ...repairWeek(db, next, now)];
}

const WEEKDAY = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MOMENT: Record<MealSlot, string> = { petit_dejeuner: "matin", dejeuner: "midi", collation: "après-midi", diner: "soir" };
const WHY: Record<Repair["why"], ((title: string) => string) | null> = {
  allergie: (t) => `« ${t} » contient des œufs, et ton conjoint mange avec toi.`,
  bureau: (t) => `« ${t} » n'est pas prêt à emporter.`,
  trop_tard: (t) => `« ${t} » ne se garde pas jusque-là.`,
  manque: (t) => `Il n'y a pas de quoi faire « ${t} ».`,
  menu: null,
};

/** « Ce soir : X à la place de Y », et la raison. */
function changeNote(db: Db, changed: readonly Repair[], all: readonly Repair[], now: LocalNow): SurpriseAnswer {
  const title = new Map(listRecipes(db).map((r) => [r.id, dishName(r.title)]));
  const when = (r: Pick<Repair, "date" | "slot">) =>
    r.date === now.date ? (r.slot === "petit_dejeuner" ? "ce matin" : r.slot === "collation" ? "cet après-midi" : `ce ${MOMENT[r.slot]}`) : `${r.date === addDays(now.date, 1) ? "demain" : WEEKDAY[isoWeekday(r.date) - 1]!} ${MOMENT[r.slot]}`;
  const [first] = changed;
  return {
    title: `Changement ${changed.length > 1 ? "de menu" : `pour ${when(first!)}`}`,
    lines: changed.flatMap((r) => {
      const old = title.get(r.before)!;
      const moved = all.find((o) => o.after === r.before && !(o.date === r.date && o.slot === r.slot));
      const where = when(r);
      return [
        `${changed.length > 1 ? `${where.charAt(0).toUpperCase()}${where.slice(1)} : ` : ""}« ${title.get(r.after)!} » à la place de « ${old} ».`,
        ...(WHY[r.why] ? [WHY[r.why]!(old)] : []),
        ...(moved ? [`Il passe à ${when(moved)}.`] : []),
      ];
    }),
  };
}

/**
 * Tient les semaines prêtes, et n'annonce que ce qui change tout de suite : un repas d'aujourd'hui, ou de demain quand
 * ses affaires sont déjà prêtes. Le reste se lira le jour venu, dans sa consigne.
 */
export async function runWeek(db: Db, notifier: Notifier | null, now: LocalNow): Promise<Repair[]> {
  const repairs = keepWeekReady(db, now);
  if (isVacation(db, now.date)) return repairs;
  const today = repairs.filter((r) => r.date === now.date);
  // En déplacement, elle mange dehors : le repas changé est celui de la famille, et le conjoint l'apprend tout de suite.
  const away = officeDayInfo(db, now.date).travel;
  const mine = repairs.filter((r) => (r.date === now.date ? !away : r.date === addDays(now.date, 1) && now.time >= STEP_RULES.prepAt));
  if (mine.length > 0) {
    const note = changeNote(db, mine, repairs, now);
    saveSurpriseNote(db, now, note);
    await notify(notifier, "athlete", { text: [`<b>${esc(note.title)}</b>`, ...note.lines.map(esc)].join("\n") });
  }
  if (today.some((r) => r.slot === "diner")) await alertConjointIfDinnerChanged(db, notifier, now, true);
  const lunch = away ? today.find((r) => r.slot === "dejeuner") : undefined;
  if (lunch) {
    const title = (id: number) => esc(dishName(listRecipes(db).find((r) => r.id === id)?.title ?? ""));
    await notify(notifier, "conjoint", { text: `<b>Déjeuner modifié</b>\n« ${title(lunch.after)} » à la place de « ${title(lunch.before)} »${lunch.why === "allergie" ? ", qui contient des œufs" : ""}.` });
  }
  return repairs;
}
