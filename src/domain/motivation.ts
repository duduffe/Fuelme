import type { DayPlan } from "./dayPlan";
import { fromMinutes, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";

/**
 * Motivation : mantras, séries de réussites et rappels de séance. Tout est déterministe :
 * les mantras viennent d'une liste écrite à la main (et de ceux de l'Athlète), choisis par la date.
 */

export type MantraTheme = "travail" | "seance" | "poids" | "nutrition" | "recuperation" | "ironman";
export type MantraMoment = "matin" | "seance" | "soir";

export interface Mantra {
  theme: MantraTheme | "perso";
  text: string;
}

/**
 * Mantras fournis. Ceux du thème « poids » parlent de régularité et d'entraînement bien nourri,
 * jamais de restriction : sous-manger dégrade la disponibilité énergétique (priorité n° 1).
 */
export const MANTRAS: readonly Mantra[] = [
  { theme: "travail", text: "Mon travail me permet de m'entraîner pour un Ironman." },
  { theme: "travail", text: "Ce boulot finance mon vélo, ma piscine et mon dossard." },
  { theme: "travail", text: "Le travail paie les factures, l'entraînement paie mes rêves." },
  { theme: "travail", text: "Je profite de l'avantage : un salaire, des horaires, et un Ironman au bout." },
  { theme: "travail", text: "Chaque réunion pénible me rapproche de ma séance du jour." },
  { theme: "travail", text: "Je laisse le boulot au bureau et je garde mon énergie pour moi." },
  { theme: "travail", text: "Le bureau me soûle ? Tant mieux : la séance de ce soir sera ma soupape." },
  { theme: "travail", text: "Je ne travaille pas pour ce poste, je travaille pour ma ligne d'arrivée." },
  { theme: "travail", text: "Avec le vélotaf, même mon trajet travaille pour mon Ironman." },
  { theme: "travail", text: "Huit heures pour eux, une heure pour moi : c'est celle-là qui compte." },

  { theme: "seance", text: "Je n'ai jamais regretté une séance faite." },
  { theme: "seance", text: "Dix minutes : je commence, et je décide après." },
  { theme: "seance", text: "La motivation vient en mouvement, pas avant." },
  { theme: "seance", text: "Je n'ai pas besoin d'avoir envie, j'ai besoin d'y aller." },
  { theme: "seance", text: "Une séance moyenne faite vaut mieux qu'une séance parfaite zappée." },
  { theme: "seance", text: "Fatiguée du bureau n'est pas fatiguée du corps : mes jambes, elles, sont fraîches." },
  { theme: "seance", text: "Je suis une athlète qui s'entraîne, même les jours sans." },
  { theme: "seance", text: "La séance d'aujourd'hui me portera au 30e kilomètre du marathon." },
  { theme: "seance", text: "Le plus dur, c'est d'enfiler les chaussures. Après, ça roule." },
  { theme: "seance", text: "Ma journée de boulot se termine, ma journée à moi commence." },

  { theme: "poids", text: "Chaque séance tenue me rapproche de mon poids de forme." },
  { theme: "poids", text: "Mon corps change avec les séances que je fais, pas avec les repas que je saute." },
  { theme: "poids", text: "La régularité affine, la privation freine." },
  { theme: "poids", text: "Je ne perds pas du poids, je construis une athlète." },
  { theme: "poids", text: "Bien nourrie, je brûle mieux : je prends mes 40 g, puis je fonce." },
  { theme: "poids", text: "Je m'entraîne pour le corps que je veux emmener sur la ligne de départ." },
  { theme: "poids", text: "Le muscle que je garde aujourd'hui est mon meilleur allié pour m'affiner." },
  { theme: "poids", text: "Une séance de plus cette semaine pèse plus lourd que la balance de ce matin." },

  { theme: "nutrition", text: "Je mange pour m'entraîner, pas l'inverse." },
  { theme: "nutrition", text: "40 g de protéines, 4 fois par jour : je construis du muscle, pas des excuses." },
  { theme: "nutrition", text: "Bien nourrie, je progresse ; sous-alimentée, je stagne." },
  { theme: "nutrition", text: "Mon assiette est ma première séance de récupération." },
  { theme: "nutrition", text: "Les glucides autour de la séance sont du carburant, pas une faute." },
  { theme: "nutrition", text: "Je valide mes prises comme je valide mes séances." },
  { theme: "nutrition", text: "Manger assez aujourd'hui, c'est m'entraîner mieux demain." },
  { theme: "nutrition", text: "Chaque prise à 40 g est un message à mes muscles : on garde tout." },

  { theme: "recuperation", text: "Le repos fait partie du plan : c'est là que je deviens plus forte." },
  { theme: "recuperation", text: "Dormir, c'est s'entraîner sans transpirer." },
  { theme: "recuperation", text: "Un jour vert bien tenu prépare un jour rouge réussi." },
  { theme: "recuperation", text: "Je récupère aussi sérieusement que je m'entraîne." },

  { theme: "ironman", text: "Un Ironman se construit un jour ordinaire après l'autre." },
  { theme: "ironman", text: "3,8 km, 180 km, 42 km : chaque petite séance en fait partie." },
  { theme: "ironman", text: "La ligne d'arrivée se gagne les soirs de semaine, pas le jour de la course." },
  { theme: "ironman", text: "Je suis en train de devenir une Ironman." },
  { theme: "ironman", text: "Personne ne fera ces kilomètres à ma place, et c'est très bien comme ça." },
];

export interface MantraContext {
  isOfficeDay: boolean;
  /** Au moins une séance (cardio ou musculation) prévue ce jour. */
  hasSession: boolean;
}

/** Thèmes adaptés au moment, dans l'ordre de rotation. */
export function mantraThemes(moment: MantraMoment, ctx: MantraContext): MantraTheme[] {
  if (moment === "seance") return ctx.isOfficeDay ? ["seance", "poids", "travail"] : ["seance", "poids", "ironman"];
  if (moment === "soir") return ctx.hasSession ? ["nutrition", "recuperation"] : ["recuperation", "nutrition"];
  if (ctx.isOfficeDay) return ["travail", "ironman", "travail", "nutrition"];
  return ctx.hasSession ? ["ironman", "nutrition", "seance"] : ["recuperation", "ironman", "nutrition"];
}

const dayNumber = (date: IsoDate) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** Nettoie les mantras personnels : une ligne = un mantra, sans doublon, 200 caractères et 40 mantras au plus. */
export function parseCustomMantras(raw: string): string[] {
  const seen = new Set<string>();
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim().slice(0, 200))
    .filter((l) => l.length >= 3 && !seen.has(l.toLowerCase()) && !!seen.add(l.toLowerCase()))
    .slice(0, 40);
}

