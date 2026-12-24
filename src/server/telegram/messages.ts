import { cookLine, type ConjointCard } from "@/domain/conjoint";
import { mealCourses } from "@/domain/courses";
import { dairyDessertG, officeBag } from "@/domain/daySummary";
import { starchPortionG } from "@/domain/starchPortion";
import { BOTTLE_ML, formatDuration, fuelingText } from "@/domain/fuelingText";
import { MOVEMENT_KEY, SHORT_LABEL, type CheckItem } from "@/domain/checklist";
import type { EveningTask } from "@/domain/eveningTasks";
import { STARCH_INFO, TRAVEL, clearWheyPowderG } from "@/domain/constants";
import { RECOVERY_RULES } from "@/domain/recovery";
import { PAUSE_TEXT } from "@/domain/goal";
import { menuReadyLine, weekReview, type WeeklySummary } from "@/domain/weeklySummary";
import type { DayPlan, Intake } from "@/domain/dayPlan";
import type { Recipe } from "@/domain/recipe.schema";
import type { SessionEval } from "@/domain/sessions";
import type { IntakeReminder, SessionReminder } from "@/domain/motivation";
import { isoWeekday, toMinutes, type LocalNow } from "@/domain/time";
import { EXTRA_KEY, OFF_PLAN_LABEL, OFF_PLAN_SIZES, type OffPlanAdvice, type OffPlanSize } from "@/domain/offPlan";
import { TASTE_EFFECT, TASTE_LABEL, TASTES, type Taste } from "@/domain/recipeFeedback";
import { FEELING_LABEL, FEELINGS } from "@/domain/feeling";
import { VACATION_TIPS } from "@/domain/vacation";
import type { MealSlot } from "@/domain/types";
import { checkButton, checkRows } from "./checkKeyboard";
import { isDish, type ReadyFood } from "../services/cooked";
import type { PackedItem } from "../services/bag";
import type { loadContext } from "./context";
import { COLOR_EMOJI, COLOR_NAME, esc, type InlineButton, type InlineKeyboard, type OutgoingMessage } from "./format";

type R = Pick<Recipe, "title"> & { lego?: Pick<Recipe["lego"], "starch_options" | "instructions">; starch_included?: boolean; ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number };
export type DayRecipes = Partial<Record<MealSlot, R>>;

const DAYS = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const dayLabel = (date: string) => `${DAYS[isoWeekday(date)]} ${Number(date.slice(8))}/${date.slice(5, 7)}`;
const MOVEMENT = { run_walk: "Course/Marche ≤ 140 bpm", fast_walk: "Marche rapide GLUT4", covered: "Couvert par ta séance CAP/Brick" } as const;

function sessionLine(e: SessionEval): string {
  const w = e.workout;
  const when = w.startTime ?? `${e.start} (sans heure)`;
  const tags = [
    e.category === "commute" ? "vélotaf" : null,
    e.category === "strength" ? "muscu" : null,
    e.category === "movement" ? "mouvement" : null,
    e.brickId ? "Brick" : null,
    w.status === "completed" ? "✅ réalisée" : null,
    w.status === "skipped" ? "❌ zappée" : null,
  ].filter(Boolean);
  return `• ${when} ${esc(w.title)} — ${w.durationMin} min${tags.length ? ` (${tags.join(", ")})` : ""}`;
}

function intakeLine(i: Intake, recipes: DayRecipes): string {
  const r = recipes[i.kind as MealSlot];
  const parts = [`${i.time} <b>${esc(i.label)}</b>`];
  if (i.protein.value > 0) parts.push(`${i.protein.value} g prot.`);
  if (i.carbsG > 0) parts.push(`${i.carbsG} g gluc.`);
  if (i.starch) parts.push(r?.starch_included ? "plat complet (féculent inclus)" : `${starchPortionG(i.starch.value, r?.lego?.starch_options[0])} g ${r?.lego?.starch_options[0] ? esc(STARCH_INFO[r.lego.starch_options[0]].label.toLowerCase()) : "féculents"} cuits`);
  let line = parts.join(" · ");
  if (r) line += ` — ${esc(r.title)}`;
  const flags = [i.lowFat ? "pauvre en graisses" : null, i.cookedVegInsteadOfRaw ? "légumes cuits" : null].filter(Boolean);
  if (flags.length) line += ` (${flags.join(", ")})`;
  if (i.kind === "tampon" || i.kind === "tampon_seance" || i.kind === "pont") line += `\n    <i>${esc(i.notes[0] ?? "")}</i>`;
  // Repas en deux temps au moins : entrée de crudités (note du plan), laitage ou fruit en dessert.
  const c = mealCourses(i, r);
  if (c.entree) line += "\n    <i>Entrée : crudités + huile de colza à cru</i>";
  if (c.dessert) line += `\n    <i>${esc(c.dessert)}</i>`;
  return line;
}

