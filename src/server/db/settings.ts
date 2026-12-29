import { DEFAULT_REWARDS } from "@/domain/motivation";
import { DEFAULT_SEASON, LAUNCH_CHECKS } from "@/domain/season";
import { GARMENT_FITS } from "@/domain/progress";
import { STARCHES } from "@/domain/recipe.schema";
import { WEEK_TARGETS } from "@/domain/weekGoals";
import { FOOD_LENGTH_MAX, FOODS_MAX } from "@/domain/without";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_LIGHT_WEEKS, MEAL_SCHEDULE } from "@/domain/constants";
import { EASING_BY } from "@/domain/velocity";
import { PARTNER_RULES } from "@/domain/partner";
import { LEAVE_RULES } from "@/domain/leave";
import { WORK_MODE_RULES } from "@/domain/workMode";
import { DEFAULT_USUAL_SESSIONS, USUAL_KIND_KEYS } from "@/domain/usualSessions";
import { EVENING_RULES } from "@/domain/evening";
import { DEFAULT_HOUSEHOLD, DEFAULT_MEAT_PORTIONS } from "@/domain/shopping";
import type { Db } from "./client";
import { settings } from "./schema";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = z.string().regex(HHMM_RE, "Heure au format HH:MM");

/** Horaires des 4 prises, strictement croissants. */
const MealScheduleSchema = z
  .object({ petit_dejeuner: hhmm, dejeuner: hhmm, collation: hhmm, diner: hhmm })
  .refine((s) => s.petit_dejeuner < s.dejeuner && s.dejeuner < s.collation && s.collation < s.diner, {
    message: "Les horaires doivent se suivre : petit-déjeuner < déjeuner < collation < dîner",
  });

export const SyncStatusSchema = z
  .object({
    at: z.string(),
    ok: z.boolean(),
    message: z.string(),
    counts: z.object({ workouts: z.number(), wellness: z.number(), skipped: z.number() }).optional(),
  })
  .nullable();
export type SyncStatus = z.output<typeof SyncStatusSchema>;

const foods = z.array(z.string().trim().min(2).max(FOOD_LENGTH_MAX)).max(FOODS_MAX);
const GuestParty = {
  adults: z.number().int().min(0).max(20),
  bigEaters: z.number().int().min(0).max(20),
  children: z.number().int().min(0).max(20),
  childPortion: z.number().min(0.3).max(1.2).optional(),
  without: foods.optional(),
};
const guestSlot = z.enum(["dejeuner", "diner"]);

