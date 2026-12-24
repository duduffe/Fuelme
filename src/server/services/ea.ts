import { and, eq, gte, lte } from "drizzle-orm";
import { eaTrend, estimatedFueling, type EaDayInput, type EaTrend, type IntakeKindForEa, type LogStatus } from "@/domain/ea";
import { logKeyKind } from "@/domain/dayPlan";
import type { LoggedSize } from "@/domain/offPlan";
import type { Starch } from "@/domain/shopping";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { mealLogs, workouts } from "../db/schema";
import { getSetting } from "../db/settings";
import { listWorkoutsBetween } from "../db/workouts";
import { commuteFor, isOfficeDay } from "../plan";
import { getRecipe } from "./recipes";

interface Snapshot {
  starch?: { value: number; portionG?: number } | null;
  macros?: { protein_g: number; carbs_g: number; fat_g: number; kcal?: number } | null;
  starchType?: Starch | null;
  protein?: { value: number } | null;
  carbsG?: number | null;
  oilG?: number;
  offPlan?: LoggedSize;
  addedKcal?: number;
}

/** Tendance EA sur les 7 derniers jours clos (jusqu'à la veille), comparée aux 7 précédents. */
export function loadEaTrend(db: Db, today: IsoDate): EaTrend {
  const end = addDays(today, -1);
  const from = addDays(end, -13);
  const logs = db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, end))).all();
  const acts = db
    .select()
    .from(workouts)
    .where(and(gte(workouts.date, from), lte(workouts.date, end), eq(workouts.status, "completed")))
    .all();
  const done = listWorkoutsBetween(db, from, end).filter((w) => w.status === "completed");
  const recipeCache = new Map<number, ReturnType<typeof getRecipe>>();
  const recipe = (id: number | null) => {
    if (id === null) return null;
    if (!recipeCache.has(id)) recipeCache.set(id, getRecipe(db, id));
    return recipeCache.get(id) ?? null;
  };

  const days: EaDayInput[] = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(from, i);
    return {
      date,
      logged: logs
        .filter((l) => l.date === date)
        .map((l) => {
          const snap = l.snapshot as Snapshot;
          const r = snap.macros === undefined ? recipe(l.recipeId) : null; // anciens logs sans snapshot
          return {
            kind: logKeyKind(l.slot) as IntakeKindForEa,
            status: l.status as LogStatus,
            macros: snap.macros ?? r?.macros_athlete ?? null,
            starch: (snap.starchType ?? r?.lego.starch_options[0] ?? (snap.starch ? "riz_basmati" : null)) as Starch | null,
            // Poids réellement pesé (figé au moment du tap) ; anciens journaux : la dose seule.
            starchCookedG: snap.starch?.portionG ?? snap.starch?.value ?? 0,
            oilG: snap.oilG ?? 0,
            ...(snap.offPlan ? { offPlan: snap.offPlan } : {}),
            ...(snap.addedKcal ? { addedKcal: snap.addedKcal } : {}),
            effort:
              (["tampon", "tampon_seance", "shaker"] as string[]).includes(logKeyKind(l.slot)) && snap.protein
                ? { protein_g: snap.protein.value, carbs_g: snap.carbsG ?? 0 }
                : null,
          };
        }),
      fueling: estimatedFueling(done.filter((w) => w.date === date), isOfficeDay(db, date) && commuteFor(db, date).mode === "velotaf"),
      exercise: acts.filter((a) => a.date === date).map((a) => ({ kcal: a.kcalActive, durationMin: a.durationMin, discipline: a.discipline, title: a.title })),
    };
  });
  return eaTrend(days, end, getSetting(db, "athlete_ffm_kg"));
}
