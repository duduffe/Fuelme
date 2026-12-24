import { EA_RULES, PROTEIN } from "./constants";
import type { EaStatus } from "./ea";
import type { IsoDate } from "./time";
import { goalCount, type WeekGoal, type WeekGoalId } from "./weekGoals";

/** Bilan du dimanche (Telegram, avant le batch) : jours CLOS de la semaine seulement. */
export interface SummaryDay {
  date: IsoDate;
  /** Au moins un repas noté, à la main ou par « Journée suivie ». */
  noted: boolean;
  /** Protéines des plats validés (macros figées × portion), hors protéines d'effort. */
  mealProteinG: number;
  /** Le plan du jour (recalculé) prévoyait une fenêtre post-effort (shaker ou repas post-effort). */
  postEffortPlanned: boolean;
  /** Toutes les prises post-effort prévues ont été validées. */
  postEffortHeld: boolean;
}

export interface WeeklySummary {
  days: number;
  /** Jours sans aucun repas noté : « Journée suivie » oublié. */
  forgottenDays: number;
  proteinDays: number;
  postEffortDays: number;
  postEffortHeldDays: number;
  /** Objectifs de la semaine, sur les mêmes jours. */
  goals: WeekGoal[];
  ea: { status: EaStatus; average: number | null; previousAverage: number | null };
  /** Que des jours de vacances : rien à évaluer. */
  vacation?: boolean;
}

export function weeklySummary(days: readonly SummaryDay[], ea: WeeklySummary["ea"], goals: WeekGoal[] = []): WeeklySummary {
  return {
    days: days.length,
    forgottenDays: days.filter((d) => !d.noted).length,
    proteinDays: days.filter((d) => d.mealProteinG >= PROTEIN.dayHeldFromG).length,
    postEffortDays: days.filter((d) => d.postEffortPlanned).length,
    postEffortHeldDays: days.filter((d) => d.postEffortPlanned && d.postEffortHeld).length,
    goals,
    ea,
  };
}

const EA_TEXT: Record<EaStatus, string> = {
  basse: `basse (< ${EA_RULES.lowBelow})`,
  moderee: "modérée",
  optimale: "optimale",
  insuffisant: "pas assez de jours validés",
};

export interface WeekReview {
  /** Ce qui est réussi, toujours en premier. */
  wins: string[];
  /** Une seule chose à ajuster, `null` si tout va bien. */
  adjust: string | null;
  /** Repère d'énergie disponible (tendance sur 7 jours). */
  energy: string;
}

/** Protéines réussies à partir de 5 jours sur 7, en proportion des jours terminés. */
const mostDays = (n: number, days: number) => days > 0 && n / days >= 5 / 7;

/**
 * Bilan de la semaine, nourriture et poids seulement : d'abord les réussites, puis **une seule** chose à ajuster, la
 * plus utile. L'énergie disponible basse passe avant tout (santé), puis les protéines, les journées complètes, la
 * prise après la séance et les pesées.
 */
export function weekReview(s: WeeklySummary): WeekReview {
  const goal = (id: WeekGoalId) => s.goals.find((g) => g.id === id);
  const wins = s.goals.filter((g) => g.reached && g.done > 0).map((g) => `${g.label} : objectif atteint (${goalCount(g)})`);
  if (mostDays(s.proteinDays, s.days)) wins.push(`Protéines au rendez-vous (${PROTEIN.dayHeldFromG} g ou plus) : ${s.proteinDays}/${s.days} jours`);
  if (s.postEffortDays > 0 && s.postEffortHeldDays === s.postEffortDays) wins.push(`Prise après la séance : ${s.postEffortHeldDays}/${s.postEffortDays} jours`);
  // Rien d'atteint : on montre quand même ce qui a été fait.
  if (wins.length === 0) wins.push(...s.goals.filter((g) => g.done > 0).map((g) => `${g.label} : ${goalCount(g)}`));
  if (s.vacation) wins.splice(0, wins.length, "Vacances : rien à cocher, rien à rattraper");
  if (wins.length === 0) wins.push("Semaine sans suivi : on repart de zéro, sans rien rattraper");

  const complete = goal("completeDays");
  const weighIns = goal("weighIns");
  const adjust = s.vacation
    ? null
    : s.ea.status === "basse"
      ? "Énergie disponible basse : mange davantage autour de tes séances, c'est la priorité"
      : s.days > 0 && s.proteinDays / s.days < 4 / 7
        ? // Soirs oubliés : ce sont eux qui manquent au compte, pas les protéines.
          (s.proteinDays + s.forgottenDays) / s.days >= 4 / 7
          ? `Touche « Journée suivie » chaque soir : ${s.forgottenDays === 1 ? "1 soir oublié" : `${s.forgottenDays} soirs oubliés`} cette semaine`
          : "Protéines : mange la portion prévue à chaque repas, en commençant par le petit-déjeuner"
        : complete && !complete.reached
          ? `Journées à 4 prises : ${goalCount(complete)}. Une de plus suffit pour progresser`
          : s.postEffortHeldDays < s.postEffortDays
            ? `Prise après la séance : ${s.postEffortHeldDays}/${s.postEffortDays} jours. Prépare ton shaker avant de partir`
            : weighIns && !weighIns.reached
              ? `Pesées : ${goalCount(weighIns)}. Il en faut 3 par semaine pour une moyenne fiable`
              : null;

  const trend =
    s.ea.average !== null && s.ea.previousAverage !== null
      ? ` (${s.ea.average - s.ea.previousAverage >= 0 ? "+" : ""}${(s.ea.average - s.ea.previousAverage).toFixed(1)} vs semaine précédente)`
      : "";
  return {
    wins,
    adjust,
    energy: `Énergie disponible sur 7 jours : ${EA_TEXT[s.ea.status]}${s.ea.average !== null ? `, ${s.ea.average} kcal par kg de masse maigre` : ""}${trend}`,
  };
}

export const menuReadyLine = (ready: boolean | "vacances") => (ready === "vacances" ? "Semaine prochaine : vacances, pas de menu à préparer 🏖" : ready ? "Menu de la semaine prochaine : prêt ✅" : "Menu de la semaine prochaine : à générer avant le batch");