/** Séances qui peuvent encore être zappées : prévues aujourd'hui, ou demain matin (avant 10h). */
export function zappable(today: DayPlan, tomorrow: DayPlan): SessionEval[] {
  const planned = (e: SessionEval) => e.workout.status === "planned";
  return [
    ...today.sessions.filter(planned),
    ...tomorrow.sessions.filter((e) => planned(e) && e.start < "10:00"),
  ];
}

/** « Bureau 🏢 · 🚲 Vélotaf », « Télétravail 🏠 », « Congés 🏖 », « Déplacement 🧳 ». */
export function modeLabel(plan: DayPlan): string {
  if (plan.isTravelDay) return "Déplacement 🧳";
  if (!plan.isOfficeDay) return plan.isLeaveDay ? "Congés 🏖" : "Télétravail 🏠";
  return `Bureau 🏢 · ${plan.commute === "voiture" ? "🚗 Voiture" : "🚲 Vélotaf"}`;
}

/** Boutons du brief : cases à cocher, puis détail / zap, puis mode de la journée. */
export function athleteKeyboard(plan: DayPlan, canZap: boolean, checks: readonly CheckItem[] = []): InlineKeyboard {
  const actions: InlineButton[] = [{ text: "📋 Détail", callback_data: `more:${plan.date}` }];
  if (plan.isOfficeDay) actions.push({ text: "🎒 Mon sac", callback_data: `bag:show:${plan.date}` });
  const zap: InlineButton[] = canZap ? [{ text: "❌ Zapper une séance", callback_data: `zap:d:${plan.date}` }] : [];
  const mode: InlineButton[] = [];
  if (plan.isOfficeDay) mode.push({ text: "🏠 Télétravail", callback_data: `office:tt:${plan.date}` });
  if (plan.commute)
    mode.push(
      plan.commute === "voiture"
        ? { text: "🚲 Vélotaf", callback_data: `commute:velotaf:${plan.date}` }
        : { text: "🚗 Voiture", callback_data: `commute:voiture:${plan.date}` },
    );
  return { inline_keyboard: [...checkRows(plan.date, checks), actions, zap, mode].filter((r) => r.length > 0) };
}

const range = ([a, b]: readonly [number, number]) => (a === b ? `${a}` : `${a}–${b}`);
const colorTitle = (plan: DayPlan) => {
  const c = plan.classification;
  return `${COLOR_EMOJI[c.color]} <b>${COLOR_NAME[c.color]}${c.kind === "jaune_force" ? " musculation" : c.kind === "jaune_endurance" ? " endurance" : ""}</b>`;
};

/** « 18:30 HT Sweet spot (1 h 15) » : une séance en une ligne. */
function shortSession(e: SessionEval): string {
  const w = e.workout;
  const mark = w.status === "completed" ? " ✅" : w.status === "skipped" ? " ❌ zappée" : "";
  return `${w.startTime ?? `vers ${e.start}`} ${esc(w.title)} (${formatDuration(w.durationMin)})${mark}`;
}

/** « + 280 g de pâtes semi-complètes » (poids cuit), vide si le plat contient déjà son féculent. */
function starchText(i: Intake | undefined, r: R | undefined): string {
  if (!i?.starch || r?.starch_included) return "";
  const kind = r?.lego?.starch_options[0];
  return `${starchPortionG(i.starch.value, kind)} g de ${esc((kind ? STARCH_INFO[kind].label : "féculents").toLowerCase())}`;
}

/** Ce qu'il y a dans la prise : le plat et son féculent, ou la consigne du tampon / shaker sans son explication. */
function intakeContent(i: Intake, recipes: DayRecipes): string {
  const r = recipes[i.kind as MealSlot];
  const starch = starchText(i, r);
  if (r) return `${esc(r.title)}${starch ? ` + ${starch}` : ""}`;
  if (i.kind === "shaker") return `${clearWheyPowderG(i.protein.value)} g de Clear Whey`;
  if (i.kind === "tampon" || i.kind === "tampon_seance" || i.kind === "pont") return esc(i.notes[0]?.split(" — ")[0] ?? "");
  return starch || `${i.protein.value} g de protéines`;
}