/** Réglages applicatifs (aucun secret). Valeurs par défaut si absents en base. */
export const SETTINGS_SCHEMA = {
  /** Fuseau horaire des règles et des notifications (`null` = variable APP_TIMEZONE, défaut Europe/Paris). */
  app_timezone: z
    .string()
    .max(64)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("fr-FR", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Fuseau horaire inconnu (ex. Europe/Paris)")
    .nullable()
    .default(null),
  /** Jours de Bureau par défaut, 1 = lundi … 7 = dimanche. */
  office_default_weekdays: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5]),
  meal_schedule_office: MealScheduleSchema.default(MEAL_SCHEDULE.office),
  /** Jours où le transport par défaut est la voiture (sinon vélotaf), 1 = lundi … 7 = dimanche. */
  car_default_weekdays: z.array(z.number().int().min(1).max(7)).default([]),
  meal_schedule_remote: MealScheduleSchema.default(MEAL_SCHEDULE.remote),
  /** Congés : heure du petit-déjeuner, première heure de la journée (`domain/leave.ts`). */
  leave_breakfast: hhmm.refine((t) => t >= LEAVE_RULES.earliest && t <= LEAVE_RULES.latest, "Petit-déjeuner des congés : entre 7 h et 11 h").default(LEAVE_RULES.breakfast),
  notify_athlete_morning: hhmm.default("06:15"),
  notify_conjoint: hhmm.default("17:30"),
  /** Bilan de la semaine sur Telegram (1 = lundi … 7 = dimanche), avant le batch. */
  weekly_summary_day: z.number().int().min(1).max(7).default(7),
  weekly_summary_time: hhmm.default("18:00"),
  /** Batch-cooking : travail maximal de l'Athlète (min) ; le menu choisit ses plats pour tenir dedans. */
  batch_work_max_min: z.number().int().min(45).max(300).default(135),
  /** Recettes du catalogue de départ déjà proposées à cette base (slugs) : jamais rajoutées une seconde fois. */
  seed_catalog_seen: z.array(z.string()).max(5000).default([]),
  /** Corrections du catalogue de départ déjà appliquées à cette base (identifiants) : une seule fois chacune. */
  seed_catalog_fixes: z.array(z.string()).max(500).default([]),
  intervals_sync_status: SyncStatusSchema.default(null),
  /** Déjeuner ensemble par défaut quand l'Athlète est en télétravail (semaine / week-end). */
  // Ensemble par défaut (fail-safe : un conjoint en postes est souvent à la maison le midi).
  partner_lunch_weekday: z.boolean().default(true),
  partner_lunch_weekend: z.boolean().default(true),
  /** Mots-clés d'absence du conjoint dans son agenda (insensibles à la casse et aux accents). */
  partner_absence_keywords: z.array(z.string().trim().min(1).max(40)).max(50).default([...PARTNER_RULES.defaultKeywords]),
  partner_sync_status: SyncStatusSchema.default(null),
  /** Agenda de l'Athlète (`ATHLETE_ICAL_URL`) : mots-clés Télétravail / Maison et Bureau. */
  athlete_remote_keywords: z.array(z.string().trim().min(1).max(40)).max(50).default([...WORK_MODE_RULES.remoteKeywords]),
  athlete_office_keywords: z.array(z.string().trim().min(1).max(40)).max(50).default([...WORK_MODE_RULES.officeKeywords]),
  athlete_travel_keywords: z.array(z.string().trim().min(1).max(40)).max(50).default([...WORK_MODE_RULES.travelKeywords]),
  athlete_sync_status: SyncStatusSchema.default(null),
  /** Dose du shaker post-effort (g de protéines, ≥ 3 g de leucine). */
  shaker_protein_g: z.number().int().min(30).max(40).default(40),
  /** Phase lutéale : Auto (intervals.icu) / Forcer actif / Forcer inactif ; « on » expire après 14 jours. */
  luteal_mode: z.enum(["auto", "on", "off"]).default("auto"),
  luteal_forced_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  /** Foyer : quantités de la part famille selon les présents à chaque repas. */
  household: z
    .object({
      adults: z.number().int().min(1).max(6),
      children: z.number().int().min(0).max(8),
      childPortion: z.number().min(0.3).max(1.2),
      childrenLunchWeekdays: z.array(z.number().int().min(1).max(7)),
      adultMeatPortion: z.number().min(0.3).max(1.2).default(DEFAULT_MEAT_PORTIONS.adult),
      childMeatPortion: z.number().min(0.2).max(1.2).default(DEFAULT_MEAT_PORTIONS.child),
    })
    .default({ ...DEFAULT_HOUSEHOLD, childrenLunchWeekdays: [...DEFAULT_HOUSEHOLD.childrenLunchWeekdays] }),
  /**
   * Soirs en cuisine : commune du domicile (événement de l'agenda ailleurs = trajet), trajet aller ou
   * retour, minimum garanti chaque soir, plafond compté, retour du bureau (vélotaf ou voiture).
   */
  evening_kitchen: z
    .object({
      homeTown: z.string().trim().min(2).max(60),
      travelMin: z.number().int().min(0).max(90),
      baseMin: z.number().int().min(5).max(60),
      maxMin: z.number().int().min(15).max(180),
      officeHomeAt: hhmm,
      noCookWeekdays: z.array(z.number().int().min(1).max(7)).max(7).default([...EVENING_RULES.noCookWeekdays]),
    })
    .refine((e) => e.maxMin >= e.baseMin, { message: "Le temps maximal du soir doit dépasser le minimum" })
    .default({
      homeTown: EVENING_RULES.homeTown,
      travelMin: EVENING_RULES.travelMin,
      baseMin: EVENING_RULES.baseMin,
      maxMin: EVENING_RULES.maxMin,
      officeHomeAt: EVENING_RULES.officeHomeAt,
      noCookWeekdays: [...EVENING_RULES.noCookWeekdays],
    }),
  /** Mini-batch du mercredi soir (bases du jeudi au dimanche) quand le dimanche dépasserait l'objectif sans lui. */
  midweek_batch: z.boolean().default(true),
  /** Motivation : mantras sur l'accueil et avec le départ en séance. */
  mantras_enabled: z.boolean().default(true),
  /** Mantras personnels de l'Athlète (un jour sur deux le matin et avant les séances). */
  custom_mantras: z.array(z.string().trim().min(3).max(200)).max(40).default([]),
  /** Séances habituelles (`domain/usualSessions.ts`), confirmées une seule fois ; sans effet tant que `confirmedOn` est vide. */
  usual_sessions: z
    .object({
      confirmedOn: isoDate.nullable(),
      items: z
        .array(z.object({ weekday: z.number().int().min(1).max(7), kind: z.enum(USUAL_KIND_KEYS), time: hhmm, durationMin: z.number().int().min(10).max(300), from: isoDate.nullable() }))
        .max(21),
    })
    .default({ confirmedOn: null, items: DEFAULT_USUAL_SESSIONS.map((i) => ({ ...i })) }),
  /** Départ en séance : la consigne « Pars à… » arrive tant de minutes avant l'heure de la séance. */
  session_go_min: z.number().int().min(0).max(30).default(5),
  /** Minuteurs de cuisine en cours (vue « Cuisiner ») : message Telegram à l'heure de fin, même écran verrouillé. */
  cook_timers: z.array(z.object({ key: z.string().max(80), label: z.string().max(300), endsAt: z.number().int(), title: z.string().max(200).optional() })).max(20).default([]),
  /** Batch pas fait le dimanche : la semaine à cuisiner, le soir où il passe, et la viande congelée ce jour-là en attendant. */
  batch_moved: z.object({ week: isoDate, date: isoDate, time: hhmm, frozen: z.array(z.object({ name: z.string().max(120), on: isoDate })).max(60) }).nullable().default(null),
  /** Batch commencé (`midweek` : sa suite du mercredi) : heure de départ, étapes et rappels faits, chacun à son heure (ms). */
  batch_run: z.object({ week: isoDate, part: z.literal("midweek").optional(), startedAt: z.number().int(), done: z.array(z.object({ id: z.string().max(160), at: z.number().int() })).max(300) }).nullable().default(null),
  /** Nom du raccourci iPhone (app Raccourcis) qui lance le minuteur de l'Horloge ; vide = désactivé. */
  iphone_timer_shortcut: z.string().trim().max(60).default(""),
  /** Dernier imprévu : la réponse reste une heure sur l'accueil. */
  surprise_note: z.object({ date: isoDate, time: hhmm, title: z.string().max(300), lines: z.array(z.string().max(600)).max(20) }).nullable().default(null),
  /** Plaisirs gagnés par palier de la série « Repas ». */
  streak_rewards: z
    .array(z.object({ at: z.number().int().min(1).max(365), reward: z.string().trim().min(2).max(120) }))
    .max(12)
    .default(DEFAULT_REWARDS.map((r) => ({ ...r }))),
  /** Objectifs de la semaine (`domain/weekGoals.ts`). */
  week_targets: z
    .object({ completeDays: z.number().int().min(1).max(7), weighIns: z.number().int().min(1).max(7) })
    .default({ ...WEEK_TARGETS }),
  /** Vêtement repère essayé une fois par mois (écran « Mes progrès »). */
  garment: z
    .object({ label: z.string().trim().min(2).max(60), checks: z.array(z.object({ date: isoDate, fit: z.enum(GARMENT_FITS) })).max(200) })
    .default({ label: "Pantalon en 42", checks: [] }),
  /** Masse maigre (kg) pour la disponibilité énergétique. */
  athlete_ffm_kg: z.number().min(30).max(120).default(50.4),
  /**
   * Objectif « m'affiner » et phase de saison (17 décembre 2026) : `affiner` = déficit par type de journée,
   * `entretien` = entretien ou grosse charge. `since` : lundi de début, pour la semaine d'entretien toutes les 8 semaines.
   */
  body_goal: z
    .object({ mode: z.enum(["affiner", "entretien"]), since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
    .default({ mode: "affiner", since: "2026-12-14" }),
  /** Point des 4 semaines : crans de déficit, prochain point, semaine d'entretien décidée (`domain/checkpoint.ts`). */
  deficit_checkpoint: z
    .object({
      steps: z.number().int().min(0).max(2),
      nextFrom: isoDate.nullable(),
      pauseUntil: isoDate.nullable(),
      last: z.object({ date: isoDate, outcome: z.enum(["cran", "plafond", "garde_fou", "entretien"]) }).nullable(),
      autoRemovedOn: isoDate.nullable(),
      log: z.array(z.object({ date: isoDate, steps: z.number().int().min(0).max(2) })),
    })
    .default({ steps: 0, nextFrom: null, pauseUntil: null, last: null, autoRemovedOn: null, log: [] }),
  /** Dernier cycle lu dans Garmin Connect (clé personnelle) : rétention d'eau autour des règles (`domain/cycle.ts`). */
  garmin_cycle: z
    .object({
      cycle: z.object({ startDate: isoDate, periodLengthDays: z.number().int().min(1).max(12), cycleLengthDays: z.number().int().min(15).max(60) }).nullable(),
      at: z.string(),
      error: z.string().nullable(),
    })
    .nullable()
    .default(null),
  /** Dernière lecture des pesées Withings. `reauthorize` : l'autorisation est à redonner dans Réglages. */
  withings_sync_status: z.object({ at: z.string(), ok: z.boolean(), message: z.string(), reauthorize: z.boolean().default(false) }).nullable().default(null),
  /** Sac du bureau coché dans Telegram, par jour (« clé|contenu » : un plat changé est à recocher). Deux jours gardés. */
  bag_packed: z.record(isoDate, z.array(z.string().max(400)).max(30)).default({}),
  /** Invités sur une période (`domain/guests.ts`) : routine gardée, quantités multipliées. */
  guest_stays: z
    .array(z.object({ id: z.string().max(40), label: z.string().trim().max(60), from: isoDate, to: isoDate, slots: z.array(guestSlot).min(1).max(2), ...GuestParty }))
    .max(100)
    .default([]),
  /** Repas invités ponctuels (`domain/guests.ts`) : part des invités en plus, autres repas allégés en option. */
  guest_meals: z
    .array(z.object({ id: z.string().max(40), label: z.string().trim().max(60), date: isoDate, slot: guestSlot, lighten: z.boolean(), ...GuestParty }))
    .max(200)
    .default([]),
  /** « Semaine sans… » et « semaine pas chère » (`domain/without.ts`, `domain/mealCost.ts`), par semaine (son lundi). */
  week_wishes: z.record(isoDate, z.object({ without: foods, cheap: z.boolean() })).default({}),
  /** Mode vacances (`domain/vacation.ts`) : périodes sans menu, séries en pause. */
  vacations: z.array(z.object({ id: z.string().max(40), from: isoDate, to: isoDate })).max(200).default([]),
  /** Plan de saison (`domain/season.ts`) : étapes calculées à partir de quatre dates. */
  season_plan: z.object({ enabled: z.boolean(), start: isoDate, launch: isoDate, lossUntil: isoDate, race: isoDate }).default({ ...DEFAULT_SEASON }),
  /** Semaines légères du plan d'entraînement (leur lundi) : la musculation sans vélotaf y laisse le jour en Vert. */
  light_weeks: z.array(isoDate).max(30).default([...DEFAULT_LIGHT_WEEKS]),
  /** Qui allège les séances après une mauvaise nuit (`domain/velocity.ts`). */
  session_easing: z.enum(EASING_BY).default("fuelme"),
  /** Règles du lancement cochées, par jour. */
  launch_checks: z.record(isoDate, z.array(z.enum(LAUNCH_CHECKS))).default({}),
  /** Semaine (son lundi) dont le menu s'est fait tout seul le vendredi à 18 h : une seule fois par semaine. */
  menu_ready_week: isoDate.nullable().default(null),
  /** Retours de vacances déjà préparés (`services/vacationReturn.ts`) : leur jour. */
  return_ready: z.array(isoDate).max(20).default([]),
  /** Dernière semaine (son lundi) dont les courses, puis le batch, sont faits. */
  shopping_done_week: isoDate.nullable().default(null),
  batch_done_week: isoDate.nullable().default(null),
  /** Dernier jour sorti de « Mon frigo » : ses prises jamais notées y comptent comme mangées (`settleFridge`). */
  fridge_settled: isoDate.nullable().default(null),
  /** Bases laissées au mercredi, par semaine : décidé une fois les courses faites, leur viande part au congélateur. */
  midweek_decided: z.record(isoDate, z.array(z.string().max(120)).max(20)).default({}),
  /** Féculent mis en boîte au batch pour chaque repas (« 2027-01-07:diner ») : il reste le sien si le plat change. */
  starch_bags: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}:(dejeuner|diner)$/), z.enum(STARCHES)).default({}),
  /** Repas (« 2027-01-05:diner ») avancés après les courses : la viande de leur plat est déjà au congélateur. */
  frozen_meat_meals: z.array(z.string().max(40)).max(40).default([]),
  /** Consignes marquées « Fait », par jour (les prises, elles, sont dans le journal des repas) ; « soir » = « Journée suivie ». */
  steps_done: z.record(isoDate, z.array(z.string().max(60)).max(40)).default({}),
  /** Rappel quotidien de créatine (3 à 5 g), facultatif. */
  creatine_reminder: z.object({ enabled: z.boolean(), doseG: z.number().min(3).max(5) }).default({ enabled: false, doseG: 3 }),
} as const;

