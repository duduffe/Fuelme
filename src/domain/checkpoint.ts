import { BODY_TREND, retentionRecent, waistTrend, weightTrend, type BodyMeasure } from "./bodyTrend";
import type { GoalSetting } from "./goal";
import { addDays, type IsoDate } from "./time";

/**
 * Point des 4 semaines (validé par l'Athlète le 17 décembre 2026) : en phase « m'affiner », si le poids moyen et le
 * tour de taille stagnent sur 4 semaines, c'est que la dépense estimée est trop haute. L'appli demande alors comment
 * l'Athlète se sent ; si tout va bien, elle creuse le déficit d'un cran (féculents des jours Verts et de musculation).
 * Jamais automatique sans réponse, jamais plus de 2 crans, jamais sous 30 kcal/kg de masse maigre. Pas un avis médical.
 */
export const CHECKPOINT = {
  everyDays: 28,
  /** Perte suffisante : au moins 0,25 % du poids par semaine sur 4 semaines… */
  minLossPctPerWeek: 0.25,
  /** … ou au moins 1 cm de tour de taille en moins en 4 semaines environ. */
  waistDropCm: 1,
  /** Tour de taille pris en compte s'il a été mesuré dans les 10 derniers jours. */
  waistFreshDays: 10,
  maxSteps: 2,
  /** Un cran : −40 g de féculents cuits par repas Lego (≈ 22 g de glucides, environ 100 kcal par jour). */
  stepStarchPerMealG: 40,
  /** Jamais moins de 60 g de féculents cuits par repas. */
  minStarchPerMealG: 60,
  /** Plancher d'énergie : 32 kcal/kg, abaissé de 1 par cran (jamais sous 30). */
  floorPerStep: 1,
  /** Signaux de récupération dégradés : on repose la question une semaine plus tard. */
  retryDays: 7,
  /** Fatigue, faim ou séances difficiles : une semaine d'entretien. */
  maintenanceDays: 7,
  /** Perte trop rapide (plus de 0,5 % par semaine) : un cran se retire, au plus une fois toutes les 2 semaines. */
  autoRemoveEveryDays: 14,
  maxLossPctPerWeek: 0.5,
} as const;

export type CheckpointOutcome = "cran" | "plafond" | "garde_fou" | "entretien";

export interface CheckpointState {
  /** Crans de déficit en plus (0 à 2). */
  steps: number;
  /** Prochain point possible à partir de cette date (`null` : 4 semaines après le début de la phase). */
  nextFrom: IsoDate | null;
  /** Semaine d'entretien décidée au dernier point : pas de déficit jusqu'à cette date incluse. */
  pauseUntil: IsoDate | null;
  last: { date: IsoDate; outcome: CheckpointOutcome } | null;
  /** Dernier retrait automatique d'un cran (perte trop rapide). */
  autoRemovedOn: IsoDate | null;
  /** Historique des crans (date d'effet), pour ne pas réécrire les jours passés. */
  log: { date: IsoDate; steps: number }[];
}

/** Crans en vigueur un jour donné (un cran décidé un jour s'applique le lendemain). */
export function stepsOn(state: CheckpointState, date: IsoDate): number {
  return [...state.log].reverse().find((e) => e.date <= date)?.steps ?? 0;
}
const withSteps = (state: CheckpointState, steps: number, from: IsoDate): CheckpointState => ({
  ...state,
  steps,
  log: [...state.log.filter((e) => e.date < from), { date: from, steps }],
});

export const CHECKPOINT_INITIAL: CheckpointState = { steps: 0, nextFrom: null, pauseUntil: null, last: null, autoRemovedOn: null, log: [] };

export interface Progress {
  /** `retention` : mesures récentes en rétention d'eau (autour des règles), le point est reporté. */
  status: "perte" | "stagnation" | "donnees_insuffisantes" | "retention";
  /** Évolution du poids moyen sur 7 jours par rapport à il y a 4 semaines, en % par semaine (négatif = perte). */
  weightPctPerWeek: number | null;
  /** Écart du tour de taille avec la mesure d'il y a 4 semaines environ (cm). */
  waistDeltaCm: number | null;
}

