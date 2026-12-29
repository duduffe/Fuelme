import { and, gte, lte } from "drizzle-orm";
import { needsBatch, waitsForBatch } from "@/domain/batchMove";
import { choosePick, eveningOverflow, mealBlocked, menuUsages, swapPick, type Blocked, type MenuDay, type MenuHistoryEntry, type WeekMenu } from "@/domain/menu";
import { leftToBuy, usesFreshMeat, type ShoppingItem } from "@/domain/shopping";
import { mealKey } from "@/domain/storage";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { affectedMeals, batchDayReached } from "@/domain/weekFixes";
import { weekMomentPassed } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { rescueDish } from "../db/recipes";
import { mealLogs } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { isOfficeDay } from "../plan";
import { backOn, frozenFrom, movedBatch, shoppingClosed } from "./batchState";
import { batchBudget, eatNowPlan, emptyMenuDay, feeds, fixExclusions, getWeek, liveWeek, meatStock, menuDays, menuHistory, slotOver, staleSlots, startManualWeek, weekMarks, writeWeek, type StoredWeek } from "./menu";
import { weekStockFrom } from "./purchases";
import { listRecipes } from "./recipes";

/**
 * Le menu se répare tout seul (Athlète, 24 décembre 2026 : ne plus rien avoir à décider). Avant les courses du samedi,
 * un plat qui ne convient plus au jour est remplacé par le premier du classement. Après, ce qui est acheté se mange :
 * seul un repas impossible (`mealBlocked`) change, et sans rien racheter.
 */

/** Pourquoi un repas ne peut pas avoir lieu ; « manque » : un article pas trouvé, un plat pas cuisiné ; « batch » : déplacé, ou aucun cette semaine. */
export type Broken = Blocked | "manque";
/** Un repas réparé : ce qui était prévu, ce qui le remplace, et pourquoi (« menu » : il ne convenait plus, ou il a cédé sa place). */
export interface Repair {
  date: IsoDate;
  slot: MealSlot;
  before: number;
  after: number;
  why: Broken | "menu";
  /** Plat avancé après les courses : sa viande est au congélateur. */
  frozenMeat?: true;
}

const freeSlot = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu =>
  menu[date] ? { ...menu, [date]: { ...menu[date], [slot]: { recipeId: null, relaxed: [], manual: true } } } : menu;
const putMeal = (menu: WeekMenu, date: IsoDate, slot: MealSlot, recipeId: number): WeekMenu => ({
  ...menu, [date]: { ...(menu[date] ?? emptyMenuDay()), [slot]: { recipeId, relaxed: [], manual: true } },
});
const isMain = (slot: MealSlot): slot is "dejeuner" | "diner" => slot === "dejeuner" || slot === "diner";

/** Repas de la semaine déjà notés : ils ont eu lieu, plus rien n'y change. */
function loggedMeals(db: Db, weekStart: IsoDate): Set<string> {
  return new Set(db.select({ date: mealLogs.date, slot: mealLogs.slot }).from(mealLogs)
    .where(and(gte(mealLogs.date, weekStart), lte(mealLogs.date, addDays(weekStart, 6)))).all().map((l) => `${l.date}#${l.slot}`));
}

/** Les repas qui ont changé d'un menu à l'autre. */
const changes = (before: WeekMenu, after: WeekMenu, why: (key: string) => Repair["why"]): Repair[] =>
  Object.keys(after).sort().flatMap((date) => MEAL_SLOTS.flatMap((slot) => {
    const [a, b] = [before[date]?.[slot]?.recipeId ?? null, after[date]?.[slot]?.recipeId ?? null];
    return a === null || b === null || a === b ? [] : [{ date, slot, before: a, after: b, why: why(`${date}#${slot}`) }];
  }));

/** Repas auxquels il manque quelque chose (« Pas trouvé », « Pas cuisiné »). */
const lackingMeals = (db: Db, week: StoredWeek, menu: WeekMenu, now: LocalNow) =>
  affectedMeals(menu, listRecipes(db), weekMarks(week.shopping), now.date);

