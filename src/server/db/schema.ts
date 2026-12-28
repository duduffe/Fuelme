import { sql } from "drizzle-orm";
import { integer, primaryKey, real, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";
import type { FoodProof } from "@/domain/careProof";
import type { Recipe } from "@/domain/recipe.schema";
import type { HHMM } from "@/domain/time";
import type { MealSlot } from "@/domain/types";

/** Resto du soir : `dish` était au dîner ; il passe au dîner de `movedTo`, à la place de `replaced`. */
export interface DinnerOut {
  who: "famille" | "seule";
  dish: number | null;
  movedTo: string | null;
  replaced: number | null;
}

const timestamps = {
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
};

/** Réglages modifiables (aucun secret : ceux-ci restent dans .env). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
  ...timestamps,
});

/**
 * Séances synchronisées depuis intervals.icu, après déduplication.
 * `event_id` = séance planifiée (/events), `activity_id` = activité réalisée (/activities).
 * Jamais de choix utilisateur ici : la synchro peut réécrire chaque ligne.
 */
export const workouts = sqliteTable(
  "workouts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: text("event_id").unique(),
    activityId: text("activity_id").unique(),
    date: text("date").notNull(),
    startTime: text("start_time"),
    title: text("title").notNull(),
    description: text("description"),
    discipline: text("discipline", {
      enum: ["ride", "run", "swim", "brick", "walk", "strength", "other"],
    }).notNull(),
    durationMin: integer("duration_min").notNull(),
    /** Durée écoulée (arrêts compris) : sert à la chronologie (fin de séance, transition de Brick). */
    elapsedMin: integer("elapsed_min"),
    isRace: integer("is_race", { mode: "boolean" }).notNull().default(false),
    /** Priorité de la compétition (RACE_A / B / C dans intervals.icu) ; `null` = inconnue ou pas une course. */
    raceCategory: text("race_category", { enum: ["A", "B", "C"] }),
    tssPlanned: real("tss_planned"),
    tssActual: real("tss_actual"),
    kcalActive: real("kcal_active"),
    commuteFlag: integer("commute_flag", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: ["planned", "completed"] }).notNull().default("planned"),
    syncedAt: text("synced_at"),
    ...timestamps,
  },
  (t) => [index("workouts_date_idx").on(t.date)],
);

/** Choix locaux sur une séance : survivent à toutes les synchros. */
export const workoutOverrides = sqliteTable("workout_overrides", {
  workoutId: integer("workout_id")
    .primaryKey()
    .references(() => workouts.id, { onDelete: "cascade" }),
  /** Instant local du zap, `YYYY-MM-DDTHH:MM` (règle des 19h00). */
  skippedAt: text("skipped_at"),
  timing: text("timing", { enum: ["matin", "midi", "soir"] }),
  /** « Un imprévu ? » : heure de remplacement, HH:MM (oubliée si intervals.icu déplace la séance). */
  startTime: text("start_time"),
  /** Version facile après une mauvaise nuit ; `false` = séance gardée par choix, `null` = pas encore décidé. */
  easy: integer("easy", { mode: "boolean" }),
  ...timestamps,
});

/**
 * Connexions saisies dans Réglages (jetons, liens iCal, chat_id) : valeur chiffrée (AES-256-GCM, clé
 * dérivée de SESSION_SECRET), jamais réaffichée ; `hint` = aperçu non sensible (4 derniers caractères).
 */
export const connections = sqliteTable("connections", {
  key: text("key").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  hint: text("hint").notNull(),
  ...timestamps,
});

/**
 * PIN d'accès (Athlète / Conjoint) choisis sur le site : jamais en clair, haché par scrypt avec un sel
 * par PIN et la clé secrète de l'installation comme poivre (la base seule ne suffit pas à les retrouver).
 */
export const authPins = sqliteTable("auth_pins", {
  role: text("role", { enum: ["athlete", "conjoint"] }).primaryKey(),
  hash: text("hash").notNull(),
  ...timestamps,
});