/** Tendance réelle sur 4 semaines : poids moyen sur 7 jours et tour de taille. */
export function fourWeekProgress(measures: readonly BodyMeasure[], date: IsoDate): Progress {
  const now = weightTrend(measures, date);
  const then = weightTrend(measures, addDays(date, -CHECKPOINT.everyDays));
  const weightPctPerWeek = now && then ? Math.round((((now.averageKg - then.averageKg) / then.averageKg) * 100 / 4) * 100) / 100 : null;
  const w = waistTrend(measures, date);
  const waistDeltaCm = w && w.deltaCm !== null && w.lastDate >= addDays(date, -CHECKPOINT.waistFreshDays) ? w.deltaCm : null;
  // Rétention d'eau en cours et aucune comparaison « propre » possible : on ne conclut rien (ni perte ni stagnation).
  if (weightPctPerWeek === null && waistDeltaCm === null && retentionRecent(measures, date)) return { status: "retention", weightPctPerWeek, waistDeltaCm };
  if (weightPctPerWeek === null && waistDeltaCm === null) return { status: "donnees_insuffisantes", weightPctPerWeek, waistDeltaCm };
  const losing = (weightPctPerWeek !== null && weightPctPerWeek <= -CHECKPOINT.minLossPctPerWeek) || (waistDeltaCm !== null && waistDeltaCm <= -CHECKPOINT.waistDropCm);
  return { status: losing ? "perte" : "stagnation", weightPctPerWeek, waistDeltaCm };
}

export interface CheckpointView {
  /** Les trois questions sont à poser aujourd'hui. */
  due: boolean;
  /** Le point est possible à cette date (4 semaines écoulées), quelle que soit la tendance. */
  open: boolean;
  progress: Progress;
  nextFrom: IsoDate;
}

/** Faut-il poser les questions ? Seulement en phase « m'affiner », 4 semaines après le début ou le dernier point, et en cas de stagnation. */
export function checkpointView(a: { setting: GoalSetting; state: CheckpointState; measures: readonly BodyMeasure[]; date: IsoDate }): CheckpointView {
  const first = addDays(a.setting.since, CHECKPOINT.everyDays);
  const nextFrom = a.state.nextFrom && a.state.nextFrom > first ? a.state.nextFrom : first;
  const progress = fourWeekProgress(a.measures, a.date);
  const open = a.setting.mode === "affiner" && a.date >= nextFrom && !(a.state.pauseUntil && a.date <= a.state.pauseUntil);
  return { due: open && progress.status === "stagnation", open, progress, nextFrom };
}

export interface CheckpointAnswers {
  /** Faim marquée entre les repas. */
  hungry: boolean;
  /** Fatigue ou sensation de faiblesse. */
  tired: boolean;
  /** Les séances se passent bien (forces, allures habituelles). */
  sessionsOk: boolean;
}

export interface CheckpointSignals {
  /** Garde-fou récupération déclenché (sommeil, variabilité cardiaque, fréquence de repos). */
  recoveryTriggered: boolean;
  /** Énergie disponible basse sur 7 jours. */
  energyLow: boolean;
}

export const OUTCOME_TEXT: Record<CheckpointOutcome, string> = {
  cran: "Tout va bien et tu stagnes : le déficit se creuse d'un cran à partir de demain (40 g de féculents en moins par repas les Jours Verts et de musculation, environ 100 kcal par jour).",
  plafond: "Tu es déjà à 2 crans, le maximum : rien ne change. Si la stagnation dure, parles-en à un professionnel de santé.",
  garde_fou: "Tu te sens bien, mais ton sommeil, ton cœur ou ton énergie disponible signalent de la fatigue : pas de cran, on refait le point dans une semaine.",
  entretien: "Faim, fatigue ou séances difficiles : pas de cran. Une semaine d'entretien (sans déficit) commence aujourd'hui.",
};