/** Une prise en une ligne : le créneau n'est écrit que si le contenu ne suffit pas à le reconnaître. */
const shortIntake = (i: Intake, recipes: DayRecipes) =>
  `${i.time} ${recipes[i.kind as MealSlot] ? "" : `${SHORT_LABEL[i.kind]} : `}${intakeContent(i, recipes)}`;

/** « 50–75 g de glucides (40–60 g par heure) · 250–375 mg de sodium par bidon de 500 ml ». */
function shortFuel(f: DayPlan["intraFueling"][number]): string {
  const mg = f.sodiumMgPerL.map((x) => Math.round((x * BOTTLE_ML) / 1000)) as [number, number];
  return `${range(f.totalCarbsG)} g de glucides (${range(f.carbsPerHour)} g par heure) · ${range(mg)} mg de sodium par bidon de ${BOTTLE_ML} ml`;
}

/**
 * Check-list du sac de bureau : la liste complète de l'appli (`officeBagItems`), un élément par ligne, et un
 * bouton par élément. Le message se met à jour à chaque appui.
 */
export function bagMessage(date: string, items: readonly PackedItem[], day: "aujourd'hui" | "demain"): OutgoingMessage {
  const left = items.filter((i) => !i.packed).length;
  const text = (i: PackedItem) => esc(i.text.replace(" (ou 1 yaourt, ou 20 g de fromage), pour la leucine", ", ou 1 yaourt").replace(" (poids cuit)", ""));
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

/**
 * Brief Athlète de 06h15 (et /today) : la couleur, les séances, les prises, une ligne par élément. Tout ce
 * qui explique (charge, déficit, lipides, fueling détaillé) est derrière « Détail » (`dayDetails`).
 */
export function morningBrief(
  plan: DayPlan,
  recipes: DayRecipes,
  canZap: boolean,
  extras: { allergy?: readonly string[]; motivation?: readonly string[]; thawMorning?: readonly string[]; creatineG?: number | null; tapeToday?: boolean; checks?: readonly CheckItem[] } = {},
): OutgoingMessage {
  const lines = [
    ...(extras.allergy ?? []).map((a) => `<b>${esc(a)}</b>\n`),
    `${colorTitle(plan)} · ${dayLabel(plan.date)}`,
    modeLabel(plan),
  ];
  for (const t of extras.thawMorning ?? []) lines.push(`🧊 <b>${esc(t)}</b>`);
  if (extras.tapeToday) lines.push("📏 <b>Mensurations ce matin</b> : taille, hanches, cuisse et bras, à noter dans « Mes progrès »");
  if (plan.isTravelDay) lines.push("", esc(TRAVEL.kit), esc(TRAVEL.anchors));
  lines.push("", "<b>Séances</b>", ...(plan.sessions.length ? plan.sessions.map(shortSession) : ["Aucune"]));
  const m = plan.movement;
  if (m.mode !== "covered") lines.push(`🏃 Mouvement : ${MOVEMENT[m.mode].toLowerCase()}, 15 à 20 min`);
  lines.push("", "<b>À manger</b>", ...plan.intakes.map((i) => shortIntake(i, recipes)));
  if (plan.j1.active) lines.push("⬆️ Dîner renforcé pour la séance de demain");
  if (extras.creatineG) lines.push(`💊 Créatine : ${String(extras.creatineG).replace(".", ",")} g`);
  if (extras.motivation?.length) lines.push("", ...extras.motivation.map(esc));
  return { text: lines.join("\n"), keyboard: athleteKeyboard(plan, canZap, extras.checks) };
}

/** Brief du jour à partir du contexte chargé (envoi de 06h15, /today, changement de mode). */
export const briefFrom = (c: ReturnType<typeof loadContext>, motivation: readonly string[] = []): OutgoingMessage =>
  morningBrief(c.plan, c.recipes, zappable(c.plan, c.tomorrowPlan).length > 0, {
    allergy: c.card.allergyAlerts, thawMorning: c.card.thisMorning, creatineG: c.creatineG, tapeToday: c.tapeToday, checks: c.checks, motivation,
  });

/** Bouton « Détail » du brief : toutes les cibles et explications du jour. */
export function dayDetails(
  plan: DayPlan,
  recipes: DayRecipes,
  extras: { oil?: { text: string; status: string } | null; motivation?: readonly string[]; creatineG?: number | null } = {},
): OutgoingMessage {
  const c = plan.classification;
  const lines = [
    `${colorTitle(plan)} · ${modeLabel(plan)} · ${dayLabel(plan.date)}`,
    `TSS cardio ${Math.round(c.cardioTss)}${c.anyTssEstimated ? " (estimé)" : ""}`,
  ];
  const deficit = plan.targets.energy.deficitKcal;
  if (deficit[1] > 0) lines.push(`Déficit visé : −${deficit[0] === deficit[1] ? deficit[0] : deficit.join(" à −")} kcal`);
  const pause = plan.targets.energy.goal.reasons.filter((r) => r !== "reglage");
  if (pause.length) lines.push(`Pas de déficit : ${esc(pause.map((r) => PAUSE_TEXT[r]).join(", "))}`);
  if (extras.creatineG) lines.push(`💊 Créatine : ${String(extras.creatineG).replace(".", ",")} g (avec un repas)`);
  if (plan.j1.active) lines.push(`Dîner anticipé J-1 : ${COLOR_NAME[plan.dinnerColor]}`);
  if (plan.recovery.maintenance) {
    const bonus = plan.intakes.find((i) => i.kind === "diner")?.starch?.bonusG && !recipes.diner?.starch_included;
    lines.push(`🛌 Vert entretien (${esc(plan.recovery.degraded.join(", "))})${bonus ? ` : dîner à ${RECOVERY_RULES.dinnerStarch.value} g de féculents` : ""}`);
  }
  if (plan.luteal.active) lines.push("🌙 Phase lutéale");
  for (const n of plan.luteal.notes) lines.push(`💧 ${esc(n)}`);
  if (plan.isTravelDay) lines.push("", `🧳 <b>${TRAVEL.title}</b>`, esc(TRAVEL.kit), esc(TRAVEL.anchors));
  lines.push("", "<b>Séances</b>", ...(plan.sessions.length ? plan.sessions.map(sessionLine) : ["Aucune séance"]));
  lines.push("", "<b>Prises</b>", ...plan.intakes.map((i) => intakeLine(i, recipes)));
  if (extras.oil) lines.push(`${extras.oil.status === "surplus" ? "⚠️" : "🫒"} ${esc(extras.oil.text)}`);
  for (const f of plan.intraFueling)
  {
    const t = fuelingText({ ...f, title: esc(f.title) });
    lines.push(`⚡ ${t.title}`, `   ${t.carbs}`, `   ${t.sodium}`, ...(t.energy ? [`   ${t.energy}`] : []));
  }
  if (plan.isOfficeDay) {
    // Même contenu que « Dans mon sac » de l'appli (`officeBag`) : dessert laitier, tampons, shaker, glucides de séance, électrolytes.
    const bag = officeBag(plan, recipes).map((l) => `☐ ${esc(l)}`);
    lines.push("", "<b>Sac bureau</b>", ...bag);
  }
  const m = plan.movement;
  lines.push("", `<b>Mouvement</b> : ${MOVEMENT[m.mode]}${m.mode !== "covered" ? " — 15 à 20 min" : ""}${m.status === "done" ? " ✅" : ""}`);
  if (extras.motivation?.length) lines.push("", ...extras.motivation.map(esc));
  return { text: lines.join("\n") };
}

export function movementReminder(plan: DayPlan, inMinutes = 30): OutgoingMessage {
  return {
    text: `🏃 <b>Mouvement dans ${inMinutes} min</b>\n${MOVEMENT[plan.movement.mode]}, 15 à 20 min`,
    keyboard: {
      inline_keyboard: [[
        checkButton(plan.date, { key: MOVEMENT_KEY, label: "Fait", state: "todo" }),
        { text: "❌ Zapper", callback_data: `move:skip:${plan.date}` },
      ]],
    },
  };
}

/** Tâches de cuisine du soir (étape 5) et minutes disponibles ce soir. */
export interface Tonight {
  tasks: readonly EveningTask[];
  totalMin: number;
  minutes: number;
}

/** Rappel Athlète de 18h00 : le dîner, demain, ce qu'il faut préparer, et les cases qui restent à cocher. */
export function eveningBrief(
  today: DayPlan,
  tomorrow: DayPlan,
  card: ConjointCard,
  tomorrowRecipes: DayRecipes,
  motivation: readonly string[] = [],
  tonight: Tonight | null = null,
  checks: readonly CheckItem[] = [],
  /** Vacances demain (rien à préparer) ; question « Faim et énergie » pas encore posée aujourd'hui. */
  extras: { tomorrowVacation?: boolean; askFeeling?: boolean } = {},
): OutgoingMessage {
  const tasks = (kind: EveningTask["kind"]) => tonight?.tasks.filter((t) => t.kind === kind) ?? [];
  const d = today.intakes.find((i) => i.kind === "diner");
  const plate = card.athletePlate;
  const starch = plate.starchG !== null ? `${plate.starchG} g de ${esc(plate.starchLabel?.toLowerCase() ?? "féculents")}` : null;
  const lines = [
    ...card.allergyAlerts.map((a) => `<b>${esc(a)}</b>\n`),
    `🌙 <b>Ce soir</b>${d ? ` · dîner à ${d.time}` : ""}`,
  ];
  const dish = [card.familyBase.dish ? esc(card.familyBase.dish) : null, starch].filter(Boolean);
  if (dish.length && !today.isTravelDay) lines.push(dish.join(" + "));
  if (today.j1.active) lines.push("⬆️ Dîner renforcé pour la séance de demain");
  const care = [d?.cookedVegInsteadOfRaw ? "légumes cuits, pas de crudités" : null, d?.lowFat ? "peu de matières grasses" : null].filter(Boolean).join(", ");
  if (care) lines.push(`${care[0]!.toUpperCase()}${care.slice(1)}`);
  for (const t of tasks("diner")) lines.push(`🍳 ${esc(t.short ?? t.text)}`);
  for (const t of tasks("minibatch")) lines.push(`🥘 ${esc(t.text)}`);
  if (tonight && tonight.totalMin > tonight.minutes)
    lines.push(`⚠️ ${tonight.totalMin} min de cuisine pour ${tonight.minutes} min disponibles : change le dîner dans Menu si c'est trop`);

  if (extras.tomorrowVacation) lines.push("", "<b>Demain</b> · 🏖 vacances : pas de brief ni de cases à cocher, profite !");
  else lines.push("", `<b>Demain</b> · ${COLOR_EMOJI[tomorrow.classification.color]} ${COLOR_NAME[tomorrow.classification.color]} · ${modeLabel(tomorrow)}`);
  if (!extras.tomorrowVacation) lines.push(...(tomorrow.sessions.length ? tomorrow.sessions.map(shortSession) : ["Aucune séance"]));
  const snack = extras.tomorrowVacation ? undefined : tomorrow.intakes.find((i) => i.kind === "collation" && i.notes.some((n) => n.startsWith("Avancée à")));
  if (snack) lines.push(`🍎 Collation avancée à <b>${snack.time}</b>, avant la séance`);

  const prep = extras.tomorrowVacation ? [] : preparationLines(tomorrow, card, tomorrowRecipes, tasks("boite")[0] ?? null);
  for (const t of tasks("oeufs")) prep.push(`🥚 ${esc(t.text)}`);
  if (prep.length) lines.push("", "<b>À préparer</b>", ...prep);

  const left = checks.filter((c) => c.state === "todo");
  if (left.length) lines.push("", "☑️ Reste à cocher aujourd'hui :");
  // Le mantra se lit avant l'invitation à cocher, collée aux boutons.
  if (motivation.length) lines.splice(left.length ? -2 : lines.length, 0, "", ...motivation.map(esc));
  const rows = checkRows(today.date, left);
  if (extras.askFeeling) {
    lines.push("", "💬 Et toi, faim ou énergie aujourd'hui ?");
    rows.push(...feelingRows(today.date));
  }
  if (tomorrow.isOfficeDay) rows.push([{ text: "🎒 Préparer le sac de demain", callback_data: `bag:show:${tomorrow.date}` }]);
  return { text: lines.join("\n"), ...(rows.length ? { keyboard: { inline_keyboard: rows } } : {}) };
}

/** « À préparer » (18h00) : décongélation, boîte bureau pesée, prises à emporter, kit nomade. `[]` s'il n'y a rien. */
export function preparationLines(tomorrow: DayPlan, card: ConjointCard, recipes: DayRecipes, boxTask: EveningTask | null = null): string[] {
  const out: string[] = card.tomorrowMorning.map((s) => `🧊 ${esc(s)}`);
  const intake = (k: string) => tomorrow.intakes.find((i) => i.kind === k);
  const office = tomorrow.isOfficeDay && !tomorrow.isTravelDay;
  if (tomorrow.isTravelDay) {
    out.push(`🧳 Kit nomade : ${esc(TRAVEL.kit.replace(/^Kit nomade : /, ""))}`);
  } else if (office) {
    const r = recipes.dejeuner;
    const starch = starchText(intake("dejeuner"), r);
    const how = !boxTask ? "" : boxTask.min > 0 ? ` (à assembler ce soir, ≈ ${boxTask.min} min)` : " (garde une portion du dîner)";
    out.push(`🍱 Boîte : ${r ? esc(r.title) : "pas de plat au menu"}${starch ? ` + ${starch}` : ""}${how}`);
    const dessert = dairyDessertG(r);
    if (dessert > 0) out.push(`🥛 Dessert : ${dessert} g de skyr ou 1 yaourt`);
    const carry = (["petit_dejeuner", "collation"] as const).flatMap((slot) => (recipes[slot] ? [esc(recipes[slot].title)] : []));
    if (carry.length) out.push(`🥡 À emporter : ${carry.join(" ; ")}`);
  }
  // Séance de demain sans horaire dans intervals.icu : l'heure des repas repose sur une supposition.
  for (const u of tomorrow.untimed?.today ?? [])
    out.push(`⏰ « ${esc(u.title)} » n'a pas d'heure dans intervals.icu : je suppose ${u.start.replace(":", " h ")}, corrige si besoin`);
  for (const k of ["tampon", "tampon_seance"] as const) {
    const i = intake(k);
    if (i) out.push(`${k === "tampon" ? "🍌" : "🥄"} ${SHORT_LABEL[k]} de ${i.time} : ${esc(i.notes[0]?.split(" — ")[0] ?? "")}`);
  }
  const shaker = intake("shaker");
  if (shaker && (office || tomorrow.isTravelDay)) out.push(`🥤 Shaker + ${clearWheyPowderG(shaker.protein.value)} g de Clear Whey`);
  for (const f of tomorrow.intraFueling) out.push(`⚡ « ${esc(f.title)} » : ${shortFuel(f)}`);
  if (office) out.push("💧 Électrolytes");
  return out;
}

/** Carte Conjoint (17h30, /conjoint, alerte si le dîner change) : le plat, l'assiette de l'Athlète, le congélateur. */
export function conjointMessage(card: ConjointCard, date: string, title = "🍽 Dîner de ce soir"): OutgoingMessage {
  const a = card.athletePlate;
  const { cook, reheat, dish } = card.familyBase;
  const lines = [
    `<b>${title}</b> · ${dayLabel(date)}`,
    ...card.allergyAlerts.map((x) => `\n<b>${esc(x)}</b>`),
    ...(card.partnerAtDinner ? [] : ["ℹ️ D'après l'agenda, tu n'es pas au dîner ce soir"]),
    ...(card.dinnerHasEggs && card.allergyAlerts.length === 0 ? ["🥚 <b>Plat contenant des œufs (prévu car tu es noté absent) : ne pas en manger.</b>"] : []),
    "",
    `<b>${esc(dish ?? "Pas de plat planifié")}</b>`,
    ...(reheat ? [`♨️ ${esc(reheat)}`] : []),
    ...(cook ? [esc(cookLine(cook)), ...cook.steps.map((l) => esc(l))] : []),
    "",
    "<b>Assiette de l'Athlète</b>",
    ...(card.athleteAway
      ? ["🧳 En déplacement ce soir : rien à préparer"]
      : [
          `${a.starchG !== null ? `${a.starchG} g de ${esc(a.starchLabel?.toLowerCase() ?? "féculents")}, poids cuit · ` : ""}${a.proteinG} g de protéines`,
          ...(a.completeDish ? [esc(a.completeDish)] : []),
          ...(a.vegetables ? [esc(a.vegetables)] : []),
          ...(a.lowFat ? ["Peu de matières grasses"] : []),
          ...(card.lateReturn ? [`⏰ Rentre tard (« ${esc(card.lateReturn.session)} » jusqu'à ${card.lateReturn.sessionEnd}) : dîner à <b>${card.lateReturn.dinnerTime}</b>, à garder au chaud`] : []),
        ]),
    ...(card.tomorrowMorning.length ? ["", "<b>Avant de dormir</b>", ...card.tomorrowMorning.map((s) => `🧊 ${esc(s)}`)] : []),
  ];
  return { text: lines.join("\n") };
}

/** Alerte Athlète après un zap : ce qui a changé. */
export function zapAlert(
  title: string,
  before: DayPlan,
  after: DayPlan,
  when: "aujourd'hui" | "demain" = "aujourd'hui",
  kind: "zap" | "unzap" = "zap",
  /** Plats complets du jour concerné : pas de grammage de féculents à annoncer. */
  completeSlots: ReadonlySet<string> = new Set(),
): OutgoingMessage {
  const lines = [kind === "zap" ? `❌ <b>« ${esc(title)} » zappée</b> (${when})` : `↩️ <b>« ${esc(title)} » rétablie</b> (${when})`];
  const b = before.classification.color;
  const a = after.classification.color;
  const day = when === "demain" ? "Demain" : "Aujourd'hui";
  lines.push(b !== a ? `${day} : ${COLOR_EMOJI[b]} ${COLOR_NAME[b]} → ${COLOR_EMOJI[a]} ${COLOR_NAME[a]}` : `${day} : couleur inchangée (${COLOR_EMOJI[a]} ${COLOR_NAME[a]})`);
  for (const slot of ["dejeuner", "diner"] as const) {
    const x = before.intakes.find((i) => i.kind === slot)?.starch?.value;
    const y = after.intakes.find((i) => i.kind === slot)?.starch?.value;
    if (x !== y && y !== undefined && !completeSlots.has(slot) && !after.intakes.find((i) => i.kind === slot)?.locked)
      lines.push(`${slot === "dejeuner" ? "Déjeuner" : "Dîner"}${when === "demain" ? " de demain" : ""} : ${x ?? "—"} g → <b>${y} g</b> de féculents cuits`);
  }
  for (const kind of ["tampon", "tampon_seance", "shaker", "pont"] as const) {
    const n0 = before.intakes.filter((i) => i.kind === kind).length;
    const n1 = after.intakes.filter((i) => i.kind === kind).length;
    const label = { tampon: "Tampon avant la séance", tampon_seance: "Mini-tampon pré-séance", shaker: "Shaker post-effort", pont: "Pont liquide" }[kind];
    if (n1 < n0) lines.push(`${label} supprimé`);
    if (n1 > n0) lines.push(`${label} ajouté`);
  }
  if (before.intraFueling.length > after.intraFueling.length) lines.push("Fueling intra-effort supprimé");
  if (before.intraFueling.length < after.intraFueling.length) lines.push("Fueling intra-effort ajouté");
  if (before.j1.active && !after.j1.active) lines.push("Anticipation J-1 du dîner annulée");
  if (!before.j1.active && after.j1.active) lines.push("Anticipation J-1 du dîner rétablie");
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

/** Bilan du dimanche (avant le batch) : les réussites d'abord, puis une seule chose à ajuster. */
export function weeklySummaryMessage(summary: WeeklySummary, nextWeekMenuReady: boolean | "vacances", motivation: readonly string[] = [], body: readonly string[] = []): OutgoingMessage {
  const r = weekReview(summary);
  const lines = ["📊 <b>Bilan de la semaine</b>", "", "👏 <b>Réussi</b>", ...r.wins.map((l) => `• ${esc(l)}`)];
  if (r.adjust) lines.push("", "🎯 <b>Une seule chose à ajuster</b>", esc(r.adjust));
  lines.push("", `• ${esc(r.energy)}`, `• ${esc(menuReadyLine(nextWeekMenuReady))}`);
  // Suivi « m'affiner » : tendances seulement (poids moyen sur 7 jours, tour de taille).
  if (body.length) lines.push("", "📏 <b>Suivi</b>", ...body.map((l) => `• ${esc(l)}`));
  if (motivation.length) lines.push("", ...motivation.map(esc));
  return { text: lines.join("\n") };
}

const inLabel = (inMin: number) =>
  inMin >= 60 && inMin % 60 === 0 ? `${inMin / 60} h` : inMin > 60 ? `${Math.floor(inMin / 60)} h ${String(inMin % 60).padStart(2, "0")}` : `${inMin} min`;

/** 4 prises validées le lendemain d'un jour manqué. */
export const comebackMessage = (): OutgoingMessage => ({
  text: "💪 <b>Bravo pour le retour !</b>\nTes 4 prises sont validées aujourd'hui, après un jour manqué. C'est cette reprise qui fait la régularité.",
});

/**
 * Rappels d'une séance prévue. « Préparation » (1 h avant) : fueling et prise qui précède.
 * « Départ » (5 min avant) : c'est l'heure, avec un mantra. Les deux ont un bouton pour zapper ; une séance
 * faite se valide seule avec intervals.icu.
 */
export function sessionReminderMessage(r: SessionReminder, plan: DayPlan, now: LocalNow, motivation: readonly string[] = []): OutgoingMessage {
  const inMin = Math.max(1, toMinutes(r.start) - toMinutes(now.time));
  const when = `${r.timed ? r.start : `vers ${r.start} (créneau estimé)`} · ${formatDuration(r.durationMin)}`;
  const mantra = motivation.length ? ["", ...motivation.map(esc)] : [];
  const keyboard = { inline_keyboard: [[{ text: "❌ Zapper cette séance", callback_data: `zap:${r.workoutId}` }]] };
  if (r.stage === "go") return { text: [`🚀 <b>C'est l'heure : ${esc(r.title)}</b>`, `Départ dans ${inLabel(inMin)} (${when})`, ...mantra].join("\n"), keyboard };
  const lines = [`⏰ <b>Dans ${inLabel(inMin)} : ${esc(r.title)}</b>`, when];
  const fuel = plan.intraFueling.find((f) => String(f.workoutId) === r.workoutId);
  if (fuel) {
    lines.push(`⚡ ${shortFuel(fuel)}`);
    const { energy } = fuelingText(fuel);
    if (energy) lines.push(energy);
  }
  const before = plan.intakes.filter((i) => toMinutes(i.time) <= toMinutes(r.start) && toMinutes(i.time) >= toMinutes(now.time)).at(-1);
  if (before) lines.push(`🍽 Avant : ${esc(before.label)} à ${before.time}`);
  return { text: [...lines, ...mantra].join("\n"), keyboard };
}

/** Rappel « quoi manger » avant une prise liée à une séance : quoi, combien, et la case à cocher. */
export function intakeReminderMessage(r: IntakeReminder, recipes: DayRecipes, date: string): OutgoingMessage {
  const i = r.intake;
  const isMeal = !!recipes[i.kind as MealSlot] || i.kind in MEAL_KIND;
  const lines = [`🍽 <b>${i.time} · ${esc(i.label)}</b>`, intakeContent(i, recipes)];
  const flags = [
    i.postEffort ? "juste après ta séance" : null,
    i.lowFat ? "peu de matières grasses" : null,
    i.cookedVegInsteadOfRaw ? "légumes cuits, pas de crudités" : null,
  ].filter(Boolean).join(", ");
  if (flags) lines.push(`${flags[0]!.toUpperCase()}${flags.slice(1)}`);
  const row = [checkButton(date, { key: r.key, label: isMeal ? "Mangé" : "Pris", state: "todo" })];
  if (isMeal) row.push({ text: "🔀 Autre", callback_data: `chk:alt:${date}:${r.key}` });
  row.push({ text: "❌ Zapper", callback_data: `chk:skip:${date}:${r.key}` });
  return { text: lines.join("\n"), keyboard: { inline_keyboard: [row] } };
}
const MEAL_KIND: Record<MealSlot, true> = { petit_dejeuner: true, dejeuner: true, collation: true, diner: true };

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

/** « Faim et énergie » : quatre réponses, une touche. */
const feelingRows = (date: string): InlineButton[][] =>
  [FEELINGS.slice(0, 2), FEELINGS.slice(2)].map((row) => row.map((f) => ({ text: FEELING_LABEL[f], callback_data: `feel:${f}:${date}` })));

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
    menuReady ? "Ton menu est prêt." : "Pense à générer ton menu dans l'appli.",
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
  "/today — ta journée en bref (Athlète)",
  "/cocher — cocher tes prises et ton mouvement (Athlète)",
  "/autre — noter que tu as mangé autre chose, ou un extra (Athlète)",
  "/sac — check-list du sac de bureau (Athlète)",
  "/conjoint — carte du dîner de ce soir",
  "/sos — fiches secours (placard, batch express, bureau)",
  "Vacances : dans l'appli, Menu puis Vacances",
].join("\n");
