import { and, eq, gte, lte } from "drizzle-orm";
import { scheduleBatch, type BatchPlan } from "@/domain/batch";
import { annotateMenu, hardCandidates, generateWeekMenu, menuUsages, swapPick, ANTI_REPEAT_DAYS, type MenuDay, type MenuHistoryEntry, type WeekMenu } from "@/domain/menu";
import { buildShoppingList, starchNeeds, weekPreparations, type ShoppingGroup, type Starch } from "@/domain/shopping";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "../db/client";
import { weeklyMenus } from "../db/schema";
import { loadDayPlan } from "../plan";
import { listRecipes, type RecipeWithId } from "./recipes";

export interface ShoppingState {
  groups: ShoppingGroup[];
  checked: string[];
}

export interface StoredWeek {
  weekStart: IsoDate;
  menu: WeekMenu;
  shopping: ShoppingState;
  batch: BatchPlan;
}

/** Semaine cible par défaut : la semaine en cours du lundi au jeudi, S+1 à partir du vendredi. */
export function defaultMenuWeek(today: IsoDate): IsoDate {
  const monday = mondayOf(today);
  const weekday = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000 + 1;
  return weekday >= 5 ? addDays(monday, 7) : monday;
}

export function weekDates(weekStart: IsoDate): IsoDate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

/** Couleurs par créneau (dîner = couleur anticipée J-1) et jours de Bureau, depuis les plans du jour. */
export function menuDays(db: Db, weekStart: IsoDate, now: LocalNow): MenuDay[] {
  return weekDates(weekStart).map((date) => {
    const p = loadDayPlan(db, date, now);
    return {
      date,
      isOffice: p.isOfficeDay,
      colors: { petit_dejeuner: p.lunchColor, dejeuner: p.lunchColor, collation: p.lunchColor, diner: p.dinnerColor },
    };
  });
}

function readWeek(db: Db, weekStart: IsoDate): StoredWeek | null {
  const row = db.select().from(weeklyMenus).where(eq(weeklyMenus.weekStartDate, weekStart)).get();
  if (!row) return null;
  return {
    weekStart,
    menu: row.meals as WeekMenu,
    shopping: (row.shoppingList as ShoppingState | null) ?? { groups: [], checked: [] },
    batch: row.batchPlan as BatchPlan,
  };
}

export const getWeek = readWeek;

/** Historique des 14 jours précédant la semaine (anti-répétition). */
export function menuHistory(db: Db, weekStart: IsoDate): MenuHistoryEntry[] {
  const from = addDays(weekStart, -ANTI_REPEAT_DAYS);
  const rows = db
    .select()
    .from(weeklyMenus)
    .where(and(gte(weeklyMenus.weekStartDate, addDays(from, -6)), lte(weeklyMenus.weekStartDate, addDays(weekStart, -1))))
    .all();
  return rows.flatMap((r) => menuUsages(r.meals as WeekMenu)).filter((u) => u.date >= from && u.date < weekStart);
}

/** Pesées de féculents Lego de la semaine (déjeuner + dîner), avec le féculent de la recette choisie. */
function weekStarch(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow): Map<Starch, number> {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const meals: { starch: Starch | null; cookedG: number }[] = [];
  for (const date of Object.keys(menu)) {
    const plan = loadDayPlan(db, date, now);
    for (const slot of ["dejeuner", "diner"] as const) {
      const grams = plan.intakes.find((i) => i.kind === slot)?.starch?.value ?? 0;
      const id = menu[date]![slot].recipeId;
      const r = id !== null ? byId.get(id) : undefined;
      meals.push({ starch: r?.lego.starch_options[0] ?? "riz_basmati", cookedG: grams });
    }
  }
  return starchNeeds(meals);
}

function derive(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow, checked: string[]) {
  const preparations = weekPreparations(menu, recipes);
  const starchCookedG = weekStarch(db, menu, recipes, now);
  const groups = buildShoppingList({ preparations, starchCookedG });
  const keys = new Set(groups.flatMap((g) => g.items.map((i) => i.key)));
  return {
    shopping: { groups, checked: checked.filter((k) => keys.has(k)) },
    batch: scheduleBatch({ preparations, starchCookedG }),
  };
}

