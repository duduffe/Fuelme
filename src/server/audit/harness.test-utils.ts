import { canonicalLine, canonicalName, canonicalUnit } from "@/domain/ingredientCanon";
import { BATCH_END_MAX_MIN, RESOURCES, type BatchPlan } from "@/domain/batch";
import { EVENING_RULES } from "@/domain/evening";
import { eveningWorkMin, isAssembly, type Relaxation } from "@/domain/menu";
import { PROTEIN_FAMILY } from "@/domain/recipe.schema";
import { keepDays } from "@/domain/riche";
import { familyLunchDay } from "@/domain/shopping";
import { addDays, isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { openDb, runMigrations, type Db } from "../db/client";
import { athleteEvents, workouts } from "../db/schema";
import { loadSeedIfEmpty } from "../db/seed";
import { getSetting, setSetting } from "../db/settings";
import { eveningKitchenFor } from "../evening";
import { eveningTasksFor } from "../eveningTasks";
import { loadPresence } from "../partner";
import { loadDayPlan, officeDayInfo } from "../plan";
import { generateWeek, getWeek, liveWeek, recipesForDate, weekDates } from "../services/menu";
import { listRecipes, type RecipeWithId } from "../services/recipes";

/**
 * Banc d'audit : génère de vraies semaines sur le catalogue de départ (SQLite en mémoire) dans un
 * scénario donné (Bureau, déplacements, séances, agenda, conjoint) et mesure ce que l'Athlète vivra :
 * diversité, temps de batch, temps de chaque soir, boîtes bureau, fraîcheur, quantités.
 */
export interface ScenarioEvent {
  date: IsoDate;
  start: string;
  end: string;
  summary: string;
  location?: string;
}

export interface ScenarioWorkout {
  date: IsoDate;
  start: string | null;
  title: string;
  discipline: "ride" | "run" | "swim" | "brick" | "strength";
  durationMin: number;
  tss: number;
  isRace?: boolean;
  raceCategory?: "A" | "B" | "C";
}

export interface Scenario {
  name: string;
  /** Lundis des semaines générées, dans l'ordre (l'historique des précédentes compte). */
  weeks: IsoDate[];
  setup?: (db: Db, weeks: IsoDate[]) => void;
}

export function freshDb(): Db {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  return h.db;
}

let seq = 0;
export function addWorkouts(db: Db, list: readonly ScenarioWorkout[]): void {
  for (const w of list)
    db.insert(workouts)
      .values({
        eventId: `audit-${++seq}`, date: w.date, startTime: w.start, title: w.title, discipline: w.discipline, durationMin: w.durationMin,
        tssPlanned: w.tss, isRace: w.isRace ?? false, raceCategory: w.raceCategory ?? null,
      })
      .run();
}

/** Agenda Athlète (« avec Florence ») à jour, avec ces événements. */
export function addAgenda(db: Db, events: readonly ScenarioEvent[]): void {
  for (const e of events)
    db.insert(athleteEvents)
      .values({ uid: `audit-${++seq}`, summary: e.summary, startDate: e.date, startTime: e.start, endDate: e.date, endTime: e.end, location: e.location ?? null })
      .run();
  setSetting(db, "athlete_sync_status", { at: new Date().toISOString(), ok: true, message: "audit" });
}

export type DishKind = "batch" | "assemblage" | "cuisson_du_jour" | "reste";

export interface MealAudit {
  recipe: RecipeWithId;
  kind: DishKind;
  relaxed: Relaxation[];
}

export interface DayAudit {
  date: IsoDate;
  mode: "bureau" | "teletravail" | "deplacement";
  eveningMin: number;
  /** Minutes réellement libres avant le dîner. */
  freeMin: number;
  who: string;
  dinnerTime: string;
  partnerDinner: boolean;
  meals: Partial<Record<MealSlot, MealAudit | null>>;
  tasks: { kind: string; text: string; min: number }[];
  tasksMin: number;
}

export interface Issue {
  code: string;
  week: IsoDate;
  date?: IsoDate;
  detail: string;
}

export interface WeekAudit {
  week: IsoDate;
  days: DayAudit[];
  batch: BatchPlan;
  goal: number;
  issues: Issue[];
}

const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const MAIN: readonly MealSlot[] = ["dejeuner", "diner"];
const DAY = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
export const dayName = (d: IsoDate) => DAY[isoWeekday(d) - 1]!;

/** Vendredi 18h avant la semaine : moment où le menu de la semaine suivante est généré. */
export const fridayBefore = (week: IsoDate): LocalNow => ({ date: addDays(week, -3), time: "18:00" });

export function auditWeek(db: Db, week: IsoDate, now: LocalNow = fridayBefore(week)): WeekAudit {
  generateWeek(db, week, now);
  const stored = getWeek(db, week)!;
  const live = liveWeek(db, week, now)!;
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const bySlug = new Map(recipes.map((r) => [r.slug, r]));
  const goal = getSetting(db, "batch_work_max_min");
  const household = getSetting(db, "household");
  const issues: Issue[] = [];
  const issue = (code: string, detail: string, date?: IsoDate) => issues.push({ code, week, detail, ...(date ? { date } : {}) });
  const dates = weekDates(week);
  const batchDay = addDays(week, -1);
  const menu = stored.menu;
  const at = (date: IsoDate, slot: MealSlot) => {
    const id = menu[date]?.[slot]?.recipeId;
    return id != null ? (byId.get(id) ?? null) : null;
  };

  const days: DayAudit[] = dates.map((date) => {
    const info = officeDayInfo(db, date);
    const plan = loadDayPlan(db, date, now);
    const k = eveningKitchenFor(db, date, plan);
    const presence = loadPresence(db, date);
    const meals: DayAudit["meals"] = {};
    for (const slot of MAIN) {
      const r = at(date, slot);
      if (!r) {
        meals[slot] = null;
        continue;
      }
      // Reste du dîner de la veille (dimanche soir de la semaine précédente compris).
      const twin = slot === "dejeuner" ? (at(addDays(date, -1), "diner") ?? recipesForDate(db, addDays(date, -1)).diner ?? null) : null;
      const kind: DishKind =
        r.batch_cooking === true ? "batch" : isAssembly(r) ? "assemblage" : slot === "dejeuner" && twin?.id === r.id ? "reste" : "cuisson_du_jour";
      meals[slot] = { recipe: r, kind, relaxed: menu[date]![slot].relaxed };
    }
    const tonight = info.travel ? { tasks: [], totalMin: 0 } : eveningTasksFor(db, date);
    return {
      date, mode: info.travel ? "deplacement" : info.office ? "bureau" : "teletravail",
      eveningMin: k.minutes, freeMin: k.freeMin, who: k.who, dinnerTime: k.window.to, partnerDinner: presence.diner.present,
      meals, tasks: tonight.tasks.map((t) => ({ ...t })), tasksMin: tonight.totalMin,
    };
  });

  // ------------------------------------------------------------------ créneaux, lieux, allergie
  for (const d of days) {
    const presence = loadPresence(db, d.date);
    const lunchExpected = d.mode !== "deplacement" || familyLunchDay(household, d.date);
    if (!d.meals.diner) issue("VIDE", `dîner non planifié (${d.mode})`, d.date);
    if (lunchExpected && !d.meals.dejeuner) issue("VIDE", `déjeuner non planifié (${d.mode})`, d.date);
    if (d.mode === "deplacement" && !familyLunchDay(household, d.date) && d.meals.dejeuner) issue("DEPLACEMENT", "déjeuner planifié un jour de déplacement", d.date);
    const lunch = d.meals.dejeuner;
    if (d.mode === "bureau" && lunch) {
      if (lunch.kind === "cuisson_du_jour") issue("BOITE", `boîte bureau « ${lunch.recipe.title} » à cuisiner le jour même`, d.date);
      if (!lunch.recipe.office_friendly) issue("BOITE", `« ${lunch.recipe.title} » n'est pas adapté au bureau`, d.date);
    }
    for (const slot of MAIN) {
      const m = d.meals[slot];
      if (!m) continue;
      if (m.recipe.egg_status === "athlete_seule" && presence[slot].present) issue("ALLERGIE", `« ${m.recipe.title} » (œufs) servi avec le conjoint`, d.date);
      if (m.recipe.macros_athlete.protein_g < 35) issue("PROTEINES", `« ${m.recipe.title} » : ${m.recipe.macros_athlete.protein_g} g de protéines`, d.date);
      // Fraîcheur des plats du batch : servis dans leur conservation (ou congelés).
      if (m.kind === "batch" && m.recipe.storage && m.recipe.storage.mode !== "congelateur") {
        const age = daysBetween(batchDay, d.date);
        const keep = keepDays(m.recipe) ?? Infinity;
        if (age > keep) issue("FRAICHEUR", `« ${m.recipe.title} » servi à J+${age} du batch (se garde ${keep} j)`, d.date);
      }
      // Reste d'une cuisson du jour : au plus rendement − 1 jours après.
      if (m.kind === "cuisson_du_jour" && slot === "dejeuner" && d.mode === "bureau") issue("BOITE", `cuisson du jour au bureau`, d.date);
    }
  }

  // ------------------------------------------------------------------ rendement : une préparation suffit-elle ?
  const uses = new Map<number, { date: IsoDate; slot: MealSlot }[]>();
  for (const d of days) for (const slot of MAIN) if (d.meals[slot]) uses.set(d.meals[slot]!.recipe.id, [...(uses.get(d.meals[slot]!.recipe.id) ?? []), { date: d.date, slot }]);
  for (const [id, list] of uses) {
    const r = byId.get(id)!;
    const cap = r.yield_athlete_meals + (r.batch_cooking ? 1 : 0);
    if (list.length > cap) issue("RENDEMENT", `« ${r.title} » servi ${list.length} fois pour un rendement de ${r.yield_athlete_meals}`);
    if (list.filter((u) => u.slot === "diner").length > 1) issue("REPETITION", `« ${r.title} » : ${list.filter((u) => u.slot === "diner").length} dîners la même semaine`);
    // Cuisson du jour servie plusieurs fois : restes dans les jours qui suivent.
    if (r.batch_cooking === false && !isAssembly(r) && list.length > 1) {
      const dinner = list.find((u) => u.slot === "diner");
      for (const u of list) if (u.slot === "dejeuner" && (!dinner || daysBetween(dinner.date, u.date) < 1 || daysBetween(dinner.date, u.date) > 2)) issue("RESTE", `« ${r.title} » : déjeuner du ${dayName(u.date)} sans dîner cuisiné juste avant`, u.date);
    }
  }

  // ------------------------------------------------------------------ batch : objectif, une seule cuisinière, appareils
  const b = stored.batch;
  const launched = b.launchedMin ?? b.activeMin;
  if (b.activeMin > goal) issue("BATCH_TRAVAIL", `${b.activeMin} min de travail pour un objectif de ${goal} min`);
  if (launched > goal) issue("BATCH_LANCEMENT", `tout est lancé à ${launched} min (objectif ${goal} min)`);
  if (b.totalMin > BATCH_END_MAX_MIN) issue("BATCH_DUREE", `fin des cuissons à ${b.totalMin} min`);
  const tasks = b.phases.flatMap((p) => p.tasks);
  const actives = tasks.filter((t) => t.activeMin > 0).map((t) => ({ from: t.start, to: t.start + t.activeMin, label: t.label })).sort((x, y) => x.from - y.from);
  for (let i = 1; i < actives.length; i++)
    if (actives[i]!.from < actives[i - 1]!.to) issue("BATCH_CHEVAUCHEMENT", `« ${actives[i - 1]!.label} » et « ${actives[i]!.label} » se chevauchent`);
  for (const res of Object.keys(RESOURCES) as (keyof typeof RESOURCES)[]) {
    const using = tasks.filter((t) => t.resource === res);
    for (const t of using) {
      // Cuissons en cours à l'instant où celle-ci démarre.
      const concurrent = using.filter((u) => u.start <= t.start && u.end > t.start).length;
      if (concurrent > RESOURCES[res].capacity) issue("BATCH_APPAREIL", `${res} : ${concurrent} cuissons en même temps (« ${t.label} »)`);
    }
  }
  // Chaque plat du batch au menu et chaque base utilisée ont leur cuisson dans le plan.
  const cooked = new Set(tasks.map((t) => t.recipeSlug).filter((s): s is string => !!s));
  const midSlugs = new Set((b.midweek?.items ?? []).map((i) => i.slug));
  for (const [id] of uses) {
    const r = byId.get(id)!;
    if (r.batch_cooking === true && !cooked.has(r.slug)) issue("BATCH_MANQUE", `« ${r.title} » au menu mais pas cuit au batch`);
    for (const ing of r.ingredients) if (ing.base && !cooked.has(ing.base) && !midSlugs.has(ing.base)) issue("BASE_MANQUE", `base « ${ing.base} » de « ${r.title} » jamais cuite`);
  }

  // ------------------------------------------------------------------ bases : quantités, fraîcheur, décongélation
  for (const dish of b.dishes ?? []) {
    if (!dish.base) continue;
    const base = bySlug.get(dish.slug)!;
    const keep = keepDays(base) ?? Infinity;
    // Portions attendues par jour d'utilisation (boîte bureau d'un plat d'assemblage : assemblée la veille au soir).
    let athleteMeals = 0;
    for (const d of days)
      for (const slot of MAIN) {
        const m = d.meals[slot];
        if (!m || !m.recipe.ingredients.some((i) => i.base === dish.slug)) continue;
        athleteMeals += 1;
        const useDate = slot === "dejeuner" && d.mode === "bureau" ? addDays(d.date, -1) : d.date;
        const fromMid = (dish.base.midweekDates ?? []).includes(useDate);
        const frozenG = dish.base.frozenByDate?.[useDate] ?? 0;
        if (fromMid) {
          const wed = addDays(week, 2);
          if (useDate <= wed) issue("MINIBATCH_BOITE", `« ${m.recipe.title} » du ${dayName(d.date)} midi s'assemble ${dayName(useDate)} soir, avant la fin du mini-batch (« ${base.title} »)`, d.date);
          if (daysBetween(wed, d.date) > keep) issue("FRAICHEUR", `« ${base.title} » du mini-batch servie à J+${daysBetween(wed, d.date)}`, d.date);
        } else if (frozenG > 0) {
          // Sortie du congélateur la veille de l'UTILISATION.
          const thawEve = addDays(useDate, -1);
          const txt = days.find((x) => x.date === thawEve)?.tasks.map((t) => t.text).join("\n") ?? (thawEve < week ? "(batch)" : "");
          if (thawEve >= week && !txt.includes(`« ${base.title} » du congélateur`))
            issue("DECONGELATION", `« ${base.title} » pour « ${m.recipe.title} » (${dayName(d.date)} ${slot}, utilisée ${dayName(useDate)}) : aucun rappel de sortie du congélateur ${dayName(thawEve)} soir`, d.date);
        } else if (base.storage?.mode !== "congelateur" && daysBetween(batchDay, useDate) > keep)
          issue("FRAICHEUR", `« ${base.title} » utilisée à J+${daysBetween(batchDay, useDate)} du batch sans congélation (se garde ${keep} j)`, d.date);
      }
    // Capacité de l'appareil : une cuisson donne `base_yield_g` (appareil plein) ; au-delà de +25 %, il faut le prévoir.
    const rounds = (g: number) => Math.max(1, Math.ceil(g / (base.base_yield_g! * 1.25) - 1e-9));
    const planned = tasks.filter((t) => t.recipeSlug === dish.slug && t.kind === "cuisson").length;
    if (dish.base.cookedG > 0 && rounds(dish.base.cookedG) > planned)
      issue("CAPACITE", `« ${base.title} » : ${dish.base.cookedG} g au batch pour ${base.base_yield_g} g par cuisson, ${planned} cuisson(s) prévue(s)`);
    const midItem = b.midweek?.items.find((i) => i.slug === dish.slug);
    if (midItem && rounds(midItem.cookedG) > ((midItem as { rounds?: number }).rounds ?? 1))
      issue("CAPACITE", `« ${base.title} » : ${midItem.cookedG} g au mini-batch pour ${base.base_yield_g} g par cuisson`);
    const total = dish.base.cookedG + (dish.base.midweekG ?? 0);
    if (base.base_type === "proteine" && athleteMeals > 0) {
      // Repère : au moins 100 g de protéine cuite par repas Athlète (≈ 30 g de protéines).
      if (total / athleteMeals < 100) issue("QUANTITE", `« ${base.title} » : ${total} g cuits pour ${athleteMeals} repas Athlète`);
    }
  }
  if (b.midweek) {
    const wed = days[2]!;
    if (wed.tasksMin > wed.eveningMin) issue("MINIBATCH_TEMPS", `mercredi : ${wed.tasksMin} min de tâches pour ${wed.eveningMin} min`, wed.date);
    if (wed.mode === "deplacement") issue("MINIBATCH_LIEU", "mini-batch un mercredi de déplacement", wed.date);
  }

  // ------------------------------------------------------------------ courses : tout ce qui se cuisine est sur la liste
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const listed = new Map(stored.shopping.groups.flatMap((g) => g.items).map((i) => [`${norm(i.name)}|${i.unit}`, i.quantity]));
  for (const [id] of uses) {
    const r = byId.get(id)!;
    for (const ing of r.ingredients) if (!ing.base && !listed.has(`${norm(canonicalName(ing.name))}|${canonicalUnit(ing.name, ing.unit)}`)) issue("COURSES", `« ${ing.name} » (${r.title}) absent de la liste`);
  }
  for (const dish of b.dishes ?? [])
    if (dish.base) {
      const base = bySlug.get(dish.slug)!;
      const total = dish.base.cookedG + (dish.base.midweekG ?? 0);
      for (const ing of base.ingredients) {
        const line = canonicalLine(ing.name, ing.quantity, ing.unit);
        const have = listed.get(`${norm(line.name)}|${line.unit}`) ?? 0;
        const need = (line.quantity * total) / base.base_yield_g!;
        if (have + 10 < need) issue("COURSES", `« ${ing.name} » : ${have} sur la liste, ${Math.round(need)} nécessaires pour « ${base.title} »`);
      }
    }

  // ------------------------------------------------------------------ soirs : les tâches tiennent-elles ?
  for (const d of days) {
    if (d.mode === "deplacement") continue;
    if (d.tasksMin > d.eveningMin) issue("SOIR", `${d.tasksMin} min de cuisine pour ${d.eveningMin} min (${d.tasks.filter((t) => t.min > 0).map((t) => `${t.kind} ${t.min}`).join(", ")})`, d.date);
    const dinner = d.tasks.find((t) => t.kind === "diner");
    // Le dîner doit être prêt à l'heure : sa préparation tient dans le temps réellement libre AVANT le dîner.
    if (dinner && dinner.min > Math.max(EVENING_RULES.baseMin, d.freeMin)) issue("DINER_HEURE", `dîner à préparer en ${dinner.min} min, ${d.freeMin} min libres avant ${d.dinnerTime} (${d.who})`, d.date);
  }
  // Déplacement : le dîner familial est préparé par le conjoint seul.
  for (const d of days) {
    const m = d.meals.diner;
    if (d.mode === "deplacement" && m && eveningWorkMin(m.recipe) > 15) issue("DEPLACEMENT_DINER", `conjoint seul : « ${m.recipe.title} » demande ${eveningWorkMin(m.recipe)} min`, d.date);
  }
  // Cohérence : le plan recalculé à la volée (page Batch) = plan enregistré (tâches du soir).
  if (JSON.stringify(live.batch.midweek ?? null) !== JSON.stringify(stored.batch.midweek ?? null)) issue("COHERENCE", "mini-batch différent entre le plan enregistré et la page Batch");
  return { week, days, batch: stored.batch, goal, issues };
}

export interface ScenarioAudit {
  name: string;
  weeks: WeekAudit[];
  issues: Issue[];
  diversity: {
    /** Dîners distincts sur toute la période / nombre de dîners. */
    dinners: number;
    distinctDinners: number;
    distinctMains: number;
    /** Plat (repas principal) le plus souvent cuisiné sur la période (préparations). */
    mostCooked: { title: string; weeks: number };
    /** Familles de protéines des dîners, par semaine. */
    familiesPerWeek: number[];
    /** Même famille de protéines deux repas principaux de suite (hors restes). */
    sameFamilyInARow: number;
    /** Plats resservis à moins de 14 jours (hors même préparation). */
    repeats14: number;
    assembliesPerWeek: number[];
    maxSameProteinDinners: { family: string; n: number };
  };
}

export function runScenario(s: Scenario): ScenarioAudit {
  const db = freshDb();
  s.setup?.(db, s.weeks);
  const weeks = s.weeks.map((w) => auditWeek(db, w));
  const issues = weeks.flatMap((w) => w.issues);
  const dinners = weeks.flatMap((w) => w.days.map((d) => d.meals.diner).filter((m): m is MealAudit => !!m));
  const cookedWeeks = new Map<string, number>();
  for (const w of weeks) for (const t of new Set(w.days.flatMap((d) => MAIN.map((sl) => d.meals[sl]?.recipe.title).filter((x): x is string => !!x)))) cookedWeeks.set(t, (cookedWeeks.get(t) ?? 0) + 1);
  const most = [...cookedWeeks.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["—", 0];
  let row = 0;
  let repeats = 0;
  let maxSame = { family: "—", n: 0 };
  for (const w of weeks) {
    const seq2 = w.days.flatMap((d) => MAIN.map((sl) => d.meals[sl]).filter((m): m is MealAudit => !!m));
    for (let i = 1; i < seq2.length; i++) {
      const a = seq2[i - 1]!;
      const c = seq2[i]!;
      const fa = PROTEIN_FAMILY[a.recipe.protein_main];
      if (a.recipe.id !== c.recipe.id && fa !== "mixte" && fa === PROTEIN_FAMILY[c.recipe.protein_main]) row += 1;
    }
    repeats += w.days.reduce((n, d) => n + MAIN.filter((sl) => d.meals[sl]?.relaxed.includes("anti_repetition_14j")).length, 0);
    const fam = new Map<string, number>();
    for (const d of w.days) if (d.meals.diner) fam.set(PROTEIN_FAMILY[d.meals.diner.recipe.protein_main], (fam.get(PROTEIN_FAMILY[d.meals.diner.recipe.protein_main]) ?? 0) + 1);
    for (const [family, n] of fam) if (n > maxSame.n) maxSame = { family, n };
  }
  return {
    name: s.name, weeks, issues,
    diversity: {
      dinners: dinners.length,
      distinctDinners: new Set(dinners.map((m) => m.recipe.id)).size,
      distinctMains: cookedWeeks.size,
      mostCooked: { title: most[0], weeks: most[1] },
      familiesPerWeek: weeks.map((w) => new Set(w.days.map((d) => d.meals.diner).filter((m): m is MealAudit => !!m).map((m) => PROTEIN_FAMILY[m.recipe.protein_main])).size),
      sameFamilyInARow: row,
      repeats14: repeats,
      assembliesPerWeek: weeks.map((w) => new Set(w.days.flatMap((d) => MAIN.map((sl) => d.meals[sl]).filter((m): m is MealAudit => !!m && m.kind === "assemblage").map((m) => m.recipe.id))).size),
      maxSameProteinDinners: maxSame,
    },
  };
}

const KIND: Record<DishKind, string> = { batch: "B", assemblage: "A", cuisson_du_jour: "C", reste: "R" };
const MODE = { bureau: "Bur", teletravail: "TT ", deplacement: "Dep" };

/** Ligne de synthèse pour comparer des réglages. */
export function metrics(a: ScenarioAudit): string {
  const d = a.diversity;
  const realRep = a.weeks.reduce((n, w) => n + w.days.reduce((k, x) => k + MAIN.filter((sl) => x.meals[sl]?.relaxed.includes("anti_repetition_14j") && x.meals[sl]!.kind !== "reste").length, 0), 0);
  const fresh = a.weeks.reduce((n, w) => n + w.days.filter((x) => isoWeekday(x.date) <= 5 && x.meals.diner?.kind === "cuisson_du_jour").length, 0);
  const work = a.weeks.flatMap((w) => w.days.filter((x) => isoWeekday(x.date) <= 5 && x.mode !== "deplacement").map((x) => x.tasksMin));
  const altern = a.weeks.reduce((n, w) => n + w.days.reduce((k, x) => k + MAIN.filter((sl) => x.meals[sl]?.relaxed.includes("alternance_proteines")).length, 0), 0);
  return `plats ${String(d.distinctMains).padStart(2)} | max ${d.mostCooked.weeks}/${a.weeks.length} sem | rép<14j ${String(realRep).padStart(2)} | altern ${String(altern).padStart(2)} suite ${String(d.sameFamilyInARow).padStart(2)} | fam.max ${d.maxSameProteinDinners.n} | cuissons sem. ${String(fresh).padStart(2)} | soir moy ${String(Math.round(work.reduce((n, x) => n + x, 0) / Math.max(1, work.length))).padStart(2)} max ${String(Math.max(0, ...work)).padStart(2)} | batch moy ${Math.round(a.weeks.reduce((n, w) => n + w.batch.activeMin, 0) / a.weeks.length)} max ${Math.max(...a.weeks.map((w) => w.batch.activeMin))} | pb ${a.issues.length}`;
}

export function renderScenario(a: ScenarioAudit): string {
  const out: string[] = [`\n=== ${a.name} ===`];
  for (const w of a.weeks) {
    const launched = w.batch.launchedMin ?? w.batch.activeMin;
    out.push(`-- semaine ${w.week} · batch : travail ${w.batch.activeMin} min, lancé ${launched}, fin ${w.batch.totalMin} (objectif ${w.goal})${w.batch.midweek ? ` · mini-batch ${w.batch.midweek.items.map((i) => `${i.title.slice(0, 18)} ${i.cookedG} g`).join(" + ")}` : ""}`);
    for (const d of w.days) {
      const cell = (m: MealAudit | null | undefined) => (m ? `[${KIND[m.kind]}] ${m.recipe.title.slice(0, 44)}${m.relaxed.length ? ` {${m.relaxed.join(",")}}` : ""}` : "—");
      out.push(`  ${dayName(d.date)} ${MODE[d.mode]} soir ${String(d.eveningMin).padStart(2)}′ (libre ${String(d.freeMin).padStart(3)}′, ${d.who}) tâches ${String(d.tasksMin).padStart(2)}′ | midi ${cell(d.meals.dejeuner)} | soir ${cell(d.meals.diner)}`);
    }
    for (const dish of w.batch.dishes ?? [])
      if (dish.base) out.push(`     base ${dish.title.slice(0, 40)} : batch ${dish.base.cookedG} g (frigo ${dish.base.fridgeG}, congél. ${dish.base.freezerG} ${JSON.stringify(dish.base.frozenByDate ?? {})})${dish.base.midweekG ? ` + mini-batch ${dish.base.midweekG} g` : ""}`);
  }
  const d = a.diversity;
  out.push(`  DIVERSITÉ : ${d.distinctDinners} dîners différents sur ${d.dinners} ; ${d.distinctMains} plats différents ; le plus fréquent « ${d.mostCooked.title} » ${d.mostCooked.weeks} sem. ; familles/sem ${d.familiesPerWeek.join(",")} ; même famille de suite ${d.sameFamilyInARow} ; répétitions <14 j ${d.repeats14} ; assemblages/sem ${d.assembliesPerWeek.join(",")} ; max ${d.maxSameProteinDinners.n} dîners « ${d.maxSameProteinDinners.family} » dans une semaine`);
  const byCode = new Map<string, Issue[]>();
  for (const i of a.issues) byCode.set(i.code, [...(byCode.get(i.code) ?? []), i]);
  const count = new Map<string, number>();
  for (const w of a.weeks) for (const t of new Set(w.days.flatMap((x) => MAIN.map((sl) => x.meals[sl]).filter((m): m is MealAudit => !!m).map((m) => `[${KIND[m.kind === "reste" ? "cuisson_du_jour" : m.kind]}] ${m.recipe.title}`)))) count.set(t, (count.get(t) ?? 0) + 1);
  out.push(`  PLATS (semaines servies sur ${a.weeks.length}) : ${[...count.entries()].sort((x, y) => y[1] - x[1]).map(([t, n]) => `${n}× ${t.slice(0, 34)}`).join(" · ")}`);
  const work = a.weeks.flatMap((w) => w.days.filter((x) => isoWeekday(x.date) <= 5 && x.mode !== "deplacement").map((x) => x.tasksMin));
  out.push(`  CHARGE : batch moyen ${Math.round(a.weeks.reduce((n, w) => n + w.batch.activeMin, 0) / a.weeks.length)} min (max ${Math.max(...a.weeks.map((w) => w.batch.activeMin))}) ; soirs de semaine : ${Math.round(work.reduce((n, x) => n + x, 0) / Math.max(1, work.length))} min en moyenne, max ${Math.max(0, ...work)} ; cuissons du jour en semaine : ${a.weeks.reduce((n, w) => n + w.days.filter((x) => isoWeekday(x.date) <= 5 && x.meals.diner?.kind === "cuisson_du_jour").length, 0)}`);
  const rep = new Map<string, number>();
  for (const w of a.weeks) for (const x of w.days) for (const sl of MAIN) {
    const m = x.meals[sl];
    if (m?.relaxed.includes("anti_repetition_14j")) rep.set(`${isoWeekday(x.date) <= 5 ? "semaine" : "week-end"} ${sl} ${KIND[m.kind]}`, (rep.get(`${isoWeekday(x.date) <= 5 ? "semaine" : "week-end"} ${sl} ${KIND[m.kind]}`) ?? 0) + 1);
  }
  out.push(`  RÉPÉTITIONS <14 j : ${[...rep.entries()].map(([k, n]) => `${k} ×${n}`).join(" ; ") || "aucune"}`);
  out.push(a.issues.length ? `  PROBLÈMES (${a.issues.length}) :` : "  PROBLÈMES : aucun");
  for (const [code, list] of byCode) for (const i of list) out.push(`    ${code} ${i.week}${i.date ? ` ${dayName(i.date)}` : ""} : ${i.detail}`);
  return out.join("\n");
}
