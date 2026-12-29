import { emptySlots } from "@/domain/menu";
import { dishName } from "@/domain/plate";
import { inSession, STEP_RULES } from "@/domain/steps";
import { addDays, weekdayName, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { weekMomentPassed } from "@/domain/weekNav";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { loadDayPlan, officeDayInfo } from "./plan";
import { backOn } from "./services/batchState";
import { settleFridge } from "./services/fridgeSync";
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
  settleFridge(db, now);
  const week = weekStart(now.date);
  const next = addDays(week, 7);
  if (weekMomentPassed(next, "menu", now) && getSetting(db, "menu_ready_week") !== next && !isVacationWeek(db, next)) {
    if (Object.values(emptySlots(getWeek(db, next)?.menu ?? {}, menuDays(db, next, now))).some((n) => n > 0)) generateWeek(db, next, now);
    setSetting(db, "menu_ready_week", next);
  }
  // Première installation, ou vacances écourtées : la semaine en cours n'a pas de menu.
  if (!isVacation(db, now.date) && !getWeek(db, week)) generateWeek(db, week, now);
  // Vacances posées, prolongées ou retirées une fois le menu fait : la semaine du retour se refait, sans rien annoncer.
  for (const w of [week, next]) {
    const back = backOn(db, w);
    const ready = getSetting(db, "return_ready").find((d) => weekStart(d) === w) ?? null;
    const changed = back === ready ? null : (back ?? ready);
    if (changed && changed >= now.date && getWeek(db, w)) generateWeek(db, w, now);
  }
  // Pendant une séance, rien ne bouge pour aujourd'hui : son message ne pourrait pas partir.
  const today = !inSession(loadDayPlan(db, now.date, now), now.time);
  return [...repairWeek(db, week, now, today ? now.date : addDays(now.date, 1)), ...repairWeek(db, next, now)];
}

const MOMENT: Record<MealSlot, string> = { petit_dejeuner: "matin", dejeuner: "midi", collation: "après-midi", diner: "soir" };
const WHY: Record<Repair["why"], ((title: string) => string) | null> = {
  allergie: (t) => `« ${t} » contient des œufs, et ton conjoint mange avec toi.`,
  sans: (t) => `« ${t} » contient un aliment à éviter.`,
  bureau: (t) => `« ${t} » n'est pas prêt à emporter.`,
  trop_tard: (t) => `« ${t} » ne se garde pas jusque-là.`,
  manque: (t) => `Il n'y a pas de quoi faire « ${t} ».`,
  batch: (t) => `« ${t} » se cuisine au batch.`,
  menu: null,
};

const when = (r: Pick<Repair, "date" | "slot">, today: IsoDate): string =>
  r.date === today ? (r.slot === "petit_dejeuner" ? "ce matin" : r.slot === "collation" ? "cet après-midi" : `ce ${MOMENT[r.slot]}`) : `${r.date === addDays(today, 1) ? "demain" : weekdayName(r.date)} ${MOMENT[r.slot]}`;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ce qui se mange à la place, un repas par ligne ; et la viande à sortir tout de suite (sinon, la consigne de la veille au soir le dit). */
export function changeLines(db: Db, changed: readonly Repair[], now: LocalNow, named = true, more: (r: Repair, old: string) => string[] = () => []): string[] {
  const title = new Map(listRecipes(db).map((r) => [r.id, dishName(r.title)]));
  return changed.flatMap((r) => {
    const [old, dish] = [title.get(r.before)!, title.get(r.after)!];
    return [
      `${named ? `${capital(when(r, now.date))} : ` : ""}« ${dish} » à la place de « ${old} ».`,
      ...more(r, old),
      ...(r.frozenMeat && (r.date === now.date || (r.date === addDays(now.date, 1) && now.time >= STEP_RULES.prepAt)) ? [`Sors du congélateur la viande de « ${dish} ».`] : []),
    ];
  });
}

/** « Ce soir : X à la place de Y. », la raison, et où passe Y. */
function changeNote(db: Db, changed: readonly Repair[], all: readonly Repair[], now: LocalNow): SurpriseAnswer {
  const more = (r: Repair, old: string) => {
    const moved = all.find((o) => o.after === r.before && !(o.date === r.date && o.slot === r.slot));
    return [...(WHY[r.why] ? [WHY[r.why]!(old)] : []), ...(moved ? [`Il passe à ${when(moved, now.date)}.`] : [])];
  };
  return {
    title: `Changement ${changed.length > 1 ? "de menu" : `pour ${when(changed[0]!, now.date)}`}`,
    lines: changeLines(db, changed, now, changed.length > 1, more),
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
