import { and, eq, gte, lte } from "drizzle-orm";
import { starchPortionG } from "@/domain/starchPortion";
import { batchWork, BOWL_ROUND_LABEL, scheduleBatch, withMidweek, type BatchPlan } from "@/domain/batch";
import { baseNeeds, type MidweekInput } from "@/domain/bases";
import { eveningTasks } from "@/domain/eveningTasks";
import { COOKED_STARCH_CARB_RATIO } from "@/domain/constants";
import { slotCarbTargets, annotateMenu, candidatesFor, choosePick, keptManualPicks, hardCandidates, generateWeekMenu, menuUsages, weekBatchLoad, eveningOverflow, officeBoxReady, swapPick, ROTATION_WEEKS, type MenuDay, type MenuHistoryEntry, type WeekMenu } from "@/domain/menu";
import { intakeExtras, NUTS, rideExtras, weekExtras } from "@/domain/courses";
import { ingredientTexts } from "@/domain/ingredientText";
import type { StarchMeal } from "@/domain/batchBoxes";
import { shoppingExport, buildShoppingList, familyLunchDay, occurrenceMeatWeight, starchNeeds, weekPreparations, type ShoppingGroup } from "@/domain/shopping";
import { addDays, isoWeekday, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { WeekProgress } from "@/domain/weekNav";
import { weekServings, type Serving } from "@/domain/servings";
import { mealKey, starchFrozenOn, storedFor, withBag, type StarchSource } from "@/domain/storage";
import { affectedMeals, replacementExclusions, type AffectedMeal, type WeekMarks } from "@/domain/weekFixes";
import type { Db } from "../db/client";
import { mealLogs, weeklyMenus } from "../db/schema";
import { eveningKitchenFor, eveningRules } from "../evening";
import { richeDay } from "../riche";
import { loadDayPlan, officeDayInfo } from "../plan";
import { loadPresence } from "../partner";
import { guestsLookup } from "../guests";
import { avoidedAt, weekWish } from "../wishes";
import { avoidedDishes } from "@/domain/without";
import { isVacation, loadVacations } from "../vacations";
import { vacationOn } from "@/domain/vacation";
import { withEnergy } from "@/domain/dayEnergy";
import { intakeLogKeys, type DayPlan } from "@/domain/dayPlan";
import { dayFats, withFats } from "@/domain/fatBudget";
import { getSetting, setSetting } from "../db/settings";
import { rescueDish } from "../db/recipes";
import { backOn, batchDay, batchDone, frozenFrom, movedBatch, oneStore } from "./batchState";
import { backThisWeekend, emptyFridge } from "./vacationReturn";
import { getRecipe, listRecipes, type RecipeWithId } from "./recipes";
import { weekStock, weekStockFrom } from "./purchases";
import { takeCooked, type CookedRow } from "@/domain/cooked";
import { mealUses, servedFresh, subtractFridge, type FridgeNeed, type FridgeUse } from "@/domain/fridge";
import { cartMeat, cookedRows, feedsFrom, foodsForMeal, fridgeForWeek, listFridge } from "./fridge";

export interface ShoppingState {
  groups: ShoppingGroup[];
  /** Dans le chariot. */
  checked: string[];
  /** Déjà à la maison (frigo / placard) : grisé, jamais exporté. */
  home?: string[];
  /** « Pas trouvé » : jamais exporté ; repas touchés signalés. Gardé même si l'article sort de la liste. */
  missing?: string[];
  /** Batch : plats ou bases « Pas cuisiné » (ids de recettes) ; repas touchés signalés. */
  notCooked?: number[];
  /** Fonds de placard vérifiés avant de partir : « Il en manque », donc à acheter. */
  restock?: string[];
  /** Articles retirés de la liste parce que « Mon frigo » les couvre. */
  fridge?: string[];
}

type ShoppingMarks = Pick<ShoppingState, "checked" | "home" | "missing" | "notCooked" | "restock">;
const NO_MARKS: ShoppingMarks = { checked: [], home: [] };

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

/** Lit chaque date une seule fois. */
function perDate<T>(read: (date: IsoDate) => T): (date: IsoDate) => T {
  const seen = new Map<IsoDate, T>();
  return (date) => {
    if (!seen.has(date)) seen.set(date, read(date));
    return seen.get(date)!;
  };
}
/** Le plan de chaque jour, sans ses plats : le menu, la liste et le batch d'une semaine relisent les mêmes. */
const dayPlans = (db: Db, now: LocalNow) => perDate((date) => loadDayPlan(db, date, now));

/**
 * Contexte de chaque jour pour le menu : couleurs (dîner = couleur anticipée J-1), Bureau,
 * créneaux « lipides allégés » et présence du conjoint (verrou allergie œufs).
 */
export function menuDays(db: Db, weekStart: IsoDate, now: LocalNow, dayOn = dayPlans(db, now)): MenuDay[] {
  const dates = weekDates(weekStart);
  const plans = dates.map((date) => dayOn(date));
  // Temps de cuisine du soir (agenda, séances, Bureau, conjoint) : dîner du jour + boîte bureau du lendemain.
  const kitchens = dates.map((date, i) => eveningKitchenFor(db, date, plans[i]!));
  // Déplacement : le conjoint est seul avec les enfants, le dîner se limite à une finition (minimum du soir).
  const baseMin = eveningRules(db).baseMin;
  const evenings = kitchens.map((k, i) => (plans[i]!.isTravelDay ? Math.min(k.minutes, baseMin) : k.minutes));
  // Dimanche : la boîte du lundi se prépare pendant le batch.
  const nextOffice = (i: number) => i + 1 < dates.length && plans[i + 1]!.isOfficeDay;
  const household = getSetting(db, "household");
  const guests = guestsLookup(db);
  const back = backOn(db, weekStart);
  // « Semaine sans… » et « sans » des invités : le catalogue n'est relu que s'il y a quelque chose à éviter.
  const avoided = avoidedAt(db);
  const none = dates.every((d) => MEAL_SLOTS.every((s) => { const a = avoided(d, s); return a.all.length + a.guests.length === 0; }));
  const catalog = none ? [] : listRecipes(db);
  const { cheap } = weekWish(db, weekStart);
  return dates.map((date, i) => {
    const p = plans[i]!;
    const presence = loadPresence(db, date);
    const avoid = none ? undefined : avoidedDishes(catalog, (s) => avoided(date, s));
    const lowFat = Object.fromEntries(MEAL_SLOTS.map((s) => [s, p.intakes.find((i) => i.kind === s)?.lowFat ?? false]));
    return {
      date,
      ...(isVacation(db, date) ? { vacation: true } : {}),
      ...(avoid ? { avoid } : {}),
      ...(cheap ? { cheap } : {}),
      ...(back ? { noBatch: true, justBack: date === back } : {}),
      isOffice: p.isOfficeDay,
      // Batch la veille du lundi : lundi = J+1 … dimanche = J+7 (fraîcheur des plats du batch).
      batchAgeDays: i + 1,
      // Week-end : on cuisine volontiers à la minute, les plats du batch couvrent la semaine de travail.
      cookFresh: isoWeekday(date) >= 6,
      eveningMin: evenings[i],
      // Dîner prêt à l'heure : temps réellement libre avant le dîner.
      eveningFreeMin: kitchens[i]!.freeMin,
      // Soir d'activités (Réglages) : dîner prêt à réchauffer.
      ...(kitchens[i]!.reheatOnly ? { reheatOnly: true } : {}),
      // Lundi : la veille est le jour du batch (boîte assemblée pendant le batch).
      ...(i > 0 ? { prevEveningMin: evenings[i - 1] } : {}),
      nextDayOffice: nextOffice(i),
      // Cadre Riché : séance dure dans les 24 h, compétition dans les 48 h (plan du jour).
      ...richeDay(p),
      carbs: slotCarbTargets(
        p.targets.plateCarbsG,
        Object.fromEntries((["dejeuner", "diner"] as const).map((s) => {
          const st = p.intakes.find((i) => i.kind === s)?.starch;
          return [s, st ? st.value - (st.bonusG ?? 0) : 0];
        })) as { dejeuner: number; diner: number },
        COOKED_STARCH_CARB_RATIO,
      ),
      travel: p.isTravelDay,
      familyLunch: p.isTravelDay && familyLunchDay(getSetting(db, "household"), date),
      colors: { petit_dejeuner: p.lunchColor, dejeuner: p.lunchColor, collation: p.lunchColor, diner: p.dinnerColor },
      lowFat,
      partnerPresent: Object.fromEntries(MEAL_SLOTS.map((s) => [s, presence[s].present])),
      // Viande des présents (Réglages → Foyer) : ce que chaque repas prend sur les achats « J'ai acheté ».
      meatPlates: Object.fromEntries(MEAL_SLOTS.map((s) => [s, occurrenceMeatWeight(household, date, s, presence[s].present, !p.isTravelDay) + guests(date, s).reduce((n, g) => n + g.meat, 0)])),
    };
  });
}

/** Objectif de travail du batch (Réglages) : le menu choisit ses plats pour tenir dedans. */
/** Essais supplémentaires quand le batch réel dépasse l'objectif. */
const BATCH_RETRIES = 4;
const BATCH_RETRY_STEP_MIN = 5;

/** Objectif du batch ; mini-batch du mercredi possible (réglage actif, mercredi hors Déplacement). */
export const batchBudget = (db: Db, weekStart: IsoDate) => ({
  maxWorkMin: getSetting(db, "batch_work_max_min"),
  midweek: getSetting(db, "midweek_batch") && !officeDayInfo(db, addDays(weekStart, 2)).travel,
});

/**
 * Conflits allergie : repas partagé avec le conjoint (présence passée à « avec » après la génération,
 * par l'agenda ou une bascule) alors que le plat prévu est « Sans conjoint (autres plats avec œufs) ».
 */
export function allergyConflicts(db: Db, date: IsoDate): { slot: MealSlot; recipe: RecipeWithId; reason: string }[] {
  const recipes = recipesForDate(db, date);
  const presence = loadPresence(db, date);
  return MEAL_SLOTS.flatMap((slot) => {
    const r = recipes[slot];
    return r && r.egg_status === "athlete_seule" && presence[slot].present ? [{ slot, recipe: r, reason: presence[slot].reason }] : [];
  });
}

/** Huile et noix du jour (plats planifiés), `null` sans menu. */
export const oilAdviceFor = (db: Db, date: IsoDate, plan: Parameters<typeof dayFats>[0]) => dayFats(plan, athleteRecipesForDate(db, date));

/** Les plats connus, chaque repas porte son huile et ses noix, et ses féculents tombent juste. */
const withDishes = (plan: DayPlan, dishes: Partial<Record<MealSlot, RecipeWithId>>): DayPlan => withEnergy(withFats(plan, dishes), dishes);

/** Plan du jour ajusté à ses plats : celui que lisent l'accueil, les messages, le sac et les courses. */
export const loadMealPlan = (db: Db, date: IsoDate, now: LocalNow) => withDishes(loadDayPlan(db, date, now), athleteRecipesForDate(db, date));

/** Repas des jours de vacances masqués : plus de courses, de batch, de rappel ni de carte ces jours-là. */
function hideVacations(db: Db, menu: WeekMenu): WeekMenu {
  const vacations = loadVacations(db);
  if (vacations.length === 0) return menu;
  return Object.fromEntries(Object.entries(menu).map(([date, day]) => [date, vacationOn(vacations, date) ? emptyMenuDay() : day]));
}
export const emptyMenuDay = () => Object.fromEntries(MEAL_SLOTS.map((s) => [s, { recipeId: null, relaxed: [] }])) as unknown as WeekMenu[IsoDate];

function readWeek(db: Db, weekStart: IsoDate): StoredWeek | null {
  const row = db.select().from(weeklyMenus).where(eq(weeklyMenus.weekStartDate, weekStart)).get();
  if (!row) return null;
  return {
    weekStart,
    menu: hideVacations(db, row.meals as WeekMenu),
    shopping: (row.shoppingList as ShoppingState | null) ?? { groups: [], checked: [] },
    batch: row.batchPlan as BatchPlan,
  };
}

export const getWeek = readWeek;

/** Historique des 8 semaines précédant la semaine (anti-répétition sur 14 jours, rotation du catalogue au-delà). */
export function menuHistory(db: Db, weekStart: IsoDate): MenuHistoryEntry[] {
  const from = addDays(weekStart, -7 * ROTATION_WEEKS);
  const rows = db
    .select()
    .from(weeklyMenus)
    .where(and(gte(weeklyMenus.weekStartDate, addDays(from, -6)), lte(weeklyMenus.weekStartDate, addDays(weekStart, -1))))
    .all();
  return rows.flatMap((r) => menuUsages(hideVacations(db, r.meals as WeekMenu))).filter((u) => u.date >= from && u.date < weekStart);
}

/** Pesées de féculents Lego de la semaine (déjeuner + dîner), avec le féculent de la recette choisie. */
function weekStarch(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow, dayOn = dayPlans(db, now)): StarchMeal[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const bags = getSetting(db, "starch_bags");
  const meals: StarchMeal[] = [];
  for (const date of Object.keys(menu)) {
    if (menu[date]!.dejeuner.recipeId === null && menu[date]!.diner.recipeId === null) continue;
    const day = dayOn(date);
    // Déplacement : pas de féculents Lego Athlète à cuire ce jour-là (repas hors maison).
    if (day.isTravelDay) continue;
    const dishes = Object.fromEntries(MEAL_SLOTS.flatMap((s) => { const r = byId.get(menu[date]![s].recipeId ?? -1); return r ? [[s, withBag(r, bags[mealKey(date, s)])]] : []; })) as Partial<Record<MealSlot, RecipeWithId>>;
    const plan = withDishes(day, dishes);
    for (const slot of ["dejeuner", "diner"] as const) {
      const st = plan.intakes.find((i) => i.kind === slot)?.starch;
      // Bonus « Vert entretien » (décidé le matin même) exclu des courses.
      const grams = st ? st.value - (st.bonusG ?? 0) : 0;
      // Repas laissé vide (menu composé à la main) : aucun féculent à acheter ni à cuire.
      if (menu[date]![slot].recipeId === null) continue;
      const r = dishes[slot];
      // Plat complet (féculent inclus) : aucun féculent Lego à acheter / cuire.
      if (r?.starch_included) continue;
      const kind = r?.lego.starch_options[0] ?? "riz_basmati";
      // Poids réellement pesé : les pommes de terre se pèsent plus lourd que le riz pour la même dose.
      meals.push({ starch: kind, date, slot, cookedG: starchPortionG(grams, kind) });
    }
  }
  return meals;
}

/** Fin du batch : le féculent cuit pour chaque repas qui suit est noté, celui des jours passés oublié. */
export function saveStarchBags(db: Db, week: IsoDate, now: LocalNow): void {
  const menu = readWeek(db, week)?.menu;
  if (!menu) return;
  const kept = Object.entries(getSetting(db, "starch_bags")).filter(([k]) => k >= now.date && k < week);
  const cooked = afterBatch(menu, batchDay(db, week));
  setSetting(db, "starch_bags", Object.fromEntries([...kept, ...weekStarch(db, cooked, listRecipes(db), now).map((m) => [mealKey(m.date, m.slot), m.starch] as const)]));
}

/** Les repas que le batch de ce jour-là peut encore servir : toute la semaine le dimanche, la suite s'il a été déplacé. */
const afterBatch = (menu: WeekMenu, day: IsoDate): WeekMenu => Object.fromEntries(Object.entries(menu).filter(([date]) => date > day));

/** Où attend le féculent de chaque repas : au frigo ou au congélateur après le batch ; sans batch, ou avant, il est à cuire. */
export function starchSources(db: Db): Map<string, StarchSource> {
  const out = new Map<string, StarchSource>();
  const toCook = (from: IsoDate, to: IsoDate) => {
    for (let d = from; d <= to; d = addDays(d, 1)) for (const slot of ["dejeuner", "diner"] as const) out.set(mealKey(d, slot), "a_cuire");
  };
  for (const key of Object.keys(getSetting(db, "starch_bags"))) {
    const date = key.slice(0, 10);
    out.set(key, starchFrozenOn(date, batchDay(db, mondayOf(date))) ? "congelateur" : "frigo");
  }
  const moved = getSetting(db, "batch_moved");
  if (moved && movedBatch(db, moved.week)) toCook(moved.week, moved.date);
  for (const week of loadVacations(db).map((v) => mondayOf(addDays(v.to, 1)))) if (backOn(db, week)) toCook(week, addDays(week, 6));
  return out;
}

/**
 * Mini-batch du mercredi (étape 4 bis) : temps libre du mercredi soir une fois comptés le dîner du
 * mercredi et la boîte bureau du jeudi. Désactivé dans les Réglages, ou mercredi en Déplacement : aucun.
 */
function midweekFor(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], weekStart: IsoDate, now: LocalNow): MidweekInput | undefined {
  if (!getSetting(db, "midweek_batch")) return undefined;
  const wed = addDays(weekStart, 2);
  const thu = addDays(weekStart, 3);
  if (!menu[wed] || officeDayInfo(db, wed).travel) return undefined;
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const at = (date: IsoDate, slot: MealSlot) => {
    const id = menu[date]?.[slot]?.recipeId;
    return id != null ? (byId.get(id) ?? null) : null;
  };
  const thuInfo = officeDayInfo(db, thu);
  const { totalMin } = eveningTasks({
    dinner: at(wed, "diner"),
    tomorrowLunch: thuInfo.travel ? null : at(thu, "dejeuner"),
    tomorrowOffice: thuInfo.office,
    frozenBases: [],
    baseTitles: new Map(),
  });
  const minutes = eveningKitchenFor(db, wed, loadDayPlan(db, wed, now)).minutes;
  return { availableMin: Math.max(0, minutes - totalMin) };
}