/**
 * Mantra du moment : même date + même moment → même mantra (rejouable, testable).
 * Les mantras personnels de l'Athlète passent un jour sur deux le matin et avant les séances.
 */
export function pickMantra(date: IsoDate, moment: MantraMoment, ctx: MantraContext, custom: readonly string[] = []): Mantra {
  const n = dayNumber(date);
  if (custom.length > 0 && moment !== "soir" && n % 2 === 0) return { theme: "perso", text: custom[Math.floor(n / 2) % custom.length]! };
  const themes = mantraThemes(moment, ctx);
  const theme = themes[n % themes.length]!;
  const pool = MANTRAS.filter((m) => m.theme === theme);
  return pool[Math.floor(n / themes.length) % pool.length]!;
}

// ---------------------------------------------------------------------------------------------
// Séries de réussites
// ---------------------------------------------------------------------------------------------

/** Une journée vue par les séries (jours passés + aujourd'hui en dernier). */
export interface StreakDay {
  date: IsoDate;
  /** Prises principales validées en suivant le plan (0 à 4 ; « Hors-plan » ne compte pas). */
  mealsOnPlan: number;
  /** Séances cardio / musculation prévues ou réalisées ce jour (hors vélotaf et mouvement). */
  sessionsPlanned: number;
  sessionsDone: number;
  /** Mouvement du jour fait (ou couvert par une séance). */
  movementDone: boolean;
}

export type StreakId = "prises" | "seances" | "mouvement";

export interface Streak {
  id: StreakId;
  label: string;
  /** Série en cours (jours pour les prises et le mouvement, séances pour les séances). */
  current: number;
  unit: "jour" | "séance";
  /** Meilleure série sur la période fournie. */
  best: number;
  /** La réussite du jour est déjà acquise. */
  todayDone: boolean;
  /** Palier atteint aujourd'hui (3, 5, 7, 10…), sinon `null`. */
  milestone: number | null;
}

export const STREAK_MEALS_PER_DAY = 4;
export const STREAK_MILESTONES: readonly number[] = [3, 5, 7, 10, 14, 21, 30, 50, 75, 100];

type Outcome = { gain: number; state: "ok" | "raté" | "neutre" };

