import { and, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { tapeReminder } from "@/domain/bodyTape";
import { lossPctPerWeek, type BodyMeasure } from "@/domain/bodyTrend";
import { steadyFrom } from "@/domain/season";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { bodyMeasurements } from "../db/schema";
import { getSetting } from "../db/settings";

/** Mesure saisie : poids (kg), tours de taille, de hanches, de cuisse et de bras (cm), chacun facultatif. */
export const MeasureInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weightKg: z.number().min(30, "Poids entre 30 et 200 kg").max(200, "Poids entre 30 et 200 kg").nullable(),
  waistCm: z.number().min(40, "Tour de taille entre 40 et 200 cm").max(200, "Tour de taille entre 40 et 200 cm").nullable(),
  hipsCm: z.number().min(40, "Tour de hanches entre 40 et 200 cm").max(200, "Tour de hanches entre 40 et 200 cm").nullable(),
  thighCm: z.number().min(25, "Tour de cuisse entre 25 et 120 cm").max(120, "Tour de cuisse entre 25 et 120 cm").nullable().default(null),
  armCm: z.number().min(15, "Tour de bras entre 15 et 70 cm").max(70, "Tour de bras entre 15 et 70 cm").nullable().default(null),
  /** Rétention d'eau autour des règles : la mesure du jour est écartée des tendances. */
  retention: z.boolean().default(false),
});

const OPTIONAL = ["thighCm", "armCm", "fatMassKg", "fatPct", "leanMassKg", "muscleKg", "waterKg", "boneKg"] as const;
/** Cuisse, bras et composition : présents seulement s'ils ont été mesurés. */
function optional(r: typeof bodyMeasurements.$inferSelect): Partial<Pick<BodyMeasure, (typeof OPTIONAL)[number]>> {
  return Object.fromEntries(OPTIONAL.filter((k) => r[k] !== null).map((k) => [k, r[k]]));
}

/** Mesures de `from` à `to` incluses, par date croissante. */
export function listMeasures(db: Db, from: IsoDate, to: IsoDate): BodyMeasure[] {
  return db
    .select()
    .from(bodyMeasurements)
    .where(and(gte(bodyMeasurements.date, from), lte(bodyMeasurements.date, to)))
    .orderBy(bodyMeasurements.date)
    .all()
    .map((r) => ({ date: r.date, weightKg: r.weightKg, waistCm: r.waistCm, hipsCm: r.hipsCm, ...(r.waterRetention ? { retention: true } : {}), ...optional(r) }));
}

/** Mesures utiles aux tendances (90 derniers jours, pour le tour de taille d'il y a 4 semaines et la première mesure récente). */
export const recentMeasures = (db: Db, date: IsoDate) => listMeasures(db, addDays(date, -90), date);

/** Rythme de la perte sur 3 semaines (% par semaine), sans les pesées du lancement. */
export const lossRate = (db: Db, date: IsoDate) => lossPctPerWeek(recentMeasures(db, date), date, steadyFrom(getSetting(db, "season_plan"), date));

/** Rappel des mensurations (toutes les 2 semaines, calé sur le plan de saison). */
export const loadTapeReminder = (db: Db, date: IsoDate) => tapeReminder(recentMeasures(db, date), getSetting(db, "season_plan"), date);

/** Enregistre la mesure du jour (les champs vides ne remplacent pas une valeur déjà saisie ce jour-là). */
export function saveMeasure(db: Db, raw: unknown): { ok: true } | { ok: false; error: string } {
  const parsed = MeasureInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Mesure invalide" };
  const m = parsed.data;
  if ([m.weightKg, m.waistCm, m.hipsCm, m.thighCm, m.armCm].every((v) => v === null)) return { ok: false, error: "Aucune mesure saisie" };
  const before = db.select().from(bodyMeasurements).where(eq(bodyMeasurements.date, m.date)).get();
  const row = {
    weightKg: m.weightKg ?? before?.weightKg ?? null,
    waistCm: m.waistCm ?? before?.waistCm ?? null,
    hipsCm: m.hipsCm ?? before?.hipsCm ?? null,
    thighCm: m.thighCm ?? before?.thighCm ?? null,
    armCm: m.armCm ?? before?.armCm ?? null,
    waterRetention: m.retention,
    // Poids importé laissé tel quel (champ vide ou même valeur) : il reste « importé » ; modifié à la main, il devient manuel.
    weightSource: m.weightKg === null || m.weightKg === before?.weightKg ? (before?.weightSource ?? null) : null,
  };
  db.insert(bodyMeasurements)
    .values({ date: m.date, ...row })
    .onConflictDoUpdate({ target: bodyMeasurements.date, set: { ...row, updatedAt: new Date().toISOString() } })
    .run();
  return { ok: true };
}