/** Bases que ce batch laisse au mercredi soir. */
const leftToWednesday = (batch: BatchPlan | undefined): string[] => (batch?.midweek?.items ?? []).map((m) => m.slug);

/**
 * Courses faites, ou batch commencé : ce que le dimanche laisse au mercredi ne change plus, sa viande est au congélateur.
 * Le plan enregistré suit : chaque soir, les sachets à sortir sont ceux de ce batch.
 */
export function decideMidweek(db: Db, weekStart: IsoDate, now: LocalNow): void {
  const all = getSetting(db, "midweek_decided");
  if (!all[weekStart]) {
    const recent = Object.entries(all).filter(([week]) => week >= addDays(weekStart, -7));
    setSetting(db, "midweek_decided", { ...Object.fromEntries(recent), [weekStart]: leftToWednesday(liveWeek(db, weekStart, now)?.batch) });
  }
  if (!batchDone(db, weekStart)) refreshWeek(db, weekStart, now);
}

/** Courses rouvertes, ou batch commencé par erreur : rien n'est encore décidé pour le mercredi. */
export function undecideMidweek(db: Db, weekStart: IsoDate): void {
  const { [weekStart]: was, ...others } = getSetting(db, "midweek_decided");
  if (was) setSetting(db, "midweek_decided", others);
}