/** Choix locaux sur une journée. Le plan du jour est recalculé à la volée à partir de ces données. */
export const dayOverrides = sqliteTable("day_overrides", {
  date: text("date").primaryKey(),
  /** Ancienne bascule Bureau (true) / Télétravail (false), lue si `work_mode` est vide. */
  isOfficeDay: integer("is_office_day", { mode: "boolean" }),
  /** Bascule manuelle Bureau / Télétravail / Déplacement ; `null` = automatique (agenda, puis Réglages). */
  workMode: text("work_mode", { enum: ["office", "remote", "travel", "leave"] }),
  /** Transport forcé un jour de Bureau ; `null` = transport par défaut du jour (Réglages). */
  commuteMode: text("commute_mode", { enum: ["velotaf", "voiture"] }),
  movementSlot: text("movement_slot", { enum: ["matin", "avant_dejeuner", "apres_dejeuner", "fin_journee", "apres_diner"] }),
  movementStatus: text("movement_status", { enum: ["pending", "done", "skipped"] }).notNull().default("pending"),
  tendonStiffness: integer("tendon_stiffness", { mode: "boolean" }).notNull().default(false),
  /** Présence du conjoint forcée (prioritaire sur l'agenda) ; `null` = automatique. */
  partnerLunch: integer("partner_lunch", { mode: "boolean" }),
  partnerDinner: integer("partner_dinner", { mode: "boolean" }),
  /** « Un imprévu ? » : heure réelle d'un repas ce jour-là, par prise (déjeuner à 14 h 30). */
  mealTimes: text("meal_times", { mode: "json" }).$type<Partial<Record<MealSlot, HHMM>>>(),
  /** « Très mauvaise nuit » signalée à la main. */
  badNight: integer("bad_night", { mode: "boolean" }),
  /** Resto ce soir : avec ou sans la famille, et où est passé le plat prévu (pour revenir en arrière). */
  dinnerOut: text("dinner_out", { mode: "json" }).$type<DinnerOut>(),
  ...timestamps,
});

/** Occurrences de l'agenda du conjoint (flux iCal privé), en heure locale, remplacées à chaque synchro. */
export const partnerEvents = sqliteTable(
  "partner_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    uid: text("uid").notNull(),
    summary: text("summary").notNull(),
    startDate: text("start_date").notNull(),
    startTime: text("start_time"),
    endDate: text("end_date").notNull(),
    endTime: text("end_time"),
  },
  (t) => [index("partner_events_dates_idx").on(t.startDate, t.endDate)],
);

/** Agenda de l'Athlète (`ATHLETE_ICAL_URL`) : Bureau / Télétravail. Remplacé à chaque synchro. */
export const athleteEvents = sqliteTable(
  "athlete_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    uid: text("uid").notNull(),
    summary: text("summary").notNull(),
    startDate: text("start_date").notNull(),
    startTime: text("start_time"),
    endDate: text("end_date").notNull(),
    endTime: text("end_time"),
    location: text("location"),
  },
  (t) => [index("athlete_events_dates_idx").on(t.startDate, t.endDate)],
);

export const wellness = sqliteTable("wellness", {
  date: text("date").primaryKey(),
  hrv: real("hrv"),
  restingHr: real("resting_hr"),
  /** Sommeil (Garmin via intervals.icu) : durée en secondes et score 0–100. */
  sleepSecs: integer("sleep_secs"),
  sleepScore: real("sleep_score"),
  /** Phase du cycle (intervals.icu) : réelle, puis prédite. */
  menstrualPhase: text("menstrual_phase"),
  menstrualPhasePredicted: text("menstrual_phase_predicted"),
  syncedAt: text("synced_at"),
});

/**
 * Mesures corporelles (17 décembre 2026, objectif « m'affiner ») : poids du matin, tours de taille, de
 * hanches, de cuisse et de bras, une ligne par jour. Seules les tendances sont affichées (moyenne sur 7 jours), jamais de cible.
 */
export const bodyMeasurements = sqliteTable("body_measurements", {
  date: text("date").primaryKey(),
  weightKg: real("weight_kg"),
  waistCm: real("waist_cm"),
  hipsCm: real("hips_cm"),
  thighCm: real("thigh_cm"),
  armCm: real("arm_cm"),
  /** Rétention d'eau autour des règles : mesure gardée, mais écartée des tendances et du point des 4 semaines. */
  waterRetention: integer("water_retention", { mode: "boolean" }).notNull().default(false),
  /** Origine du poids : `withings` (importé, remplaçable par une lecture suivante) ou `null` (saisi à la main, jamais remplacé). */
  weightSource: text("weight_source"),
  /** Composition corporelle (balance à impédance, importée de Withings) : masse grasse, masse maigre, muscle, eau, os. */
  fatPct: real("fat_pct"),
  fatMassKg: real("fat_mass_kg"),
  leanMassKg: real("lean_mass_kg"),
  muscleKg: real("muscle_kg"),
  waterKg: real("water_kg"),
  boneKg: real("bone_kg"),
  ...timestamps,
});

