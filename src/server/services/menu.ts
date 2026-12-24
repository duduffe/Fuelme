import { and, eq, gte, lte } from "drizzle-orm";
import { starchPortionG } from "@/domain/starchPortion";
import { BATCH_END_MAX_MIN, BOWL_ROUND_LABEL, scheduleBatch, type BatchPlan } from "@/domain/batch";
import { baseNeeds, type MidweekInput } from "@/domain/bases";
import { eveningTasks } from "@/domain/eveningTasks";
import { COOKED_STARCH_CARB_RATIO } from "@/domain/constants";
import { slotCarbTargets, annotateMenu, candidatesFor, choosePick, keptManualPicks, hardCandidates, generateWeekMenu, menuUsages, weekBatchLoad, eveningOverflow, officeBoxReady, swapPick, ROTATION_WEEKS, type MenuDay, type MenuHistoryEntry, type WeekMenu } from "@/domain/menu";
import { weekExtras } from "@/domain/courses";
import { shoppingExport, buildShoppingList, familyLunchDay, occurrenceMeatWeight, starchNeeds, weekPreparations, type ShoppingGroup, type Starch } from "@/domain/shopping";
import { addDays, isoWeekday, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { WeekProgress } from "@/domain/weekNav";
import { affectedMeals, replacementExclusions, type AffectedMeal, type WeekMarks } from "@/domain/weekFixes";
import type { Db } from "../db/client";
import { weeklyMenus } from "../db/schema";
import { eveningKitchenFor, eveningRules } from "../evening";
import { richeDay } from "../riche";
import { loadDayPlan, officeDayInfo } from "../plan";
import { loadPresence } from "../partner";
import { guestsLookup } from "../guests";
import { isVacation, loadVacations } from "../vacations";
import { vacationOn } from "@/domain/vacation";
import { withEnergy } from "@/domain/dayEnergy";
import type { DayPlan } from "@/domain/dayPlan";
import { dayFats, withFats } from "@/domain/fatBudget";
import { getSetting } from "../db/settings";
import { listRecipes, type RecipeWithId } from "./recipes";
import { weekStock, weekStockFrom } from "./purchases";
import { servedFresh, subtractFridge } from "@/domain/fridge";
import { cartMeat, fridgeForWeek } from "./fridge";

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
  /** Articles retirés de la liste parce que « Mon frigo » les couvre. */
  fridge?: string[];
}

type ShoppingMarks = Pick<ShoppingState, "checked" | "home" | "missing" | "notCooked">;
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

/**
 * Contexte de chaque jour pour le menu : couleurs (dîner = couleur anticipée J-1), Bureau,
 * créneaux « lipides allégés » et présence du conjoint (verrou allergie œufs).
 */