/** Préparations d'un menu : part famille selon les présents et les invités. */
function preparationsFor(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[]) {
  // Part famille selon les présents (conjoint calculé, enfants selon les jours réglés).
  const presence = perDate((date) => loadPresence(db, date));
  const day = perDate((date) => officeDayInfo(db, date));
  return weekPreparations(menu, recipes, {
    household: getSetting(db, "household"),
    partnerPresent: (date, slot) => presence(date)[slot].present,
    athleteAway: (date) => day(date).travel,
    // Boîte bureau d'un plat d'assemblage : bases utilisées la veille au soir (fraîcheur, décongélation, mini-batch).
    officeDay: (date) => day(date).office,
    // Invités (séjour, repas invités) : leur part s'ajoute, avec la mention du repas dans la liste.
    guests: guestsLookup(db),
  });
}

/** Quantités, part à garder et part de l'Athlète à chaque repas des semaines de ces jours-là (voir `weekServings`). */
export function servingsOn(db: Db, dates: readonly IsoDate[]): Map<string, Serving> {
  const recipes = listRecipes(db);
  return weekServings([...new Set(dates.map(mondayOf))].flatMap((week) => preparationsFor(db, readWeek(db, week)?.menu ?? {}, recipes)));
}

/** Le catalogue et les plans de chaque jour, sans puis avec ses plats, lus une seule fois pour plusieurs prises. */
interface Loaded { recipes: readonly RecipeWithId[]; dayOn: (date: IsoDate) => DayPlan; planOn: (date: IsoDate) => DayPlan }
function loaded(db: Db, now: LocalNow): Loaded {
  const dayOn = dayPlans(db, now);
  return { recipes: listRecipes(db), dayOn, planOn: perDate((date) => withDishes(dayOn(date), athleteRecipesForDate(db, date))) };
}

/** Ce qu'un repas trouve déjà cuisiné : le plat entier, ou des grammes d'une base (`useDate` : jour où elle sert). */
export interface CookedCover {
  dish: boolean;
  base: (recipeId: number, grams: number, useDate: IsoDate) => number;
}

