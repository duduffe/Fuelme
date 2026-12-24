import { and, gte, lte } from "drizzle-orm";
import { choosePick, eveningOverflow, mealBlocked, menuUsages, swapPick, type Blocked, type WeekMenu } from "@/domain/menu";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { weekMomentPassed } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { listSosRecipes } from "../db/recipes";
import { mealLogs } from "../db/schema";
import { isOfficeDay } from "../plan";
import { batchBudget, eatNowPlan, emptyMenuDay, fixExclusions, getWeek, meatStock, menuDays, menuHistory, slotOver, staleSlots, startManualWeek, writeWeek } from "./menu";
import { weekStockFrom } from "./purchases";
import { listRecipes } from "./recipes";

/**
 * Le menu se répare tout seul (Athlète, 24 décembre 2026 : ne plus rien avoir à décider). Avant les courses du samedi,
 * un plat qui ne convient plus au jour est remplacé par le premier du classement. Après, ce qui est acheté se mange :
 * seul un repas impossible (`mealBlocked`) change, et sans rien racheter.
 */

/** Un repas réparé : ce qui était prévu, ce qui le remplace, et pourquoi (« menu » : il ne convenait plus, ou il a cédé sa place). */
export interface Repair {
  date: IsoDate;
  slot: MealSlot;
  before: number;
  after: number;
  why: Blocked | "menu";
}

const freeSlot = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu =>
  menu[date] ? { ...menu, [date]: { ...menu[date], [slot]: { recipeId: null, relaxed: [], manual: true } } } : menu;
const putMeal = (menu: WeekMenu, date: IsoDate, slot: MealSlot, recipeId: number): WeekMenu => ({
  ...menu, [date]: { ...(menu[date] ?? emptyMenuDay()), [slot]: { recipeId, relaxed: [], manual: true } },
});
const isMain = (slot: MealSlot): slot is "dejeuner" | "diner" => slot === "dejeuner" || slot === "diner";

/** Le secours : placard et congélateur à la maison, à acheter près du bureau. */
export const rescueDish = (db: Db, office: boolean) => listSosRecipes(db).find((r) => r.sos_kind === (office ? "secours_bureau" : "placard_5min"));

/** Repas de la semaine déjà notés : ils ont eu lieu, plus rien n'y change. */
function loggedMeals(db: Db, weekStart: IsoDate): Set<string> {
  return new Set(db.select({ date: mealLogs.date, slot: mealLogs.slot }).from(mealLogs)
    .where(and(gte(mealLogs.date, weekStart), lte(mealLogs.date, addDays(weekStart, 6)))).all().map((l) => `${l.date}#${l.slot}`));
}

