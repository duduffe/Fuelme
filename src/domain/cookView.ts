import { normalizeText } from "./text";

/** Étape de recette prête à suivre en cuisine : texte et minuteurs proposés (minutes). */
export interface CookStep {
  n: number;
  text: string;
  timers: number[];
}

const LEAD_RE = /^\s*(?:\d+\s*[.)-]|[-*•])\s*/;

/**
 * Découpe `steps_md` en étapes : une par ligne non vide, numérotation (« 1. », « 2) », « - ») retirée.
 * Une seule ligne numérotée en série (« 1. … 2. … ») est aussi découpée.
 */
export function parseSteps(md: string | null | undefined): CookStep[] {
  let lines = (md ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 1 && /(?:^|\s)2\s*[.)]\s/.test(lines[0]!)) lines = lines[0]!.split(/\s+(?=\d+\s*[.)]\s)/);
  return lines
    .map((l) => l.replace(LEAD_RE, "").trim())
    .filter(Boolean)
    .map((text, i) => ({ n: i + 1, text, timers: stepTimers(text) }));
}

/**
 * Durées citées dans une étape, en minutes : « 20 min », « 16 à 18 min » (borne basse), « 2 h 30 »,
 * « 1 h », « 1,5 h ». « 2 min 30 » → 2 min (secondes ignorées). Températures et quantités ignorées.
 */
export function stepTimers(text: string): number[] {
  const t = normalizeText(text);
  const out: number[] = [];
  const re = /(\d+(?:[.,]\d+)?)\s*(?:(?:a|-|–)\s*\d+(?:[.,]\d+)?\s*)?(h|heures?|min(?:utes?)?|mn)(?![a-z])(?:\s*(\d{1,2})(?!\d)(?!\s*(?:°|g\b|ml|cl|%)))?/g;
  for (const m of t.matchAll(re)) {
    const v = Number(m[1]!.replace(",", "."));
    const hours = m[2]!.startsWith("h");
    const min = hours ? Math.round(v * 60) + (m[3] ? Number(m[3]) : 0) : Math.round(v);
    if (min > 0 && min <= 24 * 60 && !out.includes(min)) out.push(min);
  }
  return out;
}

/** Quantité ajustée, arrondie pour la cuisine : g / ml à 1, 5 ou 10 près ; pièces à la demi-pièce. */
export function scaleQuantity(quantity: number, unit: string, factor: number): number {
  const q = quantity * factor;
  if (unit === "piece") return Math.max(0.5, Math.round(q * 2) / 2);
  const step = q < 20 ? 1 : q < 100 ? 5 : 10;
  return Math.max(step, Math.round(q / step) * step);
}

/** « 450 g », « 1,5 pièce », « 2 pièces », « 1,2 kg », « 1,5 l ». */
export function formatQuantity(quantity: number, unit: string): string {
  const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  if (unit === "piece") return quantity > 1 ? `${fr(quantity)} pièces` : `${fr(quantity)} pièce`;
  if (unit === "g" && quantity >= 1000) return `${fr(quantity / 1000)} kg`;
  if (unit === "ml" && quantity >= 1000) return `${fr(quantity / 1000)} l`;
  return `${fr(quantity)} ${unit}`;
}

/** Facteurs proposés sur la vue cuisine (1 = quantités de la fiche). */
export const COOK_FACTORS = [0.5, 1, 1.5, 2] as const;

export function parseFactor(raw: string | undefined): number {
  const v = Number(raw);
  return (COOK_FACTORS as readonly number[]).includes(v) ? v : 1;
}

/** Minuteur : temps restant (secondes, jamais négatif) à partir de l'heure de fin stockée. */
export function timerRemainingS(endsAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((endsAtMs - nowMs) / 1000));
}

export function formatClock(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/** Minuteur de cuisine suivi par le serveur (message à l'heure de fin). */
export interface CookTimer {
  /** `${recipeId}:${étape}:${minutes}` : un seul minuteur par durée d'étape. */
  key: string;
  label: string;
  endsAt: number;
  /** Première ligne du message ; absente : « C'est prêt ! ». */
  title?: string;
}

export const COOK_TIMER_MAX = 20;

/** Ajoute ou relance un minuteur (même clé = remplacé) ; les plus anciens sautent au-delà du plafond. */
export function withTimer(timers: readonly CookTimer[], t: CookTimer): CookTimer[] {
  return [...timers.filter((x) => x.key !== t.key), t].slice(-COOK_TIMER_MAX);
}

/** Minuteurs échus à `nowMs` et ceux qui restent. Un minuteur échu depuis plus de `staleMs` est abandonné sans message. */
export function splitDueTimers(timers: readonly CookTimer[], nowMs: number, staleMs = 30 * 60_000): { due: CookTimer[]; rest: CookTimer[] } {
  const due = timers.filter((t) => t.endsAt <= nowMs && nowMs - t.endsAt <= staleMs);
  const rest = timers.filter((t) => t.endsAt > nowMs);
  return { due, rest };
}

/** Lien qui lance un raccourci iPhone avec la durée en minutes (app Raccourcis) ; `null` si aucun raccourci réglé. */
export function shortcutTimerUrl(shortcutName: string, minutes: number): string | null {
  const name = shortcutName.trim();
  return name ? `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${minutes}` : null;
}