/** Le premier plat du classement qui n'a pas le même problème ; `null` s'il n'y en a pas. */
function nextPicker(db: Db, week: StoredWeek, now: LocalNow, days: readonly MenuDay[], history: readonly MenuHistoryEntry[]) {
  const recipes = listRecipes(db);
  const { weekStart } = week;
  return (menu: WeekMenu, date: IsoDate, slot: MealSlot, not: readonly number[] = []): WeekMenu | null => {
    const before = menu[date]![slot].recipeId ?? -1;
    const next = swapPick({
      menu, weekStart, days, recipes, history, date, slot, batch: batchBudget(db, weekStart), stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart),
      exclude: new Set([...fixExclusions(week, recipes, batchDayReached(weekStart, now.date)), before, ...not]),
    });
    return (next[date]?.[slot]?.recipeId ?? before) === before ? null : next;
  };
}

/**
 * « Change ces repas » : chaque repas auquel il manque quelque chose reçoit un plat qui n'en a pas besoin. `toBuy` : les
 * articles qui s'ajoutent à la liste de courses. `why` « sans » : les repas qui contiennent un aliment évité, même choisis
 * à la main ; `stuck` : ceux qu'aucun autre plat ne peut remplacer, laissés libres.
 */
export function replaceLacking(db: Db, weekStart: IsoDate, now: LocalNow, why: "manque" | "sans" = "manque"): { repairs: Repair[]; toBuy: ShoppingItem[]; stuck: number } {
  const week = getWeek(db, weekStart);
  if (!week) return { repairs: [], toBuy: [], stuck: 0 };
  const left = () => { const { shopping } = liveWeek(db, weekStart, now)!; return leftToBuy(shopping.groups, shopping).flatMap((g) => g.items); };
  const known = new Set(left().map((i) => i.key));
  const days = menuDays(db, weekStart, now);
  const pickNext = nextPicker(db, week, now, days, menuHistory(db, weekStart));
  const logged = loggedMeals(db, weekStart);
  const open = ({ date, slot }: { date: IsoDate; slot: MealSlot }) => !slotOver(date, slot, now) && !logged.has(`${date}#${slot}`);
  const meals = why === "manque" ? lackingMeals(db, week, week.menu, now) : avoidedMeals(week.menu, days);
  let menu = week.menu;
  let stuck = 0;
  for (const { date, slot } of meals.filter(open)) {
    const next = pickNext(menu, date, slot);
    // Aucun plat sans cet aliment : le repas reste libre, jamais servi avec.
    if (!next && why === "sans") { stuck += 1; menu = { ...menu, [date]: { ...menu[date]!, [slot]: { recipeId: null, relaxed: [] } } }; }
    menu = next ?? menu;
  }
  const repairs = changes(week.menu, menu, () => why);
  if (menu === week.menu) return { repairs, toBuy: [], stuck };
  writeWeek(db, weekStart, menu, now, week.shopping);
  return { repairs, toBuy: left().filter((i) => !known.has(i.key)), stuck };
}