/** Répare la semaine `weekStart` à partir de `from` ; rend ce qui a changé. */
export function repairWeek(db: Db, weekStart: IsoDate, now: LocalNow, from: IsoDate = addDays(now.date, 1)): Repair[] {
  const week = getWeek(db, weekStart);
  if (!week) return [];
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const history = menuHistory(db, weekStart);
  const days = menuDays(db, weekStart, now);
  const dayOf = new Map(days.map((d) => [d.date, d]));
  const logged = loggedMeals(db, weekStart);
  const open = (date: IsoDate, slot: MealSlot) => date >= from && !slotOver(date, slot, now) && !logged.has(`${date}#${slot}`);
  const bought = weekMomentPassed(weekStart, "shopping", now);

  /** Repas à changer, dans l'ordre de la semaine. */
  const wrong = (menu: WeekMenu): { date: IsoDate; slot: MealSlot; why: Repair["why"] }[] => {
    const stale = bought ? null : staleSlots(menu, days, recipes, history);
    const usages = [...history, ...menuUsages(menu)];
    return days.flatMap((day) => (day.vacation ? [] : MEAL_SLOTS.flatMap((slot) => {
      const r = byId.get(menu[day.date]?.[slot]?.recipeId ?? -1);
      // Déplacement : ce repas se prend dehors, son plat ne compte pas.
      if (!r || !open(day.date, slot) || (day.travel && slot !== "diner" && !(slot === "dejeuner" && day.familyLunch))) return [];
      const why = mealBlocked(r, day, slot, usages) ?? (stale?.has(`${day.date}#${slot}`) ? "menu" : null);
      return why ? [{ date: day.date, slot, why }] : [];
    })));
  };

  const pickNext = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu | null => {
    const before = menu[date]![slot].recipeId!;
    const next = swapPick({
      menu, weekStart, days, recipes, history, date, slot, batch: batchBudget(db, weekStart), stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart),
      exclude: new Set([...fixExclusions(week, recipes, now), before]),
    });
    return (next[date]?.[slot]?.recipeId ?? before) === before ? null : next;
  };

  /**
   * Le plat d'un jour à venir, qui prend celui-ci en échange : rien à racheter, et la journée en cours ne bouge pas. Le
   * mieux assorti d'abord, puis le plus proche.
   */
  const exchange = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu | null => {
    const mine = menu[date]![slot].recipeId!;
    const badBefore = wrong(menu).length;
    const lateBefore = eveningOverflow(menu, days, recipes);
    const options = days.flatMap((d) => MEAL_SLOTS.map((s) => ({ date: d.date, slot: s, id: menu[d.date]?.[s]?.recipeId ?? null })))
      .filter((o) => isMain(o.slot) === isMain(slot) && o.date !== date && o.date > now.date && o.id !== null && o.id !== mine && open(o.date, o.slot))
      .filter((o) => byId.get(o.id!)?.slots.includes(slot) && byId.get(mine)?.slots.includes(o.slot))
      .map((o) => ({ ...o, menu: putMeal(putMeal(menu, date, slot, o.id!), o.date, o.slot, mine) }))
      .filter((o) => wrong(o.menu).length < badBefore && eveningOverflow(o.menu, days, recipes) <= lateBefore && !twiceADay(o.menu, date) && !twiceADay(o.menu, o.date))
      .map((o) => ({ ...o, stale: staleSlots(o.menu, days, recipes, history).size }));
    return options.sort((a, b) => a.stale - b.stale || a.date.localeCompare(b.date))[0]?.menu ?? null;
  };

  /** Le secours ne sort qu'au dernier moment : d'ici là, l'agenda peut encore changer. */
  const rescue = (menu: WeekMenu, date: IsoDate, slot: MealSlot, why: Repair["why"]): WeekMenu | null => {
    if (!isMain(slot)) return pickNext(menu, date, slot);
    if (date > (why === "allergie" ? now.date : addDays(now.date, 1))) return null;
    const dish = rescueDish(db, slot === "dejeuner" && dayOf.get(date)!.isOffice);
    return dish ? putMeal(menu, date, slot, dish.id) : null;
  };

  let menu = week.menu;
  const tried = new Set<string>();
  const why = new Map<string, Repair["why"]>();
  // Une réparation peut en appeler une autre (la boîte du lendemain) : on relit la semaine après chacune.
  for (;;) {
    const w = wrong(menu).find((x) => !tried.has(`${x.date}#${x.slot}`));
    if (!w) break;
    tried.add(`${w.date}#${w.slot}`);
    const next = bought ? (exchange(menu, w.date, w.slot) ?? rescue(menu, w.date, w.slot, w.why)) : pickNext(menu, w.date, w.slot);
    if (!next) continue;
    why.set(`${w.date}#${w.slot}`, w.why);
    menu = next;
  }
  const out = days.flatMap((d) => MEAL_SLOTS.flatMap((slot) => {
    const before = week.menu[d.date]?.[slot]?.recipeId ?? null;
    const after = menu[d.date]?.[slot]?.recipeId ?? null;
    return before === null || after === null || before === after ? [] : [{ date: d.date, slot, before, after, why: why.get(`${d.date}#${slot}`) ?? "menu" }];
  }));
  if (out.length > 0) writeWeek(db, weekStart, menu, now, week.shopping);
  return out;
}

/** Le même plat au déjeuner et au dîner. */
const twiceADay = (menu: WeekMenu, date: IsoDate) => menu[date]!.dejeuner.recipeId !== null && menu[date]!.dejeuner.recipeId === menu[date]!.diner.recipeId;

/** Repas en ordre de marche d'ici là : `why` de chaque repas qui changera tout seul (page Menu). */
export function pendingRepairs(db: Db, weekStart: IsoDate, now: LocalNow): Map<string, Blocked> {
  const menu = getWeek(db, weekStart)?.menu;
  if (!menu) return new Map();
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const usages = [...menuHistory(db, weekStart), ...menuUsages(menu)];
  return new Map(menuDays(db, weekStart, now).filter((d) => !d.vacation && !d.travel && d.date >= now.date).flatMap((day) => MEAL_SLOTS.flatMap((slot): [string, Blocked][] => {
    const r = byId.get(menu[day.date]?.[slot]?.recipeId ?? -1);
    const why = r ? mealBlocked(r, day, slot, usages) : null;
    return why ? [[`${day.date}#${slot}`, why]] : [];
  })));
}

