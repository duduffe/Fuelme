import { and, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import type { BodyMeasure } from "@/domain/bodyTrend";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { bodyMeasurements } from "../db/schema";

/** Mesure saisie : poids (kg), tour de taille et tour de hanches (cm), chacun facultatif. */
export const MeasureInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weightKg: z.number().min(30, "Poids entre 30 et 200 kg").max(200, "Poids entre 30 et 200 kg").nullable(),
  waistCm: z.number().min(40, "Tour de taille entre 40 et 200 cm").max(200, "Tour de taille entre 40 et 200 cm").nullable(),
  hipsCm: z.number().min(40, "Tour de hanches entre 40 et 200 cm").max(200, "Tour de hanches entre 40 et 200 cm").nullable(),
  /** Rétention d'eau autour des règles : la mesure du jour est écartée des tendances. */
  retention: z.boolean().default(false),
});

/** Mesures de `from` à `to` incluses, par date croissante. */
export function listMeasures(db: Db, from: IsoDate, to: IsoDate): BodyMeasure[] {
  return db
    .select()
    .from(bodyMeasurements)
    .where(and(gte(bodyMeasurements.date, from), lte(bodyMeasurements.date, to)))
    .orderBy(bodyMeasurements.date)
    .all()
    .map((r) => ({ date: r.date, weightKg: r.weightKg, waistCm: r.waistCm, hipsCm: r.hipsCm, ...(r.waterRetention ? { retention: true } : {}) }));
}

/** Mesures utiles aux tendances (90 derniers jours, pour le tour de taille d'il y a 4 semaines et la première mesure récente). */
export const recentMeasures = (db: Db, date: IsoDate) => listMeasures(db, addDays(date, -90), date);

/** Enregistre la mesure du jour (les champs vides ne remplacent pas une valeur déjà saisie ce jour-là). */
export function saveMeasure(db: Db, raw: unknown): { ok: true } | { ok: false; error: string } {
  const parsed = MeasureInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Mesure invalide" };
  const m = parsed.data;
  if (m.weightKg === null && m.waistCm === null && m.hipsCm === null) return { ok: false, error: "Aucune mesure saisie" };
  const before = db.select().from(bodyMeasurements).where(eq(bodyMeasurements.date, m.date)).get();
  const row = {
    weightKg: m.weightKg ?? before?.weightKg ?? null,
    waistCm: m.waistCm ?? before?.waistCm ?? null,
    hipsCm: m.hipsCm ?? before?.hipsCm ?? null,
    waterRetention: m.retention,
  };
  db.insert(bodyMeasurements)
    .values({ date: m.date, ...row })
    .onConflictDoUpdate({ target: bodyMeasurements.date, set: { ...row, updatedAt: new Date().toISOString() } })
    .run();
  return { ok: true };
}