export type SettingKey = keyof typeof SETTINGS_SCHEMA;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS_SCHEMA)[K]>;

const schemaFor = <K extends SettingKey>(key: K) => SETTINGS_SCHEMA[key] as unknown as z.ZodType<SettingValue<K>>;

const prepareRead = (db: Db) => db.select({ value: settings.value }).from(settings).where(eq(settings.key, sql.placeholder("key"))).prepare();
/** Requête préparée une seule fois par connexion : une page lit des centaines de réglages. */
const reads = new WeakMap<Db, ReturnType<typeof prepareRead>>();

export function getSetting<K extends SettingKey>(db: Db, key: K): SettingValue<K> {
  const read = reads.get(db) ?? prepareRead(db);
  reads.set(db, read);
  const row = read.get({ key });
  const schema = schemaFor(key);
  const parsed = schema.safeParse(row?.value);
  return parsed.success ? parsed.data : schema.parse(undefined);
}

export function setSetting<K extends SettingKey>(db: Db, key: K, value: SettingValue<K>): void {
  const v = schemaFor(key).parse(value);
  // `null` (ex. statut de synchro effacé) : on supprime la ligne, la valeur par défaut s'applique.
  if (v === null) {
    db.delete(settings).where(eq(settings.key, key)).run();
    return;
  }
  db.insert(settings)
    .values({ key, value: v })
    .onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date().toISOString() } })
    .run();
}