/**
 * Ingrédients crus d'un seul repas, bases et féculents compris, sans arrondi d'achat (« Mon frigo »).
 * `cooked` : ce qui est déjà cuisiné n'est plus à prendre cru (reste le féculent et le dessert frais).
 */
export function mealNeeds(db: Db, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow, cooked?: CookedCover, { recipes, dayOn }: Loaded = loaded(db, now)) {
  const day = Object.fromEntries(MEAL_SLOTS.map((s) => [s, { recipeId: s === slot ? recipeId : null, relaxed: [] }])) as unknown as WeekMenu[IsoDate];
  const menu: WeekMenu = { [date]: day };
  // Supplément Athlète d'une fiche : pour tous ses repas ; ce repas n'en prend que sa part.
  const preparations = preparationsFor(db, menu, recipes).map((p) => ({ ...p, athletePreparations: p.meals?.length ? 1 / Math.max(1, p.recipe.yield_athlete_meals) : 0 }));
  const useDate = preparations[0]?.meals?.[0]?.useDate ?? date;
  const bases = baseNeeds(preparations, recipes, mondayOf(date)).flatMap((n) => {
    const rest = n.cookedG - (cooked?.base(n.base.id, n.cookedG, useDate) ?? 0);
    return rest > 0 ? [{ ...n, factor: (n.factor * rest) / n.cookedG, cookedG: rest }] : [];
  });
  const raw = cooked?.dish
    ? preparations.map((p) => ({ ...p, recipe: { ...p.recipe, ingredients: p.recipe.ingredients.filter((i) => servedFresh(i.name)) } }))
    : preparations;
  return buildShoppingList({ preparations: raw, starchCookedG: starchNeeds(weekStarch(db, menu, recipes, now, dayOn)), bases, exact: true }).flatMap((g) => g.items);
}

/** Couvert à 80 % ou plus par la base déjà cuite : le reste n'est qu'un arrondi, rien à prendre cru. */
const COVERED_SHARE = 0.8;

/** Une prise du plan : sa clé de journal, et la fiche de son plat quand c'est un repas du menu. */
export interface PlannedIntake { date: IsoDate; key: string; recipeId: number | null }

/** Ce qu'une prise sort du frigo. */
export interface IntakeDraw {
  /** Son plat est une boîte déjà cuisinée. */
  boxed: boolean;
  /** Boîte, ou grammes de bases déjà cuites. */
  ready: FridgeUse[];
  /** Le reste de sa fiche, en cru. */
  raw: FridgeNeed[];
  /** Ce que le plan y ajoute : crudité, noix, compote, demi-banane. */
  extras: FridgeNeed[];
}

/** `cooked` est décompté de ce que la prise y prend. */
export function intakeDraw(db: Db, { date, key, recipeId }: PlannedIntake, cooked: CookedRow[], now: LocalNow, known: Loaded = loaded(db, now)): IntakeDraw {
  const byId = new Map(known.recipes.map((r) => [r.id, r]));
  const recipe = recipeId === null ? undefined : byId.get(recipeId);
  const plan = known.planOn(date);
  const { intakes, isTravelDay } = plan;
  const intake = isTravelDay ? undefined : intakes[intakeLogKeys(intakes).indexOf(key)];
  const extras: FridgeNeed[] = intake ? intakeExtras(date, intake, recipe, plan.without) : [];
  if (intake?.fat?.nutsG) extras.push({ name: NUTS, quantity: intake.fat.nutsG, unit: "g" });
  // Les bananes de la sortie vélo n'ont pas de prise à elles : le dîner, noté une fois par jour, les sort du frigo.
  if (intake?.kind === "diner") extras.push(...rideExtras(plan));
  const slot = MEAL_SLOTS.find((s) => s === key);
  if (!recipe || !slot) return { boxed: false, ready: [], raw: [], extras };
  const week = mondayOf(date);
  const dish = takeCooked(cooked, recipe, 1, { date, week });
  const ready: FridgeUse[] = [...dish.uses];
  const boxed = dish.taken > 0;
  const raw = mealNeeds(db, date, slot, recipe.id, now, {
    dish: boxed,
    base: (id, grams, useDate) => {
      const base = byId.get(id);
      const got = base ? takeCooked(cooked, base, grams, { date: useDate, week }) : { taken: 0, uses: [] };
      ready.push(...got.uses);
      return got.taken >= grams * COVERED_SHARE ? grams : got.taken;
    },
  }, known);
  return { boxed, ready, raw, extras };
}

/** Les prises de ces jours-là que rien ne contredit : pas encore notées, hors vacances. En déplacement, reste le repas de la famille. */
export function unnoted(db: Db, from: IsoDate, to: IsoDate, now: LocalNow, dayOn = dayPlans(db, now)): PlannedIntake[] {
  const noted = new Set(db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to))).all().map((l) => `${l.date}#${l.slot}`));
  const out: PlannedIntake[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (isVacation(db, date)) continue;
    const dishes = recipesForDate(db, date);
    for (const key of new Set([...MEAL_SLOTS, ...intakeLogKeys(dayOn(date).intakes)]))
      if (!noted.has(`${date}#${key}`)) out.push({ date, key, recipeId: dishes[key as MealSlot]?.id ?? null });
  }
  return out;
}

/**
 * Ce que les prises pas encore notées sortent du frigo d'ici le jour `to`. « Fait » est facultatif : ce qui est prévu et
 * que rien ne contredit est mangé. Sans cela, la liste du samedi compterait comme disponibles les crevettes du dimanche
 * soir. Les jours plus anciens sont déjà sortis (`settleFridge`).
 */
export function plannedUses(db: Db, to: IsoDate, now: LocalNow, counts: (i: PlannedIntake) => boolean = () => true): FridgeUse[] {
  const foods = listFridge(db);
  if (!foods.length) return [];
  const byId = new Map(foods.map((f) => [f.id, f]));
  const cooked = cookedRows(foods);
  const known = loaded(db, now);
  const settled = getSetting(db, "fridge_settled");
  return unnoted(db, settled ? addDays(settled, 1) : addDays(mondayOf(now.date), -7), to, now, known.dayOn).filter(counts).flatMap((i) => {
    const { ready, raw, extras } = intakeDraw(db, i, cooked, now, known);
    const taken = mealUses([...raw, ...extras], foodsForMeal(foods, i.date).filter((f) => feedsFrom(f) <= i.date));
    for (const u of taken) { const f = byId.get(u.itemId)!; if (f.quantity !== null && u.quantity !== null) f.quantity -= u.quantity; }
    return [...ready, ...taken];
  });
}

/**
 * Les repas que couvrent les courses de cette semaine : tous. Retour de vacances : sans ceux qui se mangent avant elles ;
 * un retour le samedi ou le dimanche y ajoute la fin du week-end, que rien d'autre ne couvre.
 */
