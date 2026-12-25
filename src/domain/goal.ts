import type { DayKind } from "./constants";
import { addDays, type IsoDate } from "./time";

/**
 * Objectif « m'affiner » et phase de saison (avis des nutritionnistes, validé par l'Athlète le 17 décembre 2026).
 * - « affiner » (phase calme) : déficit par type de journée (`DAY_TARGETS`), environ 1 kg par mois.
 * - « entretien » (entretien ou grosse charge) : aucun déficit volontaire, Vert +20 g de glucides, Jaune +30 g,
 *   Rouge inchangé.
 * Le déficit se met en pause tout seul dans les cas ci-dessous ; jamais de poids cible affiché, seulement une tendance.
 */
export type GoalMode = "affiner" | "entretien";

export interface GoalSetting {
  mode: GoalMode;
  /** Début de la phase « m'affiner » (lundi) : sert à placer la semaine d'entretien imposée. */
  since: IsoDate;
}

export const GOAL_RULES = {
  /** Une semaine d'entretien imposée toutes les 8 semaines (« toutes les 6 à 8 semaines ») : la 8ᵉ. */
  maintenanceEveryWeeks: 8,
  /** Compétition dans les 7 jours : pas de déficit (« avant une course »). */
  raceWithinDays: 7,
  /** Perte de poids plus rapide que 0,5 % par semaine, jugée sur 3 semaines (`lossPctPerWeek`) : pause. */
  maxLossPctPerWeek: 0.5,
  /** Entretien : glucides d'assiette en plus, et féculents par repas Lego qui les portent (× 0,28 × 2 repas). */
  maintenanceCarbs: { vert: { plateG: 20, starchPerMealG: 40 }, jaune: { plateG: 30, starchPerMealG: 50 } },
} as const;

export const GOAL_LABEL: Record<GoalMode, string> = {
  affiner: "M'affiner (phase calme)",
  entretien: "Entretien ou grosse charge",
};

export type PauseReason = "reglage" | "semaine_entretien" | "point_fatigue" | "course" | "recuperation" | "energie_basse" | "perte_rapide" | "faim_energie" | "vacances" | "saison";

export const PAUSE_TEXT: Record<PauseReason, string> = {
  reglage: "phase « entretien ou grosse charge » choisie dans les Réglages",
  semaine_entretien: "semaine d'entretien (une toutes les 8 semaines)",
  point_fatigue: "semaine d'entretien décidée au point des 4 semaines",
  course: "compétition dans les 7 jours",
  recuperation: "garde-fou récupération déclenché",
  energie_basse: "énergie disponible basse sur 7 jours",
  perte_rapide: "perte de poids plus rapide que 0,5 % par semaine, sur 3 semaines",
  faim_energie: "faim ou fatigue 3 jours sur 7",
  vacances: "vacances",
  saison: "fin de prépa, course et récupération : plus de déficit",
};

export interface GoalInput {
  setting: GoalSetting;
  date: IsoDate;
  /** Compétition (A, B ou inconnue) entre demain et J+7. */
  raceSoon?: boolean;
  /** Garde-fou récupération déclenché ce jour. */
  recoveryTriggered?: boolean;
  /** Statut de l'énergie disponible sur les 7 derniers jours clos. */
  eaStatus?: "basse" | "moderee" | "optimale" | "insuffisant" | null;
  /** Rythme de la perte sur 3 semaines, en % par semaine (négatif = perte), `null` sans assez de pesées. */
  lossPctPerWeek?: number | null;
  /** Point des 4 semaines : crans de déficit en plus (0 à 2) et semaine d'entretien décidée (jusqu'à cette date incluse). */
  deficitSteps?: number;
  checkpointPauseUntil?: IsoDate | null;
  /** « Faim et énergie » : 3 réponses difficiles en 7 jours (pause d'une semaine). */
  feelingPause?: boolean;
  /** Mode vacances ce jour-là. */
  vacation?: boolean;
  /** Plan de saison : étape sans déficit, et lancement (baisse surtout due à l'eau : pas de pause « perte trop rapide »). */
  seasonPause?: boolean;
  waterLoss?: boolean;
}

export interface GoalPhase {
  phase: GoalMode;
  /** Raisons de la pause quand la phase réglée est « affiner » mais que le jour est en entretien. */
  reasons: PauseReason[];
}

/** Rang de la semaine (0 = semaine de `since`), semaines du lundi au dimanche. */
export function weekIndex(since: IsoDate, date: IsoDate): number {
  const days = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${since}T12:00:00Z`)) / 86_400_000);
  return Math.floor(days / 7);
}

/** Phase du jour : réglage, puis pauses automatiques. */
export function goalPhase(i: GoalInput): GoalPhase {
  if (i.setting.mode === "entretien") return { phase: "entretien", reasons: ["reglage"] };
  const reasons: PauseReason[] = [];
  const w = weekIndex(i.setting.since, i.date);
  if (w >= 0 && w % GOAL_RULES.maintenanceEveryWeeks === GOAL_RULES.maintenanceEveryWeeks - 1) reasons.push("semaine_entretien");
  if (i.checkpointPauseUntil && i.date <= i.checkpointPauseUntil) reasons.push("point_fatigue");
  if (i.raceSoon) reasons.push("course");
  if (i.recoveryTriggered) reasons.push("recuperation");
  if (i.eaStatus === "basse") reasons.push("energie_basse");
  if (!i.waterLoss && i.lossPctPerWeek != null && i.lossPctPerWeek < -GOAL_RULES.maxLossPctPerWeek) reasons.push("perte_rapide");
  if (i.feelingPause) reasons.push("faim_energie");
  if (i.vacation) reasons.push("vacances");
  if (i.seasonPause) reasons.push("saison");
  return { phase: reasons.length > 0 ? "entretien" : "affiner", reasons };
}

/** Glucides d'assiette et féculents par repas à ajouter en entretien (Rouge : rien). */
export function maintenanceCarbs(kind: DayKind): { plateG: number; starchPerMealG: number } {
  if (kind === "vert") return GOAL_RULES.maintenanceCarbs.vert;
  if (kind === "jaune_force" || kind === "jaune_endurance") return GOAL_RULES.maintenanceCarbs.jaune;
  return { plateG: 0, starchPerMealG: 0 };
}

/** Prochaine semaine d'entretien imposée (lundi), à partir de `date`. */
export function nextMaintenanceWeek(since: IsoDate, date: IsoDate): IsoDate {
  const every = GOAL_RULES.maintenanceEveryWeeks;
  const w = Math.max(0, weekIndex(since, date));
  const target = w % every === every - 1 ? w : w + (every - 1 - (w % every));
  return addDays(since, target * 7);
}
