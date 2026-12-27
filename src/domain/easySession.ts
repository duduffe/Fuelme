import { hasIntensity } from "./sessions";
import type { Workout } from "./types";

/**
 * Mauvaise nuit (24 décembre 2026) : la version facile d'une séance, toute prête. Une séance dure devient 20 min de
 * marche ; la musculation et l'endurance gardent leur heure, en plus court et plus doux. Rien n'est à rattraper.
 */
export const EASY = { walkMin: 20, strengthMin: 25, enduranceMin: 30 } as const;

const isHiit = (title: string) => /\bhiit\b/i.test(title);

/** La version facile ; `null` : séance déjà douce ou allégée par Velocity, compétition, ou séance qui n'est plus à faire. */
export function easySession(w: Workout): Workout | null {
  if (w.status !== "planned" || w.isRace || w.eased || w.coach?.decision === "allegee" || w.discipline === "walk") return null;
  const eased = { title: w.title, durationMin: w.durationMin };
  if (isHiit(w.title) || hasIntensity(w))
    return { ...w, title: "Marche", description: null, discipline: "walk", durationMin: EASY.walkMin, tssPlanned: null, eased };
  const min = w.discipline === "strength" ? EASY.strengthMin : EASY.enduranceMin;
  if (w.durationMin <= min) return null;
  return { ...w, description: null, durationMin: min, tssPlanned: w.tssPlanned === null ? null : Math.round((w.tssPlanned * min) / w.durationMin), eased };
}

/** « 20 min de marche à la place du HIIT », « Muscu légère, 25 min au lieu de 40 ». */
export function easyText(w: Pick<Workout, "title" | "discipline" | "durationMin" | "eased">): string {
  const was = w.eased!;
  if (w.discipline === "walk") return `${w.durationMin} min de marche à la place de « ${was.title} »`;
  if (w.discipline === "strength") return `« ${was.title} » : ${w.durationMin} min au lieu de ${was.durationMin}, charges légères, moitié des séries`;
  return `« ${was.title} » : ${w.durationMin} min tranquilles au lieu de ${was.durationMin}`;
}

/** Séance déjà allégée par Velocity : même raison, même message. */
export const COACH_EASED = "Séance allégée par Velocity : tu as mal récupéré cette nuit. Rien à rattraper.";

/** Dans la consigne de la séance : pourquoi elle est plus douce, et comment la faire. */
export function easyOrder(w: Pick<Workout, "discipline" | "eased">): string {
  if (w.discipline === "walk") return `À la place de « ${w.eased!.title} » : tu as mal récupéré cette nuit. Rien à rattraper.`;
  return `${w.discipline === "strength" ? "Version courte : charges légères, la moitié des séries." : "Version courte, sans forcer."} Tu as mal récupéré cette nuit. Rien à rattraper.`;
}
