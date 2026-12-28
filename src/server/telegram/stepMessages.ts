import type { DayPlan } from "@/domain/dayPlan";
import { nowAndNext, type Step } from "@/domain/steps";
import { SURPRISE_GROUPS, surpriseChoices, type SurpriseChoice, type SurpriseGroup, type SurpriseState } from "@/domain/surprise";
import { clock, type HHMM, type IsoDate, type LocalNow } from "@/domain/time";
import type { Workout } from "@/domain/types";
import type { DaySteps } from "../services/steps";
import { dayLabel } from "./messages";
import { esc, MAX_MESSAGE_CHARS, truncate, type InlineButton, type OutgoingMessage } from "./format";

/** « Fait » sur une consigne : `step:done:<date>:<id>`. */
export const STEP_RE = /^step:done:(\d{4}-\d{2}-\d{2}):([a-z_]+(?::[a-z0-9_]+(?:#[2-9])?)?)$/;

const closeButton = (date: IsoDate, text: string): InlineButton => ({ text, callback_data: `step:done:${date}:soir` });
const surpriseButton = (date: IsoDate): InlineButton => ({ text: "Un imprévu ?", callback_data: `surprise:${date}` });

/** Une chose par ligne ; la recette, repliée, s'ouvre d'un appui. */
const linesOf = (s: Step, withHow: boolean) =>
  s.lines.flatMap((l) => [esc(l.text), ...(withHow && l.how?.length ? [`<blockquote expandable>${l.how.map(esc).join("\n")}</blockquote>`] : [])]);

export interface StepExtras {
  /** « Journée suivie » : la phrase à lire avant de toucher le bouton (consigne du soir). */
  closing?: string;
  /** Une ligne de motivation au plus. */
  motivation?: readonly string[];
  /** Preuves : la question, toute petite, et ses boutons (consigne du soir). */
  care?: { ask: string; rows: InlineButton[][] };
  /** Hier n'est pas validé : un bouton le propose, avec la première consigne du jour. */
  yesterday?: IsoDate | null;
}

/** Une consigne = un message : l'heure et l'ordre en titre, puis ce qu'il faut. */
export function stepMessage(s: Step, date: IsoDate, extras: StepExtras = {}): OutgoingMessage {
  const text = (withHow: boolean) =>
    [
      `<b>${clock(s.time)} · ${esc(s.title)}</b>`,
      ...linesOf(s, withHow),
      ...(s.link?.telegram ? [esc(s.link.telegram)] : []),
      ...(extras.closing ? [extras.closing] : []),
      ...(extras.motivation?.length ? ["", ...extras.motivation.map(esc)] : []),
      ...(extras.care ? ["", extras.care.ask] : []),
    ].join("\n");
  // Un message ne se coupe pas au milieu d'une recette repliée : trop long, la recette se lit dans l'appli.
  const full = text(true);
  return {
    text: full.length <= MAX_MESSAGE_CHARS ? full : text(false),
    keyboard: {
      inline_keyboard: [
        ...(extras.closing ? [[closeButton(date, "✅ Journée suivie")]] : []),
        ...(s.done ? [[{ text: `✅ ${s.done}`, callback_data: `step:done:${date}:${s.id}` }]] : []),
        ...(extras.care?.rows ?? []),
        ...(extras.yesterday ? [[closeButton(extras.yesterday, "✅ Hier : journée suivie")]] : []),
        [surpriseButton(date)],
      ],
    },
  };
}

/** Toute la journée d'un coup (/today) : pour voir venir, sans rien à cocher. */
export function dayStepsMessage(day: DaySteps, header: string): OutgoingMessage {
  return {
    text: [`📋 <b>Ta journée</b> · ${dayLabel(day.date)}`, header, ...day.steps.flatMap((s) => ["", `<b>${clock(s.time)} · ${esc(s.title)}</b>`, ...linesOf(s, false)])].join("\n"),
    keyboard: { inline_keyboard: [[surpriseButton(day.date)]] },
  };
}

/** Après un imprévu : la consigne en cours ou la suivante. La journée reprend là. */
export function thenNextLines(day: DaySteps, time: HHMM): string[] {
  const { now, next } = nowAndNext(day.steps, time, day.done);
  const s = now ?? next;
  return s ? ["", `<b>${now ? "Maintenant" : "Ensuite"} · ${clock(s.time)} · ${esc(s.title)}</b>`, ...linesOf(s, false)] : [];
}

/** Séance allégée d'office : ce qui change, et le retour à la séance complète en un geste. */
export function easedMessage(a: { title: string; lines: readonly string[] }, sessions: readonly Pick<Workout, "id" | "title">[], date: IsoDate): OutgoingMessage {
  const full = (w: Pick<Workout, "id" | "title">) => ({
    text: sessions.length === 1 ? "Je fais ma séance complète" : truncate(`Je fais « ${w.title} » en entier`, 60),
    callback_data: `full:${w.id}:${date}`,
  });
  return { text: [`<b>${esc(a.title)}</b>`, ...a.lines.map(esc)].join("\n"), keyboard: { inline_keyboard: sessions.map((w) => [full(w)]) } };
}

type SurpriseInput = readonly [plan: DayPlan, tomorrow: DayPlan, now: LocalNow, state: SurpriseState];

/** « Un imprévu ? » : d'abord de quoi il s'agit (séance, repas, forme, lieu), seulement ce qui peut encore arriver. */
export function surpriseMessage(...input: SurpriseInput): OutgoingMessage {
  const [plan] = input;
  const groups = new Set(surpriseChoices(...input).map((c) => c.group));
  return {
    text: "<b>Un imprévu ?</b>\nÇa concerne quoi ?",
    keyboard: { inline_keyboard: SURPRISE_GROUPS.flatMap((g, k) => (groups.has(g) ? [[{ text: g, callback_data: `sgroup:${k}:${plan.date}` }]] : [])) },
  };
}

const back = (date: IsoDate): InlineButton => ({ text: "‹ Retour", callback_data: `surprise:${date}` });

/** Les situations d'un groupe, une par ligne. */
export function surpriseGroupMessage(group: SurpriseGroup, ...input: SurpriseInput): OutgoingMessage {
  const [plan] = input;
  const rows = surpriseChoices(...input).filter((c) => c.group === group)
    .map((c) => [{ text: truncate(c.label, 60), callback_data: c.options ? `spick:${c.id}:${plan.date}` : /^(un)?zap:/.test(c.id) ? c.id : `${c.id}:${plan.date}` }]);
  return { text: `<b>${group}</b>\nTouche ta situation, je te donne la suite.`, keyboard: { inline_keyboard: [...rows, [back(plan.date)]] } };
}

const ASK: Record<string, string> = { out: "Avec qui ?", batch: "Quand ?" };
/** La seule précision demandée : l'heure, le jour, ou avec qui. */
export function surprisePickMessage(c: SurpriseChoice, date: IsoDate): OutgoingMessage {
  const buttons = c.options!.map((o) => ({ text: o.label, callback_data: `${o.id}:${date}` }));
  const perRow = buttons.length > 4 ? 4 : 2;
  const rows: InlineButton[][] = [];
  for (let k = 0; k < buttons.length; k += perRow) rows.push(buttons.slice(k, k + perRow));
  return { text: `<b>${esc(c.label)}</b>\n${ASK[c.id] ?? "À quelle heure ?"}`, keyboard: { inline_keyboard: [...rows, [back(date)]] } };
}