function mealsToShopFor(db: Db, menu: WeekMenu, monday: IsoDate, now: LocalNow): WeekMenu {
  const without = (day: WeekMenu[IsoDate], slots: ReadonlySet<MealSlot>) => ({ ...day, ...Object.fromEntries([...slots].filter((s) => s !== "diner").map((s) => [s, { recipeId: null, relaxed: [] }])) }) as WeekMenu[IsoDate];
  const empty = emptyFridge(db, monday, now);
  if (empty && menu[empty.date]) return { ...menu, [empty.date]: without(menu[empty.date]!, empty.slots) };
  const weekend = backThisWeekend(db, monday, now);
  if (!weekend) return menu;
  const last = Object.entries(readWeek(db, addDays(monday, -7))?.menu ?? {}).filter(([date]) => date >= weekend.date);
  return { ...menu, ...Object.fromEntries(last.map(([date, day]) => [date, date === weekend.date ? without(day, weekend.slots) : day])) };
}

/** Retour de vacances : ce que demandent les repas du jour (`date`) qui se mangent avant ses courses, à acheter en rentrant. */
export function buyOnTheWay(db: Db, date: IsoDate, now: LocalNow): string[] {
  const empty = emptyFridge(db, mondayOf(date), now);
  if (empty?.date !== date) return [];
  const menu = readWeek(db, mondayOf(date))?.menu[date];
  const office = officeDayInfo(db, date).office;
  // Le dîner sort du placard ; au Bureau, le déjeuner s'achète sur place.
  const slots = [...empty.slots].filter((s) => s !== "diner" && !(s === "dejeuner" && office));
  return ingredientTexts(slots.flatMap((s) => (menu?.[s]?.recipeId == null ? [] : mealNeeds(db, date, s, menu[s].recipeId, now))).filter((i) => !i.pantry));
}

function derive(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow, marks: ShoppingMarks, dayOn = dayPlans(db, now)) {
  const preparations = preparationsFor(db, menu, recipes);
  const starchMeals = weekStarch(db, menu, recipes, now, dayOn);
  const starchCookedG = starchNeeds(starchMeals);
  // Bases du batch : une cuisson par base pour toute la semaine (batch la veille du lundi).
  const dates = Object.keys(menu).sort();
  const monday = dates.length ? mondayOf(dates[0]!) : null;
  const toShop = monday ? mealsToShopFor(db, menu, monday, now) : menu;
  const plan = (midweek?: MidweekInput) => monday && batchDay(db, monday) >= monday
    ? lateBatch(db, menu, recipes, now, monday, midweek)
    : scheduleBatch({ preparations, starchCookedG, starchMeals, bases: monday ? baseNeeds(preparations, recipes, monday, midweek) : [], ...(monday ? { midweekDate: addDays(monday, 2) } : {}) });
  const decided = monday ? getSetting(db, "midweek_decided")[monday] : undefined;
  const lighter = () => { const midweek = monday && midweekFor(db, menu, recipes, monday, now); return midweek ? plan(midweek) : undefined; };
  const batch = decided ? plan({ availableMin: 0, decided }) : withMidweek(plan(), lighter, getSetting(db, "batch_work_max_min"));
  const bases = monday ? baseNeeds(preparations, recipes, monday, { availableMin: 0, decided: leftToWednesday(batch) }) : [];
  // Hors fiches : entrées de crudités, huile à cru, Clear Whey et compotes des tampons, d'après le plan de chaque jour.
  const byRecipeId = new Map(recipes.map((r) => [r.id, r]));
  const extras = weekExtras(Object.keys(toShop).sort().filter((date) => !isVacation(db, date)).map((date) => ({
    plan: dayOn(date),
    recipes: Object.fromEntries(MEAL_SLOTS.map((slot) => [slot, byRecipeId.get(toShop[date]![slot].recipeId ?? -1) ?? null])),
  })));
  const needs = toShop === menu ? { preparations, starchCookedG } : { preparations: preparationsFor(db, toShop, recipes), starchCookedG: starchNeeds(weekStarch(db, toShop, recipes, now, dayOn)) };
  // Viande déjà achetée (« J'ai acheté ») : retirée de la liste.
  const list = buildShoppingList({ ...needs, bases, extras, ...(monday ? { stock: weekStock(db, monday), freezeFrom: frozenFrom(db, monday), oneStore: oneStore(db, monday, now.date) } : {}) });
  // « Mon frigo » : déduit d'une seule semaine, celle dont on fait les courses (jamais deux fois le même aliment), une
  // fois mangés les repas prévus avant elle. Ceux que cette liste achète (retour de vacances) n'y prennent rien.
  const { groups, covered } = monday === defaultMenuWeek(now.date)
    ? subtractFridge(list, fridgeForWeek(db, monday, [...marks.checked, ...(marks.home ?? [])], plannedUses(db, addDays(monday, -1), now, (i) => !toShop[i.date])))
    : { groups: list, covered: [] };
  const keys = new Set(groups.flatMap((g) => g.items.map((i) => i.key)));
  return {
    shopping: {
      groups, checked: marks.checked.filter((k) => keys.has(k)), home: (marks.home ?? []).filter((k) => keys.has(k)),
      // Gardés tels quels : un plat remplacé fait sortir l'article de la liste, il reste introuvable cette semaine.
      missing: marks.missing ?? [], notCooked: marks.notCooked ?? [], restock: (marks.restock ?? []).filter((k) => keys.has(k)), fridge: covered,
    },
    batch,
  };
}

/** Batch déplacé en semaine : seulement les repas qui suivent. À partir du mercredi, il remplace aussi le mini-batch. */
function lateBatch(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow, monday: IsoDate, midweek?: MidweekInput): BatchPlan {
  const day = batchDay(db, monday);
  const midweekDate = addDays(monday, 2);
  const left = afterBatch(menu, day);
  const preparations = preparationsFor(db, left, recipes);
  const starchMeals = weekStarch(db, left, recipes, now);
  const bases = baseNeeds(preparations, recipes, monday, day < midweekDate ? midweek : undefined, day);
  return scheduleBatch({ preparations, starchCookedG: starchNeeds(starchMeals), starchMeals, bases, midweekDate, batchDay: day });
}

/** Viande à cuisiner cette semaine : achats notés, et viande cochée dans la liste de courses. */
export function meatStock(db: Db, weekStart: IsoDate) {
  const out = weekStock(db, weekStart);
  for (const [cut, grams] of cartMeat(db, weekStart)) out.set(cut, (out.get(cut) ?? 0) + grams);
  return out;
}

export function writeWeek(db: Db, weekStart: IsoDate, menu: WeekMenu, now: LocalNow, marks: ShoppingMarks = NO_MARKS): StoredWeek {
  const { shopping, batch } = derive(db, menu, listRecipes(db), now, marks);
  // Les plats prévus avant la pose des vacances restent en base : ils reviennent si elles sont annulées.
  const stored = db.select({ meals: weeklyMenus.meals }).from(weeklyMenus).where(eq(weeklyMenus.weekStartDate, weekStart)).get()?.meals as WeekMenu | undefined;
  const meals = Object.fromEntries(Object.entries(menu).map(([date, day]) => [date, stored?.[date] && isVacation(db, date) ? stored[date] : day]));
  const values = { meals, shoppingList: shopping, batchPlan: batch, updatedAt: new Date().toISOString() };
  db.insert(weeklyMenus)
    .values({ weekStartDate: weekStart, ...values })
    .onConflictDoUpdate({ target: weeklyMenus.weekStartDate, set: values })
    .run();
  return { weekStart, menu, shopping, batch };
}