/** Repas dont le plat contient ce que la semaine ou les invités évitent ; et, hors menu composé à la main, ceux qu'un « sans » retiré depuis avait laissés libres. */
const avoidedMeals = (menu: WeekMenu, days: readonly MenuDay[]) => {
  const auto = Object.values(menu).some((d) => MEAL_SLOTS.some((s) => d[s].recipeId !== null && !d[s].manual));
  return days.filter((d) => !d.vacation && menu[d.date]).flatMap((d) => MEAL_SLOTS.filter((slot) => {
    const { recipeId, manual } = menu[d.date]![slot];
    return recipeId === null ? auto && !manual && !(d.travel && slot !== "diner" && !(slot === "dejeuner" && d.familyLunch)) : d.avoid?.[slot]?.has(recipeId);
  }).map((slot) => ({ date: d.date, slot })));
};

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
  const closed = shoppingClosed(db, weekStart);
  const back = backOn(db, weekStart);
  const bought = closed || (back ? now.date > back : weekMomentPassed(weekStart, "shopping", now));
  // Batch déplacé : d'ici là, ni ses plats, ni ses bases, ni ses féculents.
  const move = movedBatch(db, weekStart);

  /** Repas à changer, dans l'ordre de la semaine. */
  const wrong = (menu: WeekMenu): { date: IsoDate; slot: MealSlot; why: Repair["why"] }[] => {
    const stale = bought ? null : staleSlots(menu, days, recipes, history);
    // En magasin, « Change ces repas » trouve mieux ; les courses finies, il n'y a plus que le secours.
    const lacking = new Set(closed ? lackingMeals(db, week, menu, now).map((m) => `${m.date}#${m.slot}`) : []);
    const usages = [...history, ...menuUsages(menu)];
    return days.flatMap((day) => (day.vacation ? [] : MEAL_SLOTS.flatMap((slot) => {
      const r = byId.get(menu[day.date]?.[slot]?.recipeId ?? -1);
      // Déplacement : ce repas se prend dehors, son plat ne compte pas.
      if (!r || !open(day.date, slot) || (day.travel && slot !== "diner" && !(slot === "dejeuner" && day.familyLunch))) return [];
      const key = `${day.date}#${slot}`;
      const why = mealBlocked(r, day, slot, usages) ?? (waitsForBatch(move, r, day.date) ? "batch" : lacking.has(key) ? "manque" : stale?.has(key) ? "menu" : null);
      return why ? [{ date: day.date, slot, why }] : [];
    })));
  };

  const pickNext = nextPicker(db, week, now, days, history);
  const cookedAhead = recipes.filter(needsBatch).map((r) => r.id);

  /**
   * Le plat d'un jour à venir, qui prend celui-ci en échange : rien à racheter, et la journée en cours ne bouge pas.
   * Seulement entre repas du même nombre de convives : sa boîte du midi ne nourrit pas toute la famille le soir. Le mieux
   * assorti d'abord, puis le plus proche.
   */
  const exchange = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu | null => {
    const mine = menu[date]![slot].recipeId!;
    const badBefore = wrong(menu).length;
    const lateBefore = eveningOverflow(menu, days, recipes);
    const options = days.flatMap((d) => MEAL_SLOTS.map((s) => ({ date: d.date, slot: s, id: menu[d.date]?.[s]?.recipeId ?? null })))
      .filter((o) => isMain(o.slot) === isMain(slot) && o.date !== date && o.date > now.date && o.id !== null && o.id !== mine && open(o.date, o.slot))
      .filter((o) => byId.get(o.id!)?.slots.includes(slot) && byId.get(mine)?.slots.includes(o.slot))
      .filter((o) => feeds(dayOf.get(o.date)!, o.slot, dayOf.get(date)!, slot) && feeds(dayOf.get(date)!, slot, dayOf.get(o.date)!, o.slot))
      .map((o) => ({ ...o, menu: putMeal(putMeal(menu, date, slot, o.id!), o.date, o.slot, mine) }))
      .filter((o) => wrong(o.menu).length < badBefore && eveningOverflow(o.menu, days, recipes) <= lateBefore && !twiceADay(o.menu, date) && !twiceADay(o.menu, o.date))
      .map((o) => ({ ...o, stale: staleSlots(o.menu, days, recipes, history).size }));
    return options.sort((a, b) => a.stale - b.stale || a.date.localeCompare(b.date))[0]?.menu ?? null;
  };

  /** Le secours ne sort qu'au dernier moment, l'agenda peut encore changer ; un batch déplacé, lui, ne revient pas. */
  const rescue = (menu: WeekMenu, date: IsoDate, slot: MealSlot, why: Repair["why"]): WeekMenu | null => {
    if (!isMain(slot)) return pickNext(menu, date, slot, why === "batch" ? cookedAhead : []);
    if (why !== "batch" && date > (why === "allergie" ? now.date : addDays(now.date, 1))) return null;
    const dish = rescueDish(db, slot === "dejeuner" && dayOf.get(date)!.isOffice, dayOf.get(date)!.avoid?.[slot]);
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
    // Le soir du batch, le dîner se fait en 5 min : la cuisine est prise.
    const quick = w.why === "batch" && w.date === move?.date && w.slot === "diner";
    const other = quick ? null : bought ? exchange(menu, w.date, w.slot) : pickNext(menu, w.date, w.slot, w.why === "batch" ? cookedAhead : []);
    const next = other ?? (bought || w.why === "batch" ? rescue(menu, w.date, w.slot, w.why) : null);
    if (!next) continue;
    why.set(`${w.date}#${w.slot}`, w.why);
    menu = next;
  }
  const changed = changes(week.menu, menu, (key) => why.get(key) ?? "menu");
  if (changed.length === 0) return [];
  writeWeek(db, weekStart, menu, now, week.shopping);
  // Congelée en rentrant des courses pour la fin de la semaine, sa viande se sort plus tôt aussi.
  const late = (date: IsoDate) => date >= frozenFrom(db, weekStart);
  const out = changed.map((r): Repair => (bought && !late(r.date) && usesFreshMeat(byId.get(r.after)!) && changed.some((o) => o.before === r.after && late(o.date)) ? { ...r, frozenMeat: true } : r));
  const early = out.filter((r) => r.frozenMeat).map((r) => mealKey(r.date, r.slot));
  if (early.length > 0) setSetting(db, "frozen_meat_meals", [...getSetting(db, "frozen_meat_meals").filter((k) => k >= now.date), ...early]);
  return out;
}

