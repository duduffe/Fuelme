import { weightTrend } from "@/domain/bodyTrend";
import {
  autoRemoveStep, checkpointLines, checkpointView, decideCheckpoint, removeStep, OUTCOME_TEXT,
  type CheckpointAnswers, type CheckpointOutcome, type CheckpointState, type CheckpointView,
} from "@/domain/checkpoint";
import { seasonGoal, seasonPhaseOn } from "@/domain/season";
import type { IsoDate, LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { loadEaTrend } from "./ea";
import { recentMeasures } from "./body";

export interface CheckpointInfo {
  state: CheckpointState;
  view: CheckpointView;
  lines: string[];
}

/** Point des 4 semaines à la date donnée : état enregistré, tendance réelle, lignes à afficher. */
export function loadCheckpoint(db: Db, date: IsoDate): CheckpointInfo {
  const state = getSetting(db, "deficit_checkpoint");
  const season = getSetting(db, "season_plan");
  const raw = checkpointView({ setting: seasonGoal(season, getSetting(db, "body_goal"), date), state, measures: recentMeasures(db, date), date });
  // Fin de prépa, course et récupération : le poids stable est voulu, aucune question.
  const view = seasonPhaseOn(season, date)?.noDeficit ? { ...raw, due: false } : raw;
  return { state, view, lines: checkpointLines(view, state) };
}

/** Réponses aux trois questions : décide (cran, plafond, garde-fou ou semaine d'entretien) et enregistre. */
export function answerCheckpoint(db: Db, now: LocalNow, answers: CheckpointAnswers): { ok: true; outcome: CheckpointOutcome; text: string } | { ok: false; error: string } {
  const { state, view } = loadCheckpoint(db, now.date);
  if (!view.due) return { ok: false, error: "Pas de point à faire aujourd'hui" };
  const signals = {
    recoveryTriggered: loadDayPlan(db, now.date, now).recovery.maintenance,
    energyLow: loadEaTrend(db, now.date).status === "basse",
  };
  const res = decideCheckpoint(state, answers, signals, now.date);
  setSetting(db, "deficit_checkpoint", res.state);
  return { ok: true, outcome: res.outcome, text: OUTCOME_TEXT[res.outcome] };
}

/** Après une pesée : perte plus rapide que 0,5 % par semaine avec un cran actif → un cran se retire. */
export function autoRemoveAfterMeasure(db: Db, date: IsoDate): boolean {
  const next = autoRemoveStep(getSetting(db, "deficit_checkpoint"), weightTrend(recentMeasures(db, date), date)?.pctPerWeek ?? null, date);
  if (!next) return false;
  setSetting(db, "deficit_checkpoint", next);
  return true;
}

/** Retrait manuel d'un cran (à partir de demain). */
export function removeCheckpointStep(db: Db, date: IsoDate): boolean {
  const state = getSetting(db, "deficit_checkpoint");
  if (state.steps <= 0) return false;
  setSetting(db, "deficit_checkpoint", removeStep(state, date));
  return true;
}