/** Petit-déjeuner et collation qui demandent le moins d'articles à eux deux : de quoi les acheter n'importe où en rentrant. */
function simpleSnacks(recipes: readonly RecipeWithId[], day: MenuDay): Partial<Record<MealSlot, number>> {
  const bag = new Set<string>();
  const toBuy = (r: RecipeWithId) => r.ingredients.filter((i) => !i.pantry && i.store !== "en_ligne" && !bag.has(i.name));
  return Object.fromEntries((["collation", "petit_dejeuner"] as const).flatMap((slot) => {
    const ids = new Set(hardCandidates(recipes, day, slot).map((r) => r.id));
    const [best] = recipes.filter((r) => ids.has(r.id)).sort((a, b) => toBuy(a).length - toBuy(b).length || a.prep_active_min - b.prep_active_min);
    if (!best) return [];
    for (const i of toBuy(best)) bag.add(i.name);
    return [[slot, best.id]];
  }));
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
  const days = menuDays(db, weekStart, now);
  // Choix manuels à venir revalidés : conservés s'ils restent compatibles (verrou allergie compris), sinon regénérés.
  const pastFixed = Object.entries(fixed).flatMap(([date, slots]) =>
    MEAL_SLOTS.flatMap((slot) => (slots[slot] != null ? [{ date, slot, recipeId: slots[slot]! }] : [])),
  );
  const manual = keptManualPicks(previous?.menu ?? {}, days.filter((d) => d.date >= now.date), recipes, pastFixed);
  for (const [date, slots] of Object.entries(manual)) fixed[date] = { ...fixed[date], ...slots };
  // Retour de vacances : le jour même, déjeuner acheté en rentrant (ou près du bureau) et dîner du placard.
  const empty = emptyFridge(db, weekStart, now);
  const rescue = (slot: "dejeuner" | "diner") => rescueDish(db, slot === "dejeuner", days.find((d) => d.date === empty?.date)?.avoid?.[slot])?.id ?? null;
  if (empty && empty.date >= now.date) {
    const day = days.find((d) => d.date === empty.date)!;
    const picks = { ...simpleSnacks(recipes, day), dejeuner: rescue("dejeuner"), diner: rescue("diner") };
    fixed[empty.date] = { ...fixed[empty.date], ...Object.fromEntries(Object.entries(picks).filter(([s]) => empty.slots.has(s as MealSlot))) };
  }
  const returns = getSetting(db, "return_ready").filter((d) => d >= now.date && mondayOf(d) !== weekStart);
  setSetting(db, "return_ready", empty ? [...returns, empty.date] : returns);
  const input = { weekStart, days, recipes, history: menuHistory(db, weekStart), fixed, stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart) };
  const budget = batchBudget(db, weekStart);
  let generated = generateWeekMenu({ ...input, batch: budget });
  // Batch réel (quantités, fournées, mini-batch) au-delà de l'objectif : un second essai avec un budget
  // réduit du dépassement, gardé s'il allège vraiment le batch sans laisser de repas vide.
  const dayOn = dayPlans(db, now);
  const realPlan = (menu: WeekMenu) => derive(db, menu, recipes, now, NO_MARKS, dayOn).batch;
  const work = (plan: BatchPlan) => batchWork(plan, budget.maxWorkMin);
  const filled = (menu: WeekMenu) => Object.values(menu).reduce((n, slots) => n + MEAL_SLOTS.filter((s) => slots[s]).length, 0);
  // L'estimation du générateur ignore les quantités : on retire le dépassement réel de la charge estimée.
  let plan = realPlan(generated);
  let best = work(plan);
  let target = Math.min(budget.maxWorkMin, weekBatchLoad(generated, recipes, budget.midweek).activeMin);
  // Plats dont la quantité réelle a demandé une cuisson de plus (bol du Monsieur Cuisine trop petit) : aux
  // essais suivants, le générateur les compte avec cette cuisson en plus.
  const heavy = new Set<string>();
  for (let attempt = 0; attempt < BATCH_RETRIES && best > budget.maxWorkMin && target > 0; attempt++) {
    for (const t of plan.phases.flatMap((ph) => ph.tasks)) if (t.recipeSlug && t.label.includes(BOWL_ROUND_LABEL)) heavy.add(t.recipeSlug);
    const known = recipes.map((r) =>
      heavy.has(r.slug)
        ? { ...r, extra_tasks: [...(r.extra_tasks ?? []), { label: BOWL_ROUND_LABEL, appliance: r.appliance, prep_active_min: r.prep_active_min, temps_cuisson_autonome_min: r.temps_cuisson_autonome_min, oven_temp_c: null }] }
        : r,
    );
    if (attempt > 0 || heavy.size === 0) target = Math.max(0, target - Math.max(BATCH_RETRY_STEP_MIN, best - budget.maxWorkMin));
    const retry = generateWeekMenu({ ...input, recipes: known, batch: { ...budget, maxWorkMin: target } });
    const retryPlan = realPlan(retry);
    const got = work(retryPlan);
    // Jamais au prix d'un repas vide ni d'un soir qui ne tient plus.
    if (filled(retry) < filled(generated) || got >= best || eveningOverflow(retry, days, recipes) > eveningOverflow(generated, days, recipes)) continue;
    plan = retryPlan;
    generated = retry;
    best = got;
  }
  // Semaine sans batch : un repas sans plat possible (la boîte du bureau, le plus souvent) est un repas de secours.
  for (const d of days)
    if (d.noBatch && d.date >= now.date && !d.vacation && !d.travel)
      for (const slot of ["dejeuner", "diner"] as const) if (generated[d.date]![slot].recipeId === null) generated[d.date]![slot] = { recipeId: rescueDish(db, slot === "dejeuner" && d.isOffice, d.avoid?.[slot])?.id ?? null, relaxed: [] };
  for (const [date, slots] of Object.entries(manual))
    for (const slot of Object.keys(slots ?? {}) as MealSlot[]) if (generated[date]?.[slot]) generated[date]![slot]!.manual = true;
  // Jours passés : le badge « Choix manuel » est conservé.
  for (const [date, slots] of Object.entries(previous?.menu ?? {}))
    if (date < now.date) for (const slot of MEAL_SLOTS) if (slots[slot]?.manual && generated[date]?.[slot]) generated[date]![slot]!.manual = true;
  return writeWeek(db, weekStart, generated, now, previous?.shopping ?? NO_MARKS);
}

/**
 * Vue à jour d'une semaine : courses et batch recalculés à la volée depuis le menu et les plans du
 * jour actuels (couleurs, J-1, Bureau), badges recalculés ; seules les cases cochées sont mémorisées.
 */
export function liveWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  if (!week) return null;
  const recipes = listRecipes(db);
  const dayOn = dayPlans(db, now);
  const menu = annotateMenu(week.menu, recipes, menuHistory(db, weekStart), menuDays(db, weekStart, now, dayOn));
  return { weekStart, menu, ...derive(db, menu, recipes, now, week.shopping, dayOn) };
}