/** Le même plat au déjeuner et au dîner. */
const twiceADay = (menu: WeekMenu, date: IsoDate) => menu[date]!.dejeuner.recipeId !== null && menu[date]!.dejeuner.recipeId === menu[date]!.diner.recipeId;

/** Repas en ordre de marche d'ici là : `why` de chaque repas qui changera tout seul (page Menu). */
export function pendingRepairs(db: Db, weekStart: IsoDate, now: LocalNow): Map<string, Broken> {
  const week = getWeek(db, weekStart);
  if (!week) return new Map();
  const { menu } = week;
  const lacking = new Set(shoppingClosed(db, weekStart) ? lackingMeals(db, week, menu, now).map((m) => `${m.date}#${m.slot}`) : []);
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const usages = [...menuHistory(db, weekStart), ...menuUsages(menu)];
  const move = movedBatch(db, weekStart);
  return new Map(menuDays(db, weekStart, now).filter((d) => !d.vacation && !d.travel && d.date >= now.date).flatMap((day) => MEAL_SLOTS.flatMap((slot): [string, Broken][] => {
    const key = `${day.date}#${slot}`;
    const r = byId.get(menu[day.date]?.[slot]?.recipeId ?? -1);
    const why = r ? (mealBlocked(r, day, slot, usages) ?? (waitsForBatch(move, r, day.date) ? "batch" : lacking.has(key) ? "manque" : null)) : null;
    return why ? [[key, why]] : [];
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
  const days = menuDays(db, weekStart, now);
  const tonight = days.find((d) => d.date === now.date)!;
  for (const day of days.filter((d) => d.date > now.date && feeds(tonight, "diner", d, "diner")).reverse()) {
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
    const [today, day] = [now.date, date].map((x) => menuDays(db, plan.weekStart, now).find((d) => d.date === x)!) as [MenuDay, MenuDay];
    const dish = listRecipes(db).find((r) => r.id === plan.replaced);
    const fits = dish?.slots.includes(slot) && feeds(today, plan.slot, day, slot) && mealBlocked(dish, day, slot, menuUsages(menu)) === null;
    later = fits ? dish!.id : (rescueDish(db, slot === "dejeuner" && isOfficeDay(db, date), day.avoid?.[slot])?.id ?? null);
    if (later !== null) menu = putMeal(menu, date, slot, later);
  }
  writeWeek(db, plan.weekStart, menu, now, week.shopping);
  return { ...plan, menu, later };
}