function writeWeek(db: Db, weekStart: IsoDate, menu: WeekMenu, now: LocalNow, checked: string[] = []): StoredWeek {
  const { shopping, batch } = derive(db, menu, listRecipes(db), now, checked);
  const values = { meals: menu, shoppingList: shopping, batchPlan: batch, updatedAt: new Date().toISOString() };
  db.insert(weeklyMenus)
    .values({ weekStartDate: weekStart, ...values })
    .onConflictDoUpdate({ target: weeklyMenus.weekStartDate, set: values })
    .run();
  return { weekStart, menu, shopping, batch };
}

/**
 * Génère (ou régénère) le menu de la semaine. Les jours déjà passés gardent les plats prévus
 * (historique anti-répétition fidèle) ; la liste de courses garde ses cases cochées encore valides.
 */
export function generateWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek {
  const recipes = listRecipes(db);
  const previous = readWeek(db, weekStart);
  const fixed: Record<IsoDate, Partial<Record<MealSlot, number | null>>> = {};
  for (const [date, slots] of Object.entries(previous?.menu ?? {}))
    if (date < now.date) fixed[date] = Object.fromEntries(MEAL_SLOTS.map((s) => [s, slots[s]?.recipeId ?? null]));
  const menu = generateWeekMenu({ weekStart, days: menuDays(db, weekStart, now), recipes, history: menuHistory(db, weekStart), fixed });
  return writeWeek(db, weekStart, menu, now, previous?.shopping.checked ?? []);
}

/**
 * Vue à jour d'une semaine : courses et batch recalculés à la volée depuis le menu et les plans du
 * jour actuels (couleurs, J-1, Bureau), badges recalculés ; seules les cases cochées sont mémorisées.
 */
export function liveWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  if (!week) return null;
  const recipes = listRecipes(db);
  const menu = annotateMenu(week.menu, recipes, menuHistory(db, weekStart));
  return { weekStart, menu, ...derive(db, menu, recipes, now, week.shopping.checked) };
}

/** Bouton « Changer » sur un créneau. */
export function swapMeal(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  if (!week || !week.menu[date]) return null;
  const menu = swapPick({
    menu: week.menu, weekStart, days: menuDays(db, weekStart, now), recipes: listRecipes(db), history: menuHistory(db, weekStart), date, slot,
  });
  return writeWeek(db, weekStart, menu, now, week.shopping.checked);
}

/** Recalcule courses + batch (ex. après une synchro qui change les couleurs, ou une recette modifiée). */
export function refreshWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  return week ? writeWeek(db, weekStart, week.menu, now, week.shopping.checked) : null;
}

export function toggleShoppingItem(db: Db, weekStart: IsoDate, key: string): boolean {
  const week = readWeek(db, weekStart);
  if (!week) return false;
  const set = new Set(week.shopping.checked);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  db.update(weeklyMenus)
    .set({ shoppingList: { ...week.shopping, checked: [...set] }, updatedAt: new Date().toISOString() })
    .where(eq(weeklyMenus.weekStartDate, weekStart))
    .run();
  return true;
}

/** Créneaux dont la recette ne respecte plus une contrainte dure (couleur / bureau changés depuis la génération). */
export function staleSlots(menu: WeekMenu, days: readonly MenuDay[], recipes: readonly RecipeWithId[]): Set<string> {
  const out = new Set<string>();
  for (const day of days)
    for (const slot of MEAL_SLOTS) {
      const id = menu[day.date]?.[slot]?.recipeId;
      if (id === null || id === undefined) continue;
      if (!hardCandidates(recipes, day, slot).some((r) => r.id === id)) out.add(`${day.date}#${slot}`);
    }
  return out;
}

/** Recettes planifiées pour un jour donné (tableau de bord, carte Conjoint, alertes décongélation). */
export function recipesForDate(db: Db, date: IsoDate): Partial<Record<MealSlot, RecipeWithId>> {
  const week = readWeek(db, mondayOf(date));
  const day = week?.menu[date];
  if (!day) return {};
  const ids = MEAL_SLOTS.map((s) => day[s]?.recipeId).filter((x): x is number => x !== null && x !== undefined);
  if (!ids.length) return {};
  const byId = new Map(listRecipes(db).filter((r) => ids.includes(r.id)).map((r) => [r.id, r]));
  const out: Partial<Record<MealSlot, RecipeWithId>> = {};
  for (const s of MEAL_SLOTS) {
    const r = day[s]?.recipeId != null ? byId.get(day[s]!.recipeId!) : undefined;
    if (r) out[s] = r;
  }
  return out;
}