/** Avancement de la semaine : menu, courses, et s'il y a quelque chose à cuisiner. */
export function weekProgress(week: StoredWeek | null): WeekProgress {
  // Semaine ouverte pour choisir ses repas à la main, encore vide : le menu reste à faire.
  if (!week || !Object.values(week.menu).some((day) => MEAL_SLOTS.some((s) => day[s]?.recipeId != null))) return { hasMenu: false, toBuy: 0 };
  return {
    hasMenu: true,
    toBuy: shoppingExport(week.shopping.groups, week.shopping).length,
    batchEmpty: week.batch.phases.every((p) => p.tasks.length === 0),
  };
}

/** Marques « Pas trouvé » / « Pas cuisiné » de la semaine. */
export const weekMarks = (shopping: ShoppingState): WeekMarks => ({ missing: shopping.missing ?? [], notCooked: shopping.notCooked ?? [] });

/** Plats impossibles cette semaine : article pas trouvé, plat pas cuisiné, ou batch déjà passé sans lui (voir `replacementExclusions`). */
export const fixExclusions = (week: StoredWeek, recipes: readonly RecipeWithId[], batchOver: boolean): Set<number> =>
  replacementExclusions(week.menu, recipes, weekMarks(week.shopping), batchOver);

/** Bouton « Changer » sur un créneau. */
export function swapMeal(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  if (!week || !week.menu[date]) return null;
  const recipes = listRecipes(db);
  const menu = swapPick({
    menu: week.menu, weekStart, days: menuDays(db, weekStart, now), recipes, history: menuHistory(db, weekStart), date, slot,
    batch: batchBudget(db, weekStart), stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart), exclude: fixExclusions(week, recipes, batchDone(db, weekStart)),
  });
  return writeWeek(db, weekStart, menu, now, week.shopping);
}

/** Candidats compatibles d'un créneau (page « Choisir un plat »), `null` si la semaine n'est pas générée. */
export function mealCandidates(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, now: LocalNow) {
  const week = readWeek(db, weekStart);
  const days = menuDays(db, weekStart, now);
  const day = days.find((d) => d.date === date);
  if (!week || !day) return null;
  const recipes = listRecipes(db);
  return {
    current: week.menu[date]?.[slot] ?? null,
    candidates: candidatesFor({
      menu: week.menu, weekStart, day, recipes, history: menuHistory(db, weekStart), slot, batch: batchBudget(db, weekStart),
      stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart), days, exclude: fixExclusions(week, recipes, batchDone(db, weekStart)),
    }),
  };
}

/** Choix manuel d'un plat : revalidé côté serveur (jamais une recette incompatible, verrou allergie compris). */
export function chooseMeal(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow): StoredWeek | "incompatible" | null {
  const week = readWeek(db, weekStart);
  const day = menuDays(db, weekStart, now).find((d) => d.date === date);
  if (!week || !day) return null;
  const menu = choosePick({ menu: week.menu, day, recipes: listRecipes(db), history: menuHistory(db, weekStart), slot, recipeId });
  if (!menu) return "incompatible";
  return writeWeek(db, weekStart, menu, now, week.shopping);
}

/** Ouvre une semaine sans aucun plat, pour choisir ses repas à la main ; un menu existant n'est jamais touché. */
export function startManualWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek {
  const existing = readWeek(db, weekStart);
  if (existing) return existing;
  return writeWeek(db, weekStart, Object.fromEntries(weekDates(weekStart).map((d) => [d, emptyMenuDay()])), now);
}

/** Heure après laquelle un repas d'aujourd'hui est considéré comme passé. */
const SLOT_OVER_AT: Record<MealSlot, string> = { petit_dejeuner: "11:00", dejeuner: "15:00", collation: "19:00", diner: "22:00" };

/** Repas passé : un autre jour, ou plus tôt aujourd'hui. */
export const slotOver = (date: IsoDate, slot: MealSlot, now: LocalNow): boolean => date < now.date || (date === now.date && now.time >= SLOT_OVER_AT[slot]);

/** Repas déjà passés et pas encore notés : « Mon frigo » les compte comme mangés, sans attendre le lendemain. */
export const passedUses = (db: Db, now: LocalNow): FridgeUse[] => plannedUses(db, now.date, now, (i) => slotOver(i.date, i.key as MealSlot, now));

export interface PlacementOption {
  date: IsoDate;
  slot: MealSlot;
  /** Plat prévu aujourd'hui sur ce créneau. */
  current: { recipeId: number; manual: boolean } | null;
  /** Le plat respecte les contraintes du créneau (les mêmes que « Choisir un plat »). */
  ok: boolean;
}

/** « Mon frigo » : où chaque recette peut encore être placée cette semaine (repas passés exclus). */
export function placementOptions(db: Db, weekStart: IsoDate, recipeIds: readonly number[], now: LocalNow): Map<number, PlacementOption[]> {
  const menu = readWeek(db, weekStart)?.menu ?? {};
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const history = menuHistory(db, weekStart);
  const days = menuDays(db, weekStart, now).filter((d) => d.date >= now.date);
  return new Map(recipeIds.map((id) => [id, days.flatMap((day) =>
    MEAL_SLOTS.filter((slot) => byId.get(id)?.slots.includes(slot) && !slotOver(day.date, slot, now)).map((slot) => {
      const pick = menu[day.date]?.[slot];
      return {
        date: day.date, slot,
        current: pick?.recipeId != null && byId.has(pick.recipeId) ? { recipeId: pick.recipeId, manual: !!pick.manual } : null,
        ok: choosePick({ menu, day, recipes, history, slot, recipeId: id }) !== null,
      };
    }))]));
}

/** Place une recette du frigo ; sans menu cette semaine-là, les autres repas restent à choisir. */
export function placeMeal(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow): StoredWeek | "incompatible" {
  const option = placementOptions(db, weekStart, [recipeId], now).get(recipeId)?.find((o) => o.date === date && o.slot === slot);
  if (!option?.ok) return "incompatible";
  startManualWeek(db, weekStart, now);
  return chooseMeal(db, weekStart, date, slot, recipeId, now) ?? "incompatible";
}

/** Le plat prévu pour ce premier repas suffit-il aux convives du second ? À une demi-portion près (un enfant). */
export const feeds = (from: MenuDay, fromSlot: MealSlot, to: MenuDay, toSlot: MealSlot): boolean => (from.meatPlates?.[fromSlot] ?? 1) + 0.5 >= (to.meatPlates?.[toSlot] ?? 1);

/** Prochain déjeuner ou dîner d'aujourd'hui encore à venir, `null` le soir une fois le dîner passé. */
export const nextMainSlot = (now: LocalNow): "dejeuner" | "diner" | null => (["dejeuner", "diner"] as const).find((s) => !slotOver(now.date, s, now)) ?? null;