export function menuDays(db: Db, weekStart: IsoDate, now: LocalNow): MenuDay[] {
  const dates = weekDates(weekStart);
  const plans = dates.map((date) => loadDayPlan(db, date, now));
  // Temps de cuisine du soir (agenda, séances, Bureau, conjoint) : dîner du jour + boîte bureau du lendemain.
  const kitchens = dates.map((date, i) => eveningKitchenFor(db, date, plans[i]!));
  // Déplacement : le conjoint est seul avec les enfants, le dîner se limite à une finition (minimum du soir).
  const baseMin = eveningRules(db).baseMin;
  const evenings = kitchens.map((k, i) => (plans[i]!.isTravelDay ? Math.min(k.minutes, baseMin) : k.minutes));
  // Dimanche : la boîte du lundi se prépare pendant le batch.
  const nextOffice = (i: number) => i + 1 < dates.length && plans[i + 1]!.isOfficeDay;
  const household = getSetting(db, "household");
  const guests = guestsLookup(db);
  return dates.map((date, i) => {
    const p = plans[i]!;
    const presence = loadPresence(db, date);
    const lowFat = Object.fromEntries(MEAL_SLOTS.map((s) => [s, p.intakes.find((i) => i.kind === s)?.lowFat ?? false]));
    return {
      date,
      ...(isVacation(db, date) ? { vacation: true } : {}),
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
const emptyMenuDay = () => Object.fromEntries(MEAL_SLOTS.map((s) => [s, { recipeId: null, relaxed: [] }])) as unknown as WeekMenu[IsoDate];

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
function weekStarch(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow): Map<Starch, number> {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const meals: { starch: Starch | null; cookedG: number }[] = [];
  for (const date of Object.keys(menu)) {
    const day = loadDayPlan(db, date, now);
    // Déplacement : pas de féculents Lego Athlète à cuire ce jour-là (repas hors maison).
    if (day.isTravelDay) continue;
    const dishes = Object.fromEntries(MEAL_SLOTS.flatMap((s) => { const r = byId.get(menu[date]![s].recipeId ?? -1); return r ? [[s, r]] : []; })) as Partial<Record<MealSlot, RecipeWithId>>;
    const plan = withDishes(day, dishes);
    for (const slot of ["dejeuner", "diner"] as const) {
      const st = plan.intakes.find((i) => i.kind === slot)?.starch;
      // Bonus « Vert entretien » (décidé le matin même) exclu des courses.
      const grams = st ? st.value - (st.bonusG ?? 0) : 0;
      const id = menu[date]![slot].recipeId;
      // Repas laissé vide (menu composé à la main) : aucun féculent à acheter ni à cuire.
      if (id === null) continue;
      const r = byId.get(id);
      // Plat complet (féculent inclus) : aucun féculent Lego à acheter / cuire.
      if (r?.starch_included) continue;
      const kind = r?.lego.starch_options[0] ?? "riz_basmati";
      // Poids réellement pesé : les pommes de terre se pèsent plus lourd que le riz pour la même dose.
      meals.push({ starch: kind, cookedG: starchPortionG(grams, kind) });
    }
  }
  return starchNeeds(meals);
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

/** Préparations d'un menu : part famille selon les présents et les invités. */
function preparationsFor(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[]) {
  // Part famille selon les présents (conjoint calculé, enfants selon les jours réglés).
  const presence = new Map<IsoDate, ReturnType<typeof loadPresence>>();
  const partnerPresent = (date: IsoDate, slot: MealSlot) => {
    if (!presence.has(date)) presence.set(date, loadPresence(db, date));
    return presence.get(date)![slot].present;
  };
  const travel = new Map<IsoDate, boolean>();
  const athleteAway = (date: IsoDate) => {
    if (!travel.has(date)) travel.set(date, officeDayInfo(db, date).travel);
    return travel.get(date)!;
  };
  return weekPreparations(menu, recipes, {
    household: getSetting(db, "household"), partnerPresent, athleteAway,
    // Boîte bureau d'un plat d'assemblage : bases utilisées la veille au soir (fraîcheur, décongélation, mini-batch).
    officeDay: (date) => officeDayInfo(db, date).office,
    // Invités (séjour, repas invités) : leur part s'ajoute, avec la mention du repas dans la liste.
    guests: guestsLookup(db),
  });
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
export function mealNeeds(db: Db, date: IsoDate, slot: MealSlot, recipeId: number, now: LocalNow, cooked?: CookedCover) {
  const recipes = listRecipes(db);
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
  return buildShoppingList({ preparations: raw, starchCookedG: weekStarch(db, menu, recipes, now), bases, exact: true }).flatMap((g) => g.items);
}

function derive(db: Db, menu: WeekMenu, recipes: readonly RecipeWithId[], now: LocalNow, marks: ShoppingMarks) {
  const preparations = preparationsFor(db, menu, recipes);
  const starchCookedG = weekStarch(db, menu, recipes, now);
  // Bases du batch : une cuisson par base pour toute la semaine (batch la veille du lundi).
  const dates = Object.keys(menu).sort();
  const monday = dates.length ? mondayOf(dates[0]!) : null;
  const bases = monday ? baseNeeds(preparations, recipes, monday, midweekFor(db, menu, recipes, monday, now)) : [];
  // Hors fiches : entrées de crudités, huile à cru, Clear Whey et compotes des tampons, d'après le plan de chaque jour.
  const byRecipeId = new Map(recipes.map((r) => [r.id, r]));
  const extras = weekExtras(dates.filter((date) => !isVacation(db, date)).map((date) => ({
    plan: loadDayPlan(db, date, now),
    recipes: Object.fromEntries(MEAL_SLOTS.map((slot) => [slot, byRecipeId.get(menu[date]![slot].recipeId ?? -1) ?? null])),
  })));
  // Viande déjà achetée (« J'ai acheté ») : retirée de la liste.
  const list = buildShoppingList({ preparations, starchCookedG, bases, extras, ...(monday ? { stock: weekStock(db, monday) } : {}) });
  // « Mon frigo » : déduit d'une seule semaine, celle dont on fait les courses (jamais deux fois le même aliment).
  const { groups, covered } = monday === defaultMenuWeek(now.date) ? subtractFridge(list, fridgeForWeek(db, monday, marks.checked)) : { groups: list, covered: [] };
  const keys = new Set(groups.flatMap((g) => g.items.map((i) => i.key)));
  return {
    shopping: {
      groups, checked: marks.checked.filter((k) => keys.has(k)), home: (marks.home ?? []).filter((k) => keys.has(k)),
      // Gardés tels quels : un plat remplacé fait sortir l'article de la liste, il reste introuvable cette semaine.
      missing: marks.missing ?? [], notCooked: marks.notCooked ?? [], fridge: covered,
    },
    batch: scheduleBatch({ preparations, starchCookedG, bases, ...(monday ? { midweekDate: addDays(monday, 2) } : {}) }),
  };
}

/** Viande à cuisiner cette semaine : achats notés, et viande cochée dans la liste de courses. */
function meatStock(db: Db, weekStart: IsoDate) {
  const out = weekStock(db, weekStart);
  for (const [cut, grams] of cartMeat(db, weekStart)) out.set(cut, (out.get(cut) ?? 0) + grams);
  return out;
}

function writeWeek(db: Db, weekStart: IsoDate, menu: WeekMenu, now: LocalNow, marks: ShoppingMarks = NO_MARKS): StoredWeek {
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
  const input = { weekStart, days, recipes, history: menuHistory(db, weekStart), fixed, stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart) };
  const budget = batchBudget(db, weekStart);
  let generated = generateWeekMenu({ ...input, batch: budget });
  // Batch réel (quantités, fournées, mini-batch) au-delà de l'objectif : un second essai avec un budget
  // réduit du dépassement, gardé s'il allège vraiment le batch sans laisser de repas vide.
  const realPlan = (menu: WeekMenu) => derive(db, menu, recipes, now, NO_MARKS).batch;
  // Fin des cuissons au-delà de 5 h (longs mijotés en file sur la même cocotte) : compté comme un dépassement de l'objectif.
  const work = (plan: BatchPlan) =>
    Math.max(plan.activeMin, plan.launchedMin ?? 0, plan.totalMin > BATCH_END_MAX_MIN ? budget.maxWorkMin + plan.totalMin - BATCH_END_MAX_MIN : 0);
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
  const menu = annotateMenu(week.menu, recipes, menuHistory(db, weekStart), menuDays(db, weekStart, now));
  return { weekStart, menu, ...derive(db, menu, recipes, now, week.shopping) };
}

/** Avancement de la semaine pour l'en-tête des pages Menu, Courses et Batch (`weekSteps`). */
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

/** Plats écartés quand on remplace un repas touché (voir `replacementExclusions`). */
function fixExclusions(week: StoredWeek, recipes: readonly RecipeWithId[], now: LocalNow) {
  return replacementExclusions(week.menu, recipes, weekMarks(week.shopping), week.weekStart, now.date);
}

/** Bouton « Changer » sur un créneau ; `fix` : remplacement d'un repas touché (« Pas trouvé », « Pas cuisiné »). */
export function swapMeal(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, now: LocalNow, fix = false): StoredWeek | null {
  const week = readWeek(db, weekStart);
  if (!week || !week.menu[date]) return null;
  const recipes = listRecipes(db);
  const menu = swapPick({
    menu: week.menu, weekStart, days: menuDays(db, weekStart, now), recipes, history: menuHistory(db, weekStart), date, slot,
    batch: batchBudget(db, weekStart), stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart),
    ...(fix ? { exclude: fixExclusions(week, recipes, now) } : {}),
  });
  return writeWeek(db, weekStart, menu, now, week.shopping);
}

/** Candidats compatibles d'un créneau (page « Choisir un plat »), `null` si la semaine n'est pas générée. */
export function mealCandidates(db: Db, weekStart: IsoDate, date: IsoDate, slot: MealSlot, now: LocalNow, fix = false) {
  const week = readWeek(db, weekStart);
  const days = menuDays(db, weekStart, now);
  const day = days.find((d) => d.date === date);
  if (!week || !day) return null;
  const recipes = listRecipes(db);
  return {
    current: week.menu[date]?.[slot] ?? null,
    candidates: candidatesFor({
      menu: week.menu, weekStart, day, recipes, history: menuHistory(db, weekStart), slot, batch: batchBudget(db, weekStart),
      stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart), days,
      ...(fix ? { exclude: fixExclusions(week, recipes, now) } : {}),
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
  let base = free(menu, now.date, slot);
  if (from) base = free(base, from.date, from.slot);
  const placed = choosePick({ menu: base, day: days.find((d) => d.date === now.date)!, recipes, history, slot, recipeId });
  if (!placed) return null;
  const moved = from && replaced !== null ? choosePick({ menu: placed, day: days.find((d) => d.date === from.date)!, recipes, history, slot: from.slot, recipeId: replaced }) : null;
  return { weekStart, slot, replaced, from, moved: moved !== null, menu: moved ?? placed };
}

/** Recalcule courses + batch (ex. après une synchro qui change les couleurs, ou une recette modifiée). */
export function refreshWeek(db: Db, weekStart: IsoDate, now: LocalNow): StoredWeek | null {
  const week = readWeek(db, weekStart);
  return week ? writeWeek(db, weekStart, week.menu, now, week.shopping) : null;
}

/** Coche « Dans le chariot » (`cart`), « Déjà à la maison » (`home`) ou « Pas trouvé » (`missing`) d'un article. */
export function toggleShoppingItem(db: Db, weekStart: IsoDate, key: string, list: "cart" | "home" | "missing" = "cart"): boolean {
  const week = readWeek(db, weekStart);
  if (!week) return false;
  const field = list === "home" ? "home" : list === "missing" ? "missing" : "checked";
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
  const byId = new Map(listRecipes(db).filter((r) => ids.includes(r.id)).map((r) => [r.id, r]));
  const out: Partial<Record<MealSlot, RecipeWithId>> = {};
  // Déplacement : petit-déjeuner, déjeuner et collation hors maison → non planifiés (même un ancien choix).
  const travel = officeDayInfo(db, date).travel;
  const familyLunch = travel && familyLunchDay(getSetting(db, "household"), date);
  for (const s of MEAL_SLOTS) {
    if (travel && s !== "diner" && !(s === "dejeuner" && familyLunch)) continue;
    const r = day[s]?.recipeId != null ? byId.get(day[s]!.recipeId!) : undefined;
    if (r) out[s] = r;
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

/** Enregistre l'échange de `eatNowPlan`. */
export function eatNow(db: Db, recipeId: number, now: LocalNow, logged: (date: IsoDate, slot: MealSlot) => boolean) {
  const plan = eatNowPlan(db, recipeId, now, logged);
  if (!plan) return null;
  const week = startManualWeek(db, plan.weekStart, now);
  writeWeek(db, plan.weekStart, { ...week.menu, ...plan.menu }, now, week.shopping);
  return plan;
}

const freeSlot = (menu: WeekMenu, date: IsoDate, slot: MealSlot): WeekMenu =>
  menu[date] ? { ...menu, [date]: { ...menu[date], [slot]: { recipeId: null, relaxed: [], manual: true } } } : menu;
const putMeal = (menu: WeekMenu, date: IsoDate, slot: MealSlot, recipeId: number): WeekMenu => ({
  ...menu, [date]: { ...(menu[date] ?? emptyMenuDay()), [slot]: { recipeId, relaxed: [], manual: true } },
});

/** Un repas réparé : ce qui était prévu, ce qui le remplace. */
export interface Repair {
  date: IsoDate;
  slot: MealSlot;
  before: number;
  after: number | null;
}

/**
 * Répare une semaine toute seule, à partir de `from` : un plat qui ne convient plus (séance déplacée, jour de Bureau
 * changé, boîte sans dîner la veille, conjoint rentré) est remplacé par le premier du classement. Rien à choisir.
 */
export function repairWeek(db: Db, weekStart: IsoDate, now: LocalNow, from: IsoDate = addDays(now.date, 1)): Repair[] {
  const week = readWeek(db, weekStart);
  if (!week) return [];
  const recipes = listRecipes(db);
  const history = menuHistory(db, weekStart);
  const days = menuDays(db, weekStart, now);
  const exclude = fixExclusions(week, recipes, now);
  const common = { weekStart, days, recipes, history, batch: batchBudget(db, weekStart), stock: meatStock(db, weekStart), stockFrom: weekStockFrom(db, weekStart) };
  let menu = week.menu;
  const out: Repair[] = [];
  // Un remplacement peut en découvrir un autre (la boîte du lendemain) : quelques passages suffisent.
  for (let pass = 0; pass < 4; pass++) {
    const stale = [...staleSlots(menu, days, recipes, history)].map((k) => k.split("#") as [IsoDate, MealSlot])
      .filter(([date, slot]) => date >= from && !slotOver(date, slot, now) && !out.some((r) => r.date === date && r.slot === slot && r.after === menu[date]?.[slot]?.recipeId));
    if (stale.length === 0) break;
    for (const [date, slot] of stale) {
      const before = menu[date]![slot].recipeId!;
      const next = swapPick({ ...common, menu, date, slot, exclude: new Set([...exclude, before]) });
      const after = next[date]?.[slot]?.recipeId ?? null;
      if (after === before) continue;
      menu = next;
      out.push({ date, slot, before, after });
    }
  }
  if (out.length > 0) writeWeek(db, weekStart, menu, now, week.shopping);
  return out;
}

/** Plat de secours posé d'office à un repas d'aujourd'hui, même s'il ne suit pas les règles du menu. */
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
  const week = readWeek(db, weekStart);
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
  const week = readWeek(db, weekStart);
  if (!week || was.dish === null) return;
  let menu = putMeal(week.menu, now.date, "diner", was.dish);
  if (was.movedTo && menu[was.movedTo]?.diner?.recipeId === was.dish)
    menu = was.replaced === null ? freeSlot(menu, was.movedTo, "diner") : putMeal(menu, was.movedTo, "diner", was.replaced);
  writeWeek(db, weekStart, menu, now, week.shopping);
  repairWeek(db, weekStart, now);
}
