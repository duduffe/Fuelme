import { retentionRecent, waistTrend, type BodyMeasure, type WaistTrend } from "@/domain/bodyTrend";
import type { GoalPhase } from "@/domain/goal";
import { GARMENT_FITS, nextGarmentCheck, pace, victories, weightSeries, type GarmentCheck, type GarmentFit, type Pace, type Victory, type WeightPoint } from "@/domain/progress";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { listMeasures } from "./body";
import type { CheckpointInfo } from "./checkpoint";
import { earnedRewards } from "./motivation";

/** Courbe : 12 semaines. */
export const PROGRESS_DAYS = 84;
const BEGINNING: IsoDate = "2000-01-01";

export interface ProgressView {
  series: WeightPoint[];
  pace: Pace;
  waist: WaistTrend | null;
  retention: boolean;
  victories: Victory[];
  garment: { label: string; checks: GarmentCheck[]; next: { due: boolean; on: IsoDate } };
}

export function loadProgress(db: Db, date: IsoDate, goal: GoalPhase, checkpoint: CheckpointInfo): ProgressView {
  const all: BodyMeasure[] = listMeasures(db, BEGINNING, date);
  const garment = getSetting(db, "garment");
  return {
    series: weightSeries(all, addDays(date, -(PROGRESS_DAYS - 1)), date),
    pace: pace(checkpoint.view.progress, goal.phase),
    waist: waistTrend(all, date),
    retention: retentionRecent(all, date),
    victories: victories({ measures: all, streaks: earnedRewards(db, date, 3650), garment }),
    garment: { ...garment, next: nextGarmentCheck(garment.checks, date) },
  };
}

/** Essai du vêtement repère : un seul par jour, le dernier choix gagne. */
export function saveGarmentCheck(db: Db, date: IsoDate, fit: GarmentFit): void {
  if (!GARMENT_FITS.includes(fit)) throw new Error("Essai invalide");
  const g = getSetting(db, "garment");
  setSetting(db, "garment", { ...g, checks: [...g.checks.filter((c) => c.date !== date), { date, fit }].slice(-200) });
}