/** Décision du point à partir des réponses : la fatigue passe avant tout, puis les signaux mesurés, puis le plafond. */
export function decideCheckpoint(state: CheckpointState, answers: CheckpointAnswers, signals: CheckpointSignals, date: IsoDate): { outcome: CheckpointOutcome; state: CheckpointState } {
  const base = { ...state, last: null as CheckpointState["last"] };
  const done = (outcome: CheckpointOutcome, patch: Partial<CheckpointState>) => ({ outcome, state: { ...base, ...patch, last: { date, outcome } } });
  if (answers.hungry || answers.tired || !answers.sessionsOk) {
    const until = addDays(date, CHECKPOINT.maintenanceDays - 1);
    return done("entretien", { pauseUntil: until, nextFrom: addDays(until, CHECKPOINT.everyDays) });
  }
  if (signals.recoveryTriggered || signals.energyLow) return done("garde_fou", { nextFrom: addDays(date, CHECKPOINT.retryDays) });
  if (state.steps >= CHECKPOINT.maxSteps) return done("plafond", { nextFrom: addDays(date, CHECKPOINT.everyDays) });
  return done("cran", { ...withSteps(base, state.steps + 1, addDays(date, 1)), nextFrom: addDays(date, CHECKPOINT.everyDays) });
}

/** Perte plus rapide que 0,5 % par semaine (`lossPctPerWeek`) avec un cran actif : un cran se retire (au plus un toutes les 2 semaines). */
export function autoRemoveStep(state: CheckpointState, lossPctPerWeek: number | null, date: IsoDate): CheckpointState | null {
  if (state.steps <= 0 || lossPctPerWeek === null || lossPctPerWeek >= -CHECKPOINT.maxLossPctPerWeek) return null;
  if (state.autoRemovedOn && date < addDays(state.autoRemovedOn, CHECKPOINT.autoRemoveEveryDays)) return null;
  return { ...withSteps(state, state.steps - 1, addDays(date, 1)), autoRemovedOn: date };
}

/** Retrait manuel d'un cran. */
export const removeStep = (state: CheckpointState, date: IsoDate): CheckpointState => (state.steps <= 0 ? state : withSteps(state, state.steps - 1, addDays(date, 1)));

/** Féculents retirés par repas Lego pour `steps` crans, sans descendre sous 60 g. */
export function stepCutG(starchG: number, steps: number): number {
  const s = Math.max(0, Math.min(CHECKPOINT.maxSteps, Math.floor(steps)));
  return Math.max(0, Math.min(s * CHECKPOINT.stepStarchPerMealG, starchG - CHECKPOINT.minStarchPerMealG));
}

const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${String(Math.abs(n)).replace(".", ",")} %`;

/** Lignes de la carte Suivi et du bilan du dimanche. */
export function checkpointLines(view: CheckpointView, state: CheckpointState): string[] {
  const lines: string[] = [];
  if (state.steps > 0) lines.push(`Déficit creusé de ${state.steps} cran${state.steps > 1 ? "s" : ""} (${state.steps * CHECKPOINT.stepStarchPerMealG} g de féculents en moins par repas, Jours Verts et de musculation)`);
  if (!view.open) return lines;
  const p = view.progress;
  if (p.status === "retention")
    lines.push(`Point des 4 semaines reporté : rétention d'eau autour des règles. Il reprendra avec ${BODY_TREND.minWeighIns} pesées hors rétention`);
  else if (p.status === "donnees_insuffisantes")
    lines.push(`Point des 4 semaines : pas assez de mesures (au moins ${BODY_TREND.minWeighIns} pesées par semaine, ou le tour de taille chaque semaine)`);
  else if (p.status === "perte")
    lines.push(`Point des 4 semaines : tu perds${p.weightPctPerWeek !== null ? ` (${pct(p.weightPctPerWeek)} par semaine)` : ""}, on ne change rien`);
  else lines.push(`Point des 4 semaines : stagnation${p.weightPctPerWeek !== null ? ` (${pct(p.weightPctPerWeek)} par semaine)` : ""}. Trois questions t'attendent sur la carte Suivi`);
  return lines;
}
