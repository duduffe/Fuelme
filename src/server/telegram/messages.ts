import { cookLine, type ConjointCard } from "@/domain/conjoint";
import { formatDuration } from "@/domain/fuelingText";
import { SHORT_LABEL, type CheckItem } from "@/domain/checklist";
import { weekReview, type WeeklySummary } from "@/domain/weeklySummary";
import type { DayPlan } from "@/domain/dayPlan";
import type { Recipe } from "@/domain/recipe.schema";
import type { SessionEval } from "@/domain/sessions";
import { isoWeekday } from "@/domain/time";
import { EXTRA_KEY, OFF_PLAN_LABEL, OFF_PLAN_SIZES, type OffPlanAdvice, type OffPlanSize } from "@/domain/offPlan";
import { TASTE_EFFECT, TASTE_LABEL, TASTES, type Taste } from "@/domain/recipeFeedback";
import { VACATION_TIPS } from "@/domain/vacation";
import type { MealSlot } from "@/domain/types";
import { checkRows } from "./checkKeyboard";
import { isDish, type ReadyFood } from "../services/cooked";
import type { PackedItem } from "../services/bag";
import { esc, type InlineButton, type OutgoingMessage } from "./format";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAYS = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
export const dayLabel = (date: string) => `${DAYS[isoWeekday(date)]} ${Number(date.slice(8))}/${date.slice(5, 7)}`;

/** « Bureau 🏢 · 🚲 Vélotaf », « Télétravail 🏠 », « Congés 🏖 », « Déplacement 🧳 ». */
export function modeLabel(plan: DayPlan): string {
  if (plan.isTravelDay) return "Déplacement 🧳";
  if (!plan.isOfficeDay) return plan.isLeaveDay ? "Congés 🏖" : "Télétravail 🏠";
  return `Bureau 🏢 · ${plan.commute === "voiture" ? "🚗 Voiture" : "🚲 Vélotaf"}`;
}

/** « 18:30 HT Sweet spot (1 h 15) » : une séance en une ligne. */
function shortSession(e: SessionEval): string {
  const w = e.workout;
  const mark = w.status === "completed" ? " ✅" : w.status === "skipped" ? " ❌ zappée" : "";
  return `${w.startTime ?? `vers ${e.start}`} ${esc(w.title)} (${formatDuration(w.durationMin)})${mark}`;
}

/**
 * Check-list du sac de bureau : la liste complète de l'appli (`officeBagItems`), un élément par ligne, et un
 * bouton par élément. Le message se met à jour à chaque appui.
 */
export function bagMessage(date: string, items: readonly PackedItem[], day: "aujourd'hui" | "demain"): OutgoingMessage {
  const left = items.filter((i) => !i.packed).length;
  const text = (i: PackedItem) => esc(i.text);
  const buttons = items.map((i): InlineButton => ({ text: `${i.packed ? "✅" : "☐"} ${i.label}`, callback_data: `bag:${i.packed ? "off" : "on"}:${date}:${i.key}` }));
  const rows: InlineButton[][] = [];
  for (let k = 0; k < buttons.length; k += 2) rows.push(buttons.slice(k, k + 2));
  return {
    text: [
      `🎒 <b>Mon sac${day === "demain" ? " de demain" : ""}</b> · ${dayLabel(date)}`,
      ...items.map((i) => `${i.packed ? "✅" : "☐"} ${text(i)}`),
      "",
      left === 0 ? "👌 Tout est dans le sac" : `Encore ${left} à prendre`,
    ].join("\n"),
    keyboard: { inline_keyboard: rows },
  };
}

/** Carte Conjoint (17h30, /conjoint, alerte si le dîner change) : le plat, l'assiette de l'Athlète, le congélateur. */
export function conjointMessage(card: ConjointCard, date: string, title = "🍽 Dîner de ce soir"): OutgoingMessage {
  const a = card.athletePlate;
  const { cook, reheat, dish } = card.familyBase;
  if (card.familyOut) return { text: `<b>${title}</b> · ${dayLabel(date)}\n\nResto en famille : rien à préparer.` };
  const lines = [
    `<b>${title}</b> · ${dayLabel(date)}`,
    ...card.allergyAlerts.map((x) => `\n<b>${esc(x)}</b>`),
    ...(card.partnerAtDinner ? [] : ["ℹ️ D'après l'agenda, tu n'es pas au dîner ce soir"]),
    ...(card.dinnerHasEggs && card.allergyAlerts.length === 0 ? ["🥚 <b>Plat contenant des œufs (prévu car tu es noté absent) : ne pas en manger.</b>"] : []),
    "",
    `<b>${esc(dish ?? "Pas de plat planifié")}</b>`,
    ...(reheat ? [esc(reheat)] : []),
    ...(cook ? [esc(cookLine(cook)), ...(cook.by === "conjoint" ? cook.steps.map((l) => esc(l)) : [])] : []),
    ...(card.keepBox ? [`<b>${esc(card.keepBox)}</b>`] : []),
    "",
    "<b>Assiette de l'Athlète</b>",
    ...(card.athleteAway
      ? [card.athleteAway === "resto" ? "Au resto ce soir : rien à préparer" : "🧳 En déplacement ce soir : rien à préparer"]
      : [
          [a.share ? capital(a.share) : `${a.proteinG} g de protéines`, ...(a.starchG !== null ? [`${a.starchG} g de ${esc(a.starchLabel ?? "féculents cuits")}${a.starchFrom ? ` (${a.starchFrom})` : ""}`] : [])].join(" · "),
          ...(a.completeDish ? [esc(a.completeDish)] : []),
          ...(a.vegetables ? [esc(a.vegetables)] : []),
          ...(a.sides.length ? [`En plus : ${a.sides.map(esc).join(", ")}`] : []),
          ...(a.lowFat ? ["Peu de matières grasses"] : []),
          ...(card.lateReturn ? [`⏰ Rentre tard (« ${esc(card.lateReturn.session)} » jusqu'à ${card.lateReturn.sessionEnd}) : dîner à <b>${card.lateReturn.dinnerTime}</b>, à garder au chaud`] : []),
        ]),
    ...(card.tomorrowMorning.length ? ["", "<b>Avant de dormir</b>", ...card.tomorrowMorning.map((s) => `🧊 ${esc(s)}`)] : []),
  ];
  return { text: lines.join("\n") };
}