/**
 * Séries de réussites. Un jour passé raté remet la série à zéro ; aujourd'hui ne casse jamais la
 * série tant que la journée n'est pas finie (il l'allonge seulement une fois la réussite acquise).
 * - Prises : les 4 prises principales validées en suivant le plan.
 * - Séances : toutes les séances prévues du jour réalisées (aucune zappée ni manquée) ; un jour
 *   sans séance est neutre (il ne casse rien et ne compte pas). Compté en séances.
 * - Mouvement : mouvement du jour fait ou couvert.
 */
export function computeStreaks(days: readonly StreakDay[], today: IsoDate): Streak[] {
  const defs: { id: StreakId; label: string; unit: Streak["unit"]; outcome: (d: StreakDay) => Outcome }[] = [
    { id: "prises", label: "4 prises à 40 g", unit: "jour", outcome: (d) => ({ gain: 1, state: d.mealsOnPlan >= STREAK_MEALS_PER_DAY ? "ok" : "raté" }) },
    {
      id: "seances", label: "Séances faites", unit: "séance",
      outcome: (d) => (d.sessionsPlanned === 0 ? { gain: 0, state: "neutre" } : { gain: d.sessionsDone, state: d.sessionsDone >= d.sessionsPlanned ? "ok" : "raté" }),
    },
    { id: "mouvement", label: "Mouvement du jour", unit: "jour", outcome: (d) => ({ gain: 1, state: d.movementDone ? "ok" : "raté" }) },
  ];
  const sorted = [...days].filter((d) => d.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  return defs.map(({ id, label, unit, outcome }) => {
    let run = 0;
    let best = 0;
    let todayDone = false;
    let gainedToday = 0;
    for (const d of sorted) {
      const o = outcome(d);
      if (d.date === today) {
        // Journée en cours : on ajoute ce qui est acquis, on ne casse rien.
        todayDone = o.state === "ok";
        gainedToday = o.state === "ok" ? o.gain : unit === "séance" ? d.sessionsDone : 0;
        run += gainedToday;
      } else if (o.state === "ok") run += o.gain;
      else if (o.state === "raté") run = 0;
      best = Math.max(best, run);
    }
    const milestone = gainedToday > 0 ? STREAK_MILESTONES.find((m) => run >= m && run - gainedToday < m) ?? null : null;
    return { id, label, current: run, unit, best, todayDone, milestone };
  });
}

/** « 5 jours », « 1 séance »… */
export const streakCount = (s: Pick<Streak, "current" | "unit">) => `${s.current} ${s.unit}${s.current > 1 ? "s" : ""}`;

/** Ligne de résumé des séries en cours (≥ 2), pour les messages. `null` si aucune. */
export function streakLine(streaks: readonly Streak[]): string | null {
  const on = streaks.filter((s) => s.current >= 2);
  return on.length ? on.map((s) => `${s.label} : ${streakCount(s)}`).join(" · ") : null;
}

/** Félicitations pour les paliers atteints aujourd'hui. */
export function milestoneLines(streaks: readonly Streak[]): string[] {
  return streaks.filter((s) => s.milestone !== null).map((s) => `${s.label} : ${s.milestone} ${s.unit}s d'affilée !`);
}

// ---------------------------------------------------------------------------------------------
// Rappels de séance
// ---------------------------------------------------------------------------------------------

export interface SessionReminder {
  workoutId: string;
  title: string;
  start: HHMM;
  /** Heure d'envoi : début − délai, jamais avant 00:00. */
  due: HHMM;
  durationMin: number;
  /** Heure réelle connue (sinon créneau Matin / Midi / Soir estimé). */
  timed: boolean;
  leadMin: number;
}

/** Rappels des séances encore à faire (cardio et musculation ; ni vélotaf, ni mouvement, ni séance zappée ou réalisée). */
export function sessionReminders(plan: Pick<DayPlan, "sessions">, leadMin: number): SessionReminder[] {
  if (leadMin <= 0) return [];
  return plan.sessions
    .filter((e) => (e.category === "cardio" || e.category === "strength") && e.workout.status === "planned")
    .map((e) => ({
      workoutId: String(e.workout.id),
      title: e.workout.title,
      start: e.start,
      due: fromMinutes(Math.max(0, toMinutes(e.start) - leadMin)),
      durationMin: e.workout.durationMin,
      timed: e.workout.startTime !== null,
      leadMin,
    }));
}

/** Rappels à envoyer maintenant : échus, séance pas encore commencée, pas déjà envoyés. */
export function remindersToSend(reminders: readonly SessionReminder[], date: IsoDate, now: LocalNow, sent: ReadonlySet<string>): SessionReminder[] {
  if (now.date !== date) return [];
  const t = toMinutes(now.time);
  return reminders.filter((r) => !sent.has(r.workoutId) && t >= toMinutes(r.due) && t < toMinutes(r.start));
}