/**
 * SOS : avance un plat déjà cuisiné au prochain repas d'aujourd'hui. S'il était prévu plus tard dans la semaine, les
 * deux repas s'échangent ; si le plat remplacé ne convient pas à l'autre repas, celui-ci devient libre. Mêmes
 * contraintes que « Choisir un plat » (allergie comprise) : `null` si le plat ne convient pas aujourd'hui.
 */
export function eatNowPlan(db: Db, recipeId: number, now: LocalNow, logged: (date: IsoDate, slot: MealSlot) => boolean) {
  const slot = nextMainSlot(now);
  if (!slot || logged(now.date, slot)) return null;
  const weekStart = mondayOf(now.date);
  const menu = readWeek(db, weekStart)?.menu ?? {};
  const replaced = menu[now.date]?.[slot]?.recipeId ?? null;
  if (replaced === recipeId) return null;
  const days = menuDays(db, weekStart, now);
  const recipes = listRecipes(db);
  const history = menuHistory(db, weekStart);
  const from = Object.keys(menu).sort().flatMap((date) => (["dejeuner", "diner"] as const).map((s) => ({ date, slot: s })))
    .find((m) => menu[m.date]?.[m.slot]?.recipeId === recipeId && !slotOver(m.date, m.slot, now) && !logged(m.date, m.slot)) ?? null;
  const free = (m: WeekMenu, date: IsoDate, s: MealSlot): WeekMenu => (m[date] ? { ...m, [date]: { ...m[date], [s]: { recipeId: null, relaxed: [] } } } : m);
  const dayOf = (date: IsoDate) => days.find((d) => d.date === date)!;
  // Sa boîte de vendredi midi ne fait pas le dîner de la famille.
  if (from && !feeds(dayOf(from.date), from.slot, dayOf(now.date), slot)) return null;
  let base = free(menu, now.date, slot);
  if (from) base = free(base, from.date, from.slot);
  const placed = choosePick({ menu: base, day: dayOf(now.date), recipes, history, slot, recipeId });
  if (!placed) return null;
  const moved = from && replaced !== null && feeds(dayOf(now.date), slot, dayOf(from.date), from.slot) ? choosePick({ menu: placed, day: dayOf(from.date), recipes, history, slot: from.slot, recipeId: replaced }) : null;
  return { weekStart, slot, replaced, from, moved: moved !== null, menu: moved ?? placed };
}

/** Recalcule courses + batch (ex. après une synchro qui change les couleurs, ou une recette modifiée). */
export function refreshWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  return week ? writeWeek(db, weekStart, week.menu, now, week.shopping) : null;
}

export type ShoppingMark = "cart" | "home" | "missing" | "restock";

/** Coche « Dans le chariot » (`cart`), « Déjà à la maison » (`home`), « Pas trouvé » (`missing`) ou « Il en manque » (`restock`) d'un article. */
export function toggleShoppingItem(db: Db, weekStart: IsoDate, key: string, list: ShoppingMark = "cart"): boolean {
  const week = readWeek(db, weekStart);
  if (!week) return false;
  const field = list === "cart" ? "checked" : list;
  const set = new Set(week.shopping[field] ?? []);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  db.update(weeklyMenus)
    .set({ shoppingList: { ...week.shopping, [field]: [...set] }, updatedAt: new Date().toISOString() })
    .where(eq(weeklyMenus.weekStartDate, weekStart))
    .run();
  return true;
}

/**
 * Créneaux dont la recette ne respecte plus une contrainte dure (couleur / bureau changés depuis la
 * génération), dont la boîte bureau qui ne serait plus prête (cuisson du jour sans dîner la veille).
 */
export function staleSlots(menu: WeekMenu, days: readonly MenuDay[], recipes: readonly RecipeWithId[], history: readonly MenuHistoryEntry[] = []): Set<string> {
  const out = new Set<string>();
  const usages = [...history, ...menuUsages(menu)];
  const byId = new Map(recipes.map((r) => [r.id, r]));
  for (const day of days)
    for (const slot of MEAL_SLOTS) {
      const id = menu[day.date]?.[slot]?.recipeId;
      if (id === null || id === undefined) continue;
      const r = byId.get(id);
      // Plat de secours placé par « Un imprévu ? » : il ne suit pas les règles du menu, il dépanne.
      if (r?.is_sos) continue;
      if (!hardCandidates(recipes, day, slot).some((c) => c.id === id) || (r && !officeBoxReady(r, day, slot, usages))) out.add(`${day.date}#${slot}`);
    }
  return out;
}

/** Recettes planifiées pour un jour donné (tableau de bord, carte Conjoint, alertes décongélation). */
/**
 * Plats de l'Athlète (tableau de bord, brief, bilan du jour, validation, huile) : rien un jour de
 * Déplacement (repas hors maison) ; les plats familiaux restent dans `recipesForDate`.
 */
export function athleteRecipesForDate(db: Db, date: IsoDate): Partial<Record<MealSlot, RecipeWithId>> {
  return officeDayInfo(db, date).travel ? {} : recipesForDate(db, date);
}

export function recipesForDate(db: Db, date: IsoDate): Partial<Record<MealSlot, RecipeWithId>> {
  const week = readWeek(db, mondayOf(date));
  const day = week?.menu[date];
  if (!day) return {};
  const ids = MEAL_SLOTS.map((s) => day[s]?.recipeId).filter((x): x is number => x !== null && x !== undefined);
  if (!ids.length) return {};
  const byId = new Map(ids.map((id) => [id, getRecipe(db, id)]));
  const out: Partial<Record<MealSlot, RecipeWithId>> = {};
  // Déplacement : petit-déjeuner, déjeuner et collation hors maison → non planifiés (même un ancien choix).
  const travel = officeDayInfo(db, date).travel;
  const familyLunch = travel && familyLunchDay(getSetting(db, "household"), date);
  const bags = getSetting(db, "starch_bags");
  const cookedOn = batchDay(db, mondayOf(date));
  for (const s of MEAL_SLOTS) {
    if (travel && s !== "diner" && !(s === "dejeuner" && familyLunch)) continue;
    const r = day[s]?.recipeId != null ? byId.get(day[s]!.recipeId!) : undefined;
    if (r) out[s] = storedFor(withBag(r, bags[mealKey(date, s)]), date, cookedOn);
  }
  return out;
}

/** Batch : coche ou décoche « Pas cuisiné » sur un plat ou une base de la semaine. */
export function toggleNotCooked(db: Db, weekStart: IsoDate, recipeId: number): boolean {
  const week = readWeek(db, weekStart);
  if (!week) return false;
  const set = new Set(week.shopping.notCooked ?? []);
  if (set.has(recipeId)) set.delete(recipeId);
  else set.add(recipeId);
  db.update(weeklyMenus)
    .set({ shoppingList: { ...week.shopping, notCooked: [...set] }, updatedAt: new Date().toISOString() })
    .where(eq(weeklyMenus.weekStartDate, weekStart))
    .run();
  return true;
}

/** Repas à venir touchés par un « Pas trouvé » ou un « Pas cuisiné » de la semaine. */
export function weekAffectedMeals(db: Db, week: StoredWeek, now: LocalNow): AffectedMeal[] {
  return affectedMeals(week.menu, listRecipes(db), weekMarks(week.shopping), now.date);
}
