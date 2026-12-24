import type { DayPlan } from "@/domain/dayPlan";
import { nowAndNext, type Step } from "@/domain/steps";
import { surpriseChoices } from "@/domain/surprise";
import { clock, type HHMM, type IsoDate, type LocalNow } from "@/domain/time";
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
  /** Hier n'est pas validé : un bouton le propose, avec la première consigne du jour. */
  yesterday?: IsoDate | null;
}

/** Une consigne = un message : l'heure et l'ordre en titre, puis ce qu'il faut. */
export function stepMessage(s: Step, date: IsoDate, extras: StepExtras = {}): OutgoingMessage {
  const text = (withHow: boolean) =>
    [
      `<b>${clock(s.time)} · ${esc(s.title)}</b>`,
      ...linesOf(s, withHow),
      ...(s.link ? ["Note-les dans l'appli : Mes progrès."] : []),
      ...(extras.closing ? [extras.closing] : []),
      ...(extras.motivation?.length ? ["", ...extras.motivation.map(esc)] : []),
    ].join("\n");
  // Un message ne se coupe pas au milieu d'une recette repliée : trop long, la recette se lit dans l'appli.
  const full = text(true);
  return {
    text: full.length <= MAX_MESSAGE_CHARS ? full : text(false),
    keyboard: {
      inline_keyboard: [
        ...(extras.closing ? [[closeButton(date, "✅ Journée suivie")]] : []),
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

/** « Un imprévu ? » : ce qui arrive, une ligne par cas ; chaque réponse rend la consigne suivante. */
export function surpriseMessage(plan: DayPlan, tomorrow: DayPlan, now: LocalNow): OutgoingMessage {
  const rows: InlineButton[][] = [];
  for (const c of surpriseChoices(plan, tomorrow, now)) {
    const button = { text: truncate(c.label, 60), callback_data: /^(un)?zap:/.test(c.id) ? c.id : `${c.id}:${plan.date}` };
    // « J'ai faim » et « Je suis à plat » tiennent sur une ligne.
    if (c.id === "feel:fatigue") rows.at(-1)!.push(button);
    else rows.push([button]);
  }
  return { text: "<b>Qu'est-ce qui arrive ?</b>\nTouche ta situation, je te donne la suite.", keyboard: { inline_keyboard: rows } };
}
