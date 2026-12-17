import { addDays, type IsoDate } from "./time";

export const LUTEAL_RULES = {
  /** « Forcer actif » revient seul à Auto après 14 jours (durée d'une phase lutéale). */
  forcedOnMaxDays: 14,
  bufferExtraCarbsG: 10,
  bufferMaxCarbsG: 40,
  /** +5 g au shaker seulement si la dose réglée est < 40 g ; plafond 40 g. */
  shakerExtraG: 5,
  shakerMaxG: 40,
  sodiumMgPerL: [700, 1000] as const,
  hydration: "Phase lutéale : +500 ml d'eau avec électrolytes autour de la séance",
} as const;

export type LutealMode = "auto" | "on" | "off";

export interface LutealState {
  active: boolean;
  source: "manuel" | "intervals" | null;
  /** Mode effectif (« on » expiré → « auto »). */
  mode: LutealMode;
}

/**
 * Jours de rétention d'eau probables « autour des règles » : phase lutéale ou règles (intervals.icu : LUTEAL, PERIOD).
 * Sert seulement à précocher la case « Rétention d'eau » du suivi ; l'Athlète garde la main.
 */
export const isRetentionPhase = (v: string | null | undefined): boolean => !!v && /luteal|period|menstr|r[eè]gles/i.test(v);

const isLuteal = (v: string | null | undefined) => !!v && /luteal|luteale/i.test(v);

/**
 * Phase lutéale du jour : bascule manuelle (prioritaire) puis intervals.icu (phase réelle, puis
 * prédite). « Forcer actif » expire après 14 jours (retour à Auto).
 */
export function lutealState(input: {
  date: IsoDate;
  mode: LutealMode;
  forcedAt: IsoDate | null;
  phase: string | null | undefined;
  predicted: string | null | undefined;
}): LutealState {
  let mode = input.mode;
  if (mode === "on" && (!input.forcedAt || input.date >= addDays(input.forcedAt, LUTEAL_RULES.forcedOnMaxDays))) mode = "auto";
  if (mode === "on") return { active: true, source: "manuel", mode };
  if (mode === "off") return { active: false, source: "manuel", mode };
  const phase = input.phase || input.predicted;
  return { active: isLuteal(phase), source: isLuteal(phase) ? "intervals" : null, mode };
}
