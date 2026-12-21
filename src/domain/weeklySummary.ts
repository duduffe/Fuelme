import { EA_RULES, PROTEIN } from "./constants";
import type { EaStatus } from "./ea";
import type { IsoDate } from "./time";

/** Bilan du dimanche (Telegram, avant le batch) : jours CLOS de la semaine seulement. */
export interface SummaryDay {
  date: IsoDate;
  /** Protéines des plats validés (macros figées × portion), hors protéines d'effort. */
  mealProteinG: number;
  /** Le plan du jour (recalculé) prévoyait une fenêtre post-effort (shaker ou repas post-effort). */
  postEffortPlanned: boolean;
  /** Toutes les prises post-effort prévues ont été validées. */
  postEffortHeld: boolean;
  movementDone: boolean;
  zapped: number;
}

export interface WeeklySummary {
  days: number;
  proteinDays: number;
  postEffortDays: number;
  postEffortHeldDays: number;
  movementDays: number;
  zapped: number;
  ea: { status: EaStatus; average: number | null; previousAverage: number | null };
}

export function weeklySummary(days: readonly SummaryDay[], ea: WeeklySummary["ea"]): WeeklySummary {
  return {
    days: days.length,
    proteinDays: days.filter((d) => d.mealProteinG >= PROTEIN.dayHeldFromG).length,
    postEffortDays: days.filter((d) => d.postEffortPlanned).length,
    postEffortHeldDays: days.filter((d) => d.postEffortPlanned && d.postEffortHeld).length,
    movementDays: days.filter((d) => d.movementDone).length,
    zapped: days.reduce((s, d) => s + d.zapped, 0),
    ea,
  };
}

const EA_TEXT: Record<EaStatus, string> = {
  basse: `basse (< ${EA_RULES.lowBelow})`,
  moderee: "modérée",
  optimale: "optimale",
  insuffisant: "pas assez de jours validés",
};

/** Lignes du message (texte brut, à échapper par l'appelant). */
export function weeklySummaryLines(s: WeeklySummary, nextWeekMenuReady: boolean): string[] {
  const trend =
    s.ea.average !== null && s.ea.previousAverage !== null
      ? ` (${s.ea.average - s.ea.previousAverage >= 0 ? "+" : ""}${(s.ea.average - s.ea.previousAverage).toFixed(1)} vs semaine précédente)`
      : "";
  return [
    `Protéines au rendez-vous (${PROTEIN.dayHeldFromG} g ou plus) : ${s.proteinDays}/${s.days} jours`,
    s.postEffortDays > 0 ? `Prise après la séance : ${s.postEffortHeldDays}/${s.postEffortDays} jours` : "Aucune prise après séance prévue",
    `Mouvement : ${s.movementDays}/${s.days} jours`,
    `Énergie disponible sur 7 jours : ${EA_TEXT[s.ea.status]}${s.ea.average !== null ? `, ${s.ea.average} kcal par kg de masse maigre` : ""}${trend}`,
    `Séances zappées : ${s.zapped}`,
    nextWeekMenuReady ? "Menu de la semaine prochaine : prêt ✅" : "Menu de la semaine prochaine : à générer avant le batch",
  ];
}