/** Journal 1-tap : le snapshot fige les cibles affichées au moment de la validation. */
export const mealLogs = sqliteTable(
  "meal_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    date: text("date").notNull(),
    slot: text("slot").notNull(),
    status: text("status", { enum: ["valide", "portion_plus", "portion_moins", "hors_plan"] }).notNull(),
    recipeId: integer("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
    snapshot: text("snapshot", { mode: "json" }).notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("meal_logs_date_slot_uq").on(t.date, t.slot)],
);

export const recipes = sqliteTable("recipes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  /** `plat` (au menu) ou `base` (préparation de base du batch, utilisée par les plats). */
  kind: text("kind").$type<Recipe["kind"]>().notNull().default("plat"),
  baseType: text("base_type").$type<Recipe["base_type"]>(),
  baseYieldG: integer("base_yield_g"),
  slots: text("slots_json", { mode: "json" }).$type<Recipe["slots"]>().notNull(),
  allowedColors: text("allowed_colors_json", { mode: "json" }).$type<Recipe["allowed_colors"]>().notNull(),
  officeFriendly: integer("office_friendly", { mode: "boolean" }).notNull(),
  eatenCold: integer("eaten_cold", { mode: "boolean" }).notNull(),
  isSos: integer("is_sos", { mode: "boolean" }).notNull(),
  sosKind: text("sos_kind").$type<Recipe["sos_kind"]>(),
  proteinMain: text("protein_main").$type<Recipe["protein_main"]>().notNull(),
  eggStatus: text("egg_status").$type<Recipe["egg_status"]>().notNull(),
  /** Cadre Riché : digestion avant séance dure choisie sur la fiche (`null` = déduite). */
  digestion: text("digestion").$type<Recipe["digestion"]>(),
  appliance: text("appliance").$type<Recipe["appliance"]>().notNull(),
  ovenTempC: integer("oven_temp_c"),
  prepActiveMin: integer("prep_active_min").notNull(),
  tempsCuissonAutonomeMin: integer("temps_cuisson_autonome_min").notNull(),
  extraTasks: text("extra_tasks_json", { mode: "json" }).$type<Recipe["extra_tasks"]>().notNull(),
  batchCooking: integer("batch_cooking", { mode: "boolean" }).notNull(),
  kidsTask: text("kids_task"),
  servingsFamille: integer("servings_famille").notNull(),
  yieldAthleteMeals: integer("yield_athlete_meals").notNull(),
  /** Petit-déjeuner / collation : maximum par semaine (`null` = défaut). */
  weeklyMax: integer("weekly_max"),
  ingredients: text("ingredients_json", { mode: "json" }).$type<Recipe["ingredients"]>().notNull(),
  lego: text("lego_json", { mode: "json" }).$type<Recipe["lego"]>().notNull(),
  /** Plat complet hors-Lego (féculent inclus). */
  starchIncluded: integer("starch_included", { mode: "boolean" }).notNull().default(false),
  crudites: integer("crudites", { mode: "boolean" }).notNull(),
  cookedVegSwap: text("cooked_veg_swap"),
  macrosAthlete: text("macros_athlete_json", { mode: "json" }).$type<Recipe["macros_athlete"]>().notNull(),
  storage: text("storage_json", { mode: "json" }).$type<Recipe["storage"]>(),
  reheatSteps: text("reheat_steps"),
  stepsMd: text("steps_md").notNull(),
  /**
   * Avis de l'Athlète, hors contenu de la fiche (ne compte pas comme une modification, absent des exports) :
   * note de 1 à 5 (`null` = pas encore notée) et retrait du menu, de son catalogue (`mine`) ou signalé pour le
   * catalogue général (`general` : à retirer pour tout le monde).
   */
  rating: integer("rating"),
  retired: text("retired", { enum: ["mine", "general"] }),
  /** Saisons où la recette peut être proposée (`null` ou vide = toute l'année). */
  seasons: text("seasons_json", { mode: "json" }).$type<("printemps" | "ete" | "automne" | "hiver")[]>(),
  ...timestamps,
});

