import { addDays, type IsoDate } from "./time";

/**
 * « Faim et énergie » (Athlète, 22 décembre 2026) : une question par jour, une touche. Elle sert à repérer un déficit
 * trop dur : 3 réponses difficiles en 7 jours mettent le déficit en pause une semaine, dès le lendemain.
 */
export const FEELINGS = ["ok", "faim", "fatigue", "les_deux"] as const;
export type Feeling = (typeof FEELINGS)[number];
export const FEELING_LABEL: Record<Feeling, string> = { ok: "👌 Ça va", faim: "🍽 Faim", fatigue: "🥱 À plat", les_deux: "😮‍💨 Les deux" };

export const FEELING_RULES = { windowDays: 7, badDays: 3, pauseDays: 7 } as const;

export interface FeelingDay {
  date: IsoDate;
  feeling: Feeling;
}

const isBad = (f: FeelingDay) => f.feeling !== "ok";
/** Réponses difficiles sur les 7 jours qui finissent à `date` (inclus). */
export const badDays = (answers: readonly FeelingDay[], date: IsoDate): number =>
  answers.filter((f) => isBad(f) && f.date <= date && f.date > addDays(date, -FEELING_RULES.windowDays)).length;

/** Dernier jour de la pause du déficit déclenchée par les réponses données avant `date`, `null` sans pause ce jour-là. */
export function feelingPauseUntil(answers: readonly FeelingDay[], date: IsoDate): IsoDate | null {
  const triggers = answers.filter((f) => isBad(f) && f.date < date && addDays(f.date, FEELING_RULES.pauseDays) >= date && badDays(answers, f.date) >= FEELING_RULES.badDays);
  const last = triggers.map((f) => f.date).sort().at(-1);
  return last ? addDays(last, FEELING_RULES.pauseDays) : null;
}

const ddmm = (d: IsoDate) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Réponse à l'Athlète : un conseil simple, et ce que l'appli change. `deficit` : la phase « m'affiner » est réglée. */
export function feelingAdvice(answers: readonly FeelingDay[], date: IsoDate, deficit: boolean): string[] {
  const today = answers.find((f) => f.date === date);
  if (!today) return [];
  if (today.feeling === "ok") return ["Parfait, on continue comme ça."];
  const out = [
    today.feeling === "faim"
      ? "Mange à ta faim : une portion de protéines et des légumes en plus au prochain repas."
      : today.feeling === "fatigue"
        ? "Garde tes glucides autour des séances et couche-toi plus tôt ce soir."
        : "Mange à ta faim, garde tes glucides autour des séances et couche-toi plus tôt ce soir.",
  ];
  const bad = badDays(answers, date);
  if (bad < FEELING_RULES.badDays) return out;
  if (deficit) out.push(`${bad} jours difficiles sur 7 : ton déficit est en pause jusqu'au ${ddmm(addDays(date, FEELING_RULES.pauseDays))}.`);
  out.push("Si ça dure, parles-en à ton médecin ou à une diététicienne du sport.");
  return out;
}