/** Plat posé d'office à un repas d'aujourd'hui, même s'il ne suit pas les règles du menu. */
export function putRescue(db: Db, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow): void {
  const weekStart = mondayOf(date);
  const week = startManualWeek(db, weekStart, now);
  writeWeek(db, weekStart, putMeal(week.menu, date, slot, recipeId), now, week.shopping);
}

/**
 * Resto en famille : le dîner d'aujourd'hui passe à un autre soir de la semaine. Il prend la place d'un plat pas encore
 * cuisiné (le plus tard possible) ; s'il n'y en a pas, il ne bouge pas dans le menu et se congèle.
 */
export function postponeDinner(db: Db, now: LocalNow): { dish: number | null; movedTo: IsoDate | null; replaced: number | null } {
  const weekStart = mondayOf(now.date);
  const week = getWeek(db, weekStart);
  const dish = week?.menu[now.date]?.diner?.recipeId ?? null;
  if (!week || dish === null) return { dish: null, movedTo: null, replaced: null };
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const history = menuHistory(db, weekStart);
  const base = freeSlot(week.menu, now.date, "diner");
  const later = menuDays(db, weekStart, now).filter((d) => d.date > now.date).reverse();
  for (const day of later) {
    const replaced = base[day.date]?.diner?.recipeId ?? null;
    if (replaced !== null && byId.get(replaced)?.batch_cooking !== false) continue;
    const moved = choosePick({ menu: base, day, recipes, history, slot: "diner", recipeId: dish });
    if (!moved) continue;
    writeWeek(db, weekStart, moved, now, week.shopping);
    repairWeek(db, weekStart, now);
    return { dish, movedTo: day.date, replaced };
  }
  writeWeek(db, weekStart, base, now, week.shopping);
  repairWeek(db, weekStart, now);
  return { dish, movedTo: null, replaced: null };
}

/** Finalement à la maison : le plat revient ce soir, et le soir où il était passé retrouve le sien. */
export function restoreDinner(db: Db, now: LocalNow, was: { dish: number | null; movedTo: IsoDate | null; replaced: number | null }): void {
  const weekStart = mondayOf(now.date);
  const week = getWeek(db, weekStart);
  if (!week || was.dish === null) return;
  let menu = putMeal(week.menu, now.date, "diner", was.dish);
  if (was.movedTo && menu[was.movedTo]?.diner?.recipeId === was.dish)
    menu = was.replaced === null ? freeSlot(menu, was.movedTo, "diner") : putMeal(menu, was.movedTo, "diner", was.replaced);
  writeWeek(db, weekStart, menu, now, week.shopping);
  repairWeek(db, weekStart, now);
}

/**
 * Plat déjà cuisiné avancé au prochain repas (`eatNowPlan`). Le repas d'où il vient n'est jamais laissé vide : le plat
 * remplacé y passe, même si sa couleur n'est pas celle du jour, sinon le secours.
 */
export function eatNow(db: Db, recipeId: number, now: LocalNow, logged: (date: IsoDate, slot: MealSlot) => boolean) {
  const plan = eatNowPlan(db, recipeId, now, logged);
  if (!plan) return null;
  const week = startManualWeek(db, plan.weekStart, now);
  let menu: WeekMenu = { ...week.menu, ...plan.menu };
  let later = plan.moved ? plan.replaced : null;
  if (plan.from && !plan.moved) {
    const { date, slot } = plan.from;
    const day = menuDays(db, plan.weekStart, now).find((d) => d.date === date)!;
    const dish = listRecipes(db).find((r) => r.id === plan.replaced);
    const fits = dish?.slots.includes(slot) && mealBlocked(dish, day, slot, menuUsages(menu)) === null;
    later = fits ? dish!.id : (rescueDish(db, slot === "dejeuner" && isOfficeDay(db, date))?.id ?? null);
    if (later !== null) menu = putMeal(menu, date, slot, later);
  }
  writeWeek(db, plan.weekStart, menu, now, week.shopping);
  return { ...plan, menu, later };
}