const EGG_MARK: Record<string, string> = { athlete_seule: " 🥚 sans conjoint (plat avec œufs)" };

export function sosMessage(recipes: readonly (Pick<Recipe, "title" | "sos_kind" | "steps_md" | "prep_active_min" | "temps_cuisson_autonome_min"> & { egg_status?: Recipe["egg_status"] })[], ready: readonly ReadyFood[] = []): OutgoingMessage {
  // Déjà cuisiné d'abord : rien à préparer.
  const cooked = ready.filter((f) => isDish(f) && !f.expired).map((f) =>
    `• <b>${esc(f.recipe.title)}</b> : ${f.left} repas, ${f.place === "congelateur" ? "au congélateur" : `au frigo jusqu'au ${dayLabel(f.until!)}`}${EGG_MARK[f.recipe.egg_status ?? ""] ?? ""}`);
  const head = cooked.length ? `✅ <b>Déjà cuisiné, à réchauffer</b>\n${cooked.join("\n")}\n\n` : "";
  const order = ["placard_5min", "batch_express_35min", "secours_bureau"];
  const sorted = [...recipes].sort((a, b) => order.indexOf(a.sos_kind ?? "") - order.indexOf(b.sos_kind ?? ""));
  if (!sorted.length) return { text: `${head}Aucune fiche SOS dans le catalogue.` };
  return {
    text: head + sorted
      .map((r) => `🆘 <b>${esc(r.title)}</b> (${r.prep_active_min + r.temps_cuisson_autonome_min} min)${EGG_MARK[r.egg_status ?? ""] ?? ""}\n${esc(r.steps_md)}`)
      .join("\n\n"),
  };
}

/** Bilan du dimanche soir : les réussites d'abord, puis une seule chose à ajuster. */
export function weeklySummaryMessage(summary: WeeklySummary, motivation: readonly string[] = [], body: readonly string[] = []): OutgoingMessage {
  const r = weekReview(summary);
  const lines = ["📊 <b>Bilan de la semaine</b>", "", "👏 <b>Réussi</b>", ...r.wins.map((l) => `• ${esc(l)}`)];
  if (r.adjust) lines.push("", "🎯 <b>Une seule chose à ajuster</b>", esc(r.adjust));
  // Suivi « m'affiner » : tendances seulement (poids moyen sur 7 jours, tour de taille).
  if (body.length) lines.push("", "📏 <b>Suivi</b>", ...body.map((l) => `• ${esc(l)}`));
  if (motivation.length) lines.push("", ...motivation.map(esc));
  return { text: lines.join("\n") };
}

/** 4 prises validées le lendemain d'un jour manqué. */
export const comebackMessage = (): OutgoingMessage => ({
  text: "💪 <b>Bravo pour le retour !</b>\nTes 4 prises sont validées aujourd'hui, après un jour manqué. C'est cette reprise qui fait la régularité.",
});

/** Liste à cocher du jour (/cocher). */
export function checklistMessage(date: string, items: readonly CheckItem[]): OutgoingMessage {
  const done = items.filter((c) => c.state === "done" || c.state === "other").length;
  return {
    text: `☑️ <b>À cocher</b> · ${dayLabel(date)}\n${done} sur ${items.length} déjà fait${done > 1 ? "s" : ""}. Appuie pour cocher, encore une fois pour annuler.`,
    keyboard: { inline_keyboard: checkRows(date, items) },
  };
}

/** Série complétée (envoyé une fois, le jour où le palier est atteint) : félicitations, plaisir gagné, prochain plaisir. */
export function congratulationMessage(items: readonly { title: string; reward: string | null; next: { at: number; reward: string } | null }[]): OutgoingMessage {
  const lines: string[] = [];
  for (const c of items) {
    lines.push(`🏅 <b>Série complétée — ${esc(c.title)}</b>`);
    if (c.reward) lines.push(`🎁 Tu as gagné : <b>${esc(c.reward)}</b>`);
    if (c.next) lines.push(`Prochain plaisir à ${c.next.at} jours : ${esc(c.next.reward)}`);
  }
  return { text: lines.join("\n") };
}

/** Premier matin des vacances, et /today pendant les vacances. */
export const vacationMessage = (v: { to: string }, sessions: readonly SessionEval[] = []): OutgoingMessage => ({
  text: [
    `🏖 <b>Vacances jusqu'au ${dayLabel(v.to)}</b>`,
    "Pas de menu, rien à cocher, et tes séries t'attendent. Mes repères :",
    ...VACATION_TIPS.map((t) => `• ${esc(t)}`),
    ...(sessions.length ? ["", "<b>Séances</b>", ...sessions.map(shortSession)] : []),
  ].join("\n"),
});

/** Dernier soir des vacances. */
export const vacationEndMessage = (menuReady: boolean, streak: number): OutgoingMessage => ({
  text: [
    "🧳 <b>Demain, on reprend</b>",
    "Rien à rattraper : ton prochain petit-déjeuner suffit pour repartir.",
    ...(streak > 0 ? [`🔥 Ta série repas est intacte : ${streak} jour${streak > 1 ? "s" : ""}.`] : []),
    menuReady ? "Ton menu et ta liste de courses sont prêts." : "Ton menu se fait tout seul demain matin.",
  ].join("\n"),
});

const sizeRow = (date: string, key: string): InlineButton[] => OFF_PLAN_SIZES.map((s) => ({ text: OFF_PLAN_LABEL[s], callback_data: `off:${s}:${date}:${key}` }));

/** « Autre » sur une prise : noté, il ne manque que la taille. */
export const offPlanSizeMessage = (date: string, key: string, label: string): OutgoingMessage => ({
  text: `🔀 <b>${esc(label)} : autre chose</b>\nC'était plutôt…`,
  keyboard: { inline_keyboard: [sizeRow(date, key)] },
});

/** /autre : quel repas a été remplacé, ou un extra en plus. */
export const offPlanPickMessage = (date: string, meals: readonly { key: string; label: string }[]): OutgoingMessage => ({
  text: "🔀 <b>J'ai mangé autre chose</b>\nÀ la place de quel repas ?",
  keyboard: {
    inline_keyboard: [
      ...meals.map((m) => [{ text: m.label, callback_data: `offpick:${date}:${m.key}` }]),
      [{ text: "🥂 Un apéro, un extra", callback_data: `offpick:${date}:${EXTRA_KEY}` }],
    ],
  },
});

/** Écart noté : la suite de la journée, sans compensation. */
export const offPlanDoneMessage = (label: string, size: OffPlanSize, advice: OffPlanAdvice | null): OutgoingMessage => ({
  text: [`✓ <b>${esc(label)} : ${OFF_PLAN_LABEL[size].toLowerCase()}, noté</b>`, ...(advice ? ["", `<b>${esc(advice.next)}</b>`, ...advice.tips.map(esc)] : [])].join("\n"),
});

/** « C'était bon ? » après un plat pas encore noté. */
export const tasteMessage = (recipe: { id: number; title: string }): OutgoingMessage => ({
  text: `🍽 <b>${esc(recipe.title)}</b>\nC'était bon ?`,
  keyboard: { inline_keyboard: [TASTES.slice(0, 2), TASTES.slice(2)].map((row) => row.map((t) => ({ text: TASTE_LABEL[t], callback_data: `taste:${t}:${recipe.id}` }))) },
});

export const tasteDoneMessage = (title: string, taste: Taste, planned: readonly { date: string; slot: MealSlot }[]): OutgoingMessage => ({
  text: [
    `<b>${esc(title)}</b>`,
    `${TASTE_LABEL[taste]} : ${TASTE_EFFECT[taste]}.`,
    ...(planned.length ? [`Il est encore prévu : ${planned.map((m) => `${SHORT_LABEL[m.slot].toLowerCase()} ${dayLabel(m.date)}`).join(", ")}. Change-le dans Menu.`] : []),
  ].join("\n"),
});

export const HELP_TEXT = [
  "<b>Fuelme</b> — commandes",
  "/today — toute ta journée, consigne par consigne (Athlète)",
  "/imprevu — ce qui change, et la suite (Athlète)",
  "/autre — noter que tu as mangé autre chose, ou un extra (Athlète)",
  "/cocher — corriger ce qui est noté aujourd'hui (Athlète)",
  "/preuves — relire tes preuves, ou en noter une (Athlète)",
  "/sac — check-list du sac de bureau (Athlète)",
  "/conjoint — carte du dîner de ce soir",
  "/sos — fiches secours (placard, batch express, bureau)",
  "Vacances : dans l'appli, Menu puis Vacances",
].join("\n");