export const weeklyMenus = sqliteTable("weekly_menus", {
  weekStartDate: text("week_start_date").primaryKey(),
  meals: text("meals_json", { mode: "json" }).notNull(),
  batchPlan: text("batch_plan_json", { mode: "json" }),
  shoppingList: text("shopping_list_json", { mode: "json" }),
  ...timestamps,
});

/** Idempotence des notifications Telegram + rattrapage après redémarrage. */
export const notificationsSent = sqliteTable(
  "notifications_sent",
  {
    date: text("date").notNull(),
    type: text("type").notNull(),
    payloadHash: text("payload_hash"),
    sentAt: text("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.type] })],
);

/**
 * « J'ai acheté » : viande achetée (promos du boucher, courses du conjoint) pour une semaine de menu.
 * Le menu met en avant les plats qui l'utilisent ; la liste de courses retire ce qui est déjà acheté.
 */
export const purchases = sqliteTable(
  "purchases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Semaine de menu (lundi) où l'achat doit être mangé. */
    weekStartDate: text("week_start_date").notNull(),
    /** Morceau (`MEAT_CUTS` dans `src/domain/purchases.ts`). */
    cut: text("cut").notNull(),
    /** Grammes crus. */
    grams: integer("grams").notNull(),
    boughtOn: text("bought_on").notNull(),
    /** Profil qui a déclaré l'achat. */
    addedBy: text("added_by", { enum: ["athlete", "conjoint"] }).notNull(),
    ...timestamps,
  },
  (t) => [index("purchases_week_idx").on(t.weekStartDate)],
);

/**
 * « Mon frigo » : aliments tapés librement (légumes, laitages, restes…), sans semaine attachée. La viande
 * pesée va dans `purchases` : une seule source pour le menu et la liste de courses.
 */
export const fridgeItems = sqliteTable("fridge_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  /** `null` : quantité non précisée. */
  quantity: real("quantity"),
  unit: text("unit", { enum: ["g", "ml", "piece"] }),
  /** Contenant sans poids connu (« 2 boîtes »). */
  note: text("note"),
  addedOn: text("added_on").notNull(),
  addedBy: text("added_by", { enum: ["athlete", "conjoint"] }).notNull(),
  /** Article coché « Dans le chariot » : semaine et clé de la liste de courses (`null` : noté à la main). */
  cartWeek: text("cart_week"),
  cartKey: text("cart_key"),
  /**
   * Plat ou base « Cuisiné » au batch : `quantity` = repas prêts (plat, `piece`) ou grammes cuits (base, `g`), `addedOn` =
   * jour de cuisson. Semaine du menu, recette, et cuisson (`batch`, `midweek`, ou `freezer` : part congelée d'une base).
   */
  cookedWeek: text("cooked_week"),
  cookedRecipe: integer("cooked_recipe"),
  cookedPart: text("cooked_part", { enum: ["batch", "midweek", "freezer"] }),
  ...timestamps,
});

/**
 * Ce que les repas mangés ont pris sur « Mon frigo ». Le reste d'un aliment se calcule (quantité − prises) :
 * annuler un repas rend ses ingrédients, et la liste de courses de la semaine ne regonfle pas après un repas.
 */
export const fridgeUses = sqliteTable(
  "fridge_uses",
  {
    itemId: integer("item_id").notNull().references(() => fridgeItems.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    slot: text("slot").notNull(),
    /** Dans l'unité de l'aliment ; `null` : quantité inconnue. */
    quantity: real("quantity"),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.date, t.slot] })],
);

/** « Faim et énergie » : une réponse par jour. */
export const dailyFeelings = sqliteTable("daily_feelings", {
  date: text("date").primaryKey(),
  feeling: text("feeling", { enum: ["ok", "faim", "fatigue", "les_deux"] }).notNull(),
  ...timestamps,
});

/** Preuves « j'ai pris soin de moi » : une par jour, facultative. Lues seulement par /preuves. */
export const careProofs = sqliteTable("care_proofs", {
  date: text("date").primaryKey(),
  session: text("session", { enum: ["fait", "commence", "arrete"] }),
  sessionTitle: text("session_title"),
  food: text("food", { mode: "json" }).$type<FoodProof[]>().notNull().default([]),
  note: text("note"),
  ...timestamps,
});
