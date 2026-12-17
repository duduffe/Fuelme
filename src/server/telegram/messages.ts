import { cookLine, type ConjointCard } from "@/domain/conjoint";
import { mealCourses } from "@/domain/courses";
import { dairyDessertG, officeBag } from "@/domain/daySummary";
import { starchPortionG } from "@/domain/starchPortion";
import { fuelingText } from "@/domain/fuelingText";
import type { EveningTask } from "@/domain/eveningTasks";
import { STARCH_INFO, TRAVEL, clearWheyPowderG } from "@/domain/constants";
import { RECOVERY_RULES } from "@/domain/recovery";
import { PAUSE_TEXT } from "@/domain/goal";
import { weeklySummaryLines, type WeeklySummary } from "@/domain/weeklySummary";
import type { DayPlan, Intake } from "@/domain/dayPlan";
import type { Recipe } from "@/domain/recipe.schema";
import type { SessionEval } from "@/domain/sessions";
import type { IntakeReminder, SessionReminder } from "@/domain/motivation";
import { isoWeekday, toMinutes, type LocalNow } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { COLOR_EMOJI, COLOR_NAME, esc, type InlineKeyboard, type OutgoingMessage } from "./format";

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

/** « Bureau 🏢 · 🚲 Vélotaf », « Télétravail 🏠 », « Déplacement 🧳 ». */
export function modeLabel(plan: DayPlan): string {
  if (plan.isTravelDay) return "Déplacement 🧳";
  if (!plan.isOfficeDay) return "Télétravail 🏠";
  return `Bureau 🏢 · ${plan.commute === "voiture" ? "🚗 Voiture" : "🚲 Vélotaf"}`;
}

export function athleteKeyboard(plan: DayPlan, canZap: boolean): InlineKeyboard | undefined {
  const row = [];
  if (plan.isOfficeDay) row.push({ text: "🏠 Passer en Télétravail", callback_data: `office:tt:${plan.date}` });
  const rows = [row];
  if (plan.commute)
    rows.push([
      plan.commute === "voiture"
        ? { text: "🚲 Passer en Vélotaf", callback_data: `commute:velotaf:${plan.date}` }
        : { text: "🚗 Passer en Voiture", callback_data: `commute:voiture:${plan.date}` },
    ]);
  if (canZap) row.push({ text: "❌ Zapper une séance", callback_data: `zap:d:${plan.date}` });
  // Bouton transport sur sa propre ligne (lisible sur iPhone).
  const kept = rows.filter((r) => r.length > 0);
  return kept.length ? { inline_keyboard: kept } : undefined;
}

/** Brief Athlète de 06h15 (et /today). */
export function morningBrief(
  plan: DayPlan,
  recipes: DayRecipes,
  canZap: boolean,
  extras: { oil?: { text: string; status: string } | null; allergy?: readonly string[]; motivation?: readonly string[]; thawMorning?: readonly string[]; creatineG?: number | null } = {},
): OutgoingMessage {
  const c = plan.classification;
  const lines = [
    ...(extras.allergy ?? []).map((a) => `<b>${esc(a)}</b>\n`),
    `${COLOR_EMOJI[c.color]} <b>${COLOR_NAME[c.color]}${c.kind === "jaune_force" ? " musculation" : c.kind === "jaune_endurance" ? " endurance" : ""}</b> · ${modeLabel(plan)} · ${dayLabel(plan.date)}`,
    `TSS cardio ${Math.round(c.cardioTss)}${c.anyTssEstimated ? " (estimé)" : ""}`,
  ];
  const deficit = plan.targets.energy.deficitKcal;
  if (deficit[1] > 0) lines.push(`Déficit visé : −${deficit[0] === deficit[1] ? deficit[0] : deficit.join(" à −")} kcal`);
  const pause = plan.targets.energy.goal.reasons.filter((r) => r !== "reglage");
  if (pause.length) lines.push(`Pas de déficit : ${esc(pause.map((r) => PAUSE_TEXT[r]).join(", "))}`);
  if (extras.creatineG) lines.push(`💊 Créatine : ${String(extras.creatineG).replace(".", ",")} g (avec un repas)`);
  for (const t of extras.thawMorning ?? []) lines.push(`🧊 <b>${esc(t)}</b>`);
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
    lines.push(`⚡ ${t.title}`, `   ${t.carbs}`, `   ${t.sodium}`);
  }
  if (plan.isOfficeDay) {
    // Même contenu que « Dans mon sac » de l'appli (`officeBag`) : dessert laitier, tampons, shaker, glucides de séance, électrolytes.
    const bag = officeBag(plan, recipes).map((l) => `☐ ${esc(l)}`);
    lines.push("", "<b>Sac bureau</b>", ...bag);
  }
  const m = plan.movement;
  lines.push("", `<b>Mouvement</b> : ${MOVEMENT[m.mode]}${m.mode !== "covered" ? " — 15 à 20 min" : ""}${m.status === "done" ? " ✅" : ""}`);
  if (extras.motivation?.length) lines.push("", ...extras.motivation.map(esc));
  return { text: lines.join("\n"), keyboard: athleteKeyboard(plan, canZap) };
}

export function movementReminder(plan: DayPlan, inMinutes = 30): OutgoingMessage {
  const m = plan.movement;
  const fait = m.mode === "fast_walk" ? "✅ Fait Marche" : "✅ Fait Run/Walk";
  return {
    text: `🏃 <b>Mouvement dans ${inMinutes} min</b> : ${MOVEMENT[m.mode]} — 15 à 20 min\n<i>${esc(m.reasons.join(" · "))}</i>`,
    keyboard: {
      inline_keyboard: [[
        { text: fait, callback_data: `move:done:${plan.date}` },
        { text: "❌ Zappé", callback_data: `move:skip:${plan.date}` },
      ]],
    },
  };
}

/** Rappel Athlète de 18h00 : anticipation J+1, dîner de ce soir, préparation de demain. */
/** Tâches de cuisine du soir (étape 5) et minutes disponibles ce soir. */
export interface Tonight {
  tasks: readonly EveningTask[];
  totalMin: number;
  minutes: number;
}

export function eveningBrief(
  today: DayPlan,
  tomorrow: DayPlan,
  card: ConjointCard,
  tomorrowRecipes: DayRecipes,
  motivation: readonly string[] = [],
  tonight: Tonight | null = null,
): OutgoingMessage {
  const t = tomorrow.classification;
  const lines = [`🌙 <b>Demain</b> : ${COLOR_EMOJI[t.color]} ${COLOR_NAME[t.color]} · ${modeLabel(tomorrow)}`];
  const snack = tomorrow.intakes.find((i) => i.kind === "collation");
  const advanced = snack?.notes.find((n) => n.startsWith("Avancée à"));
  if (snack && advanced) lines.push(`🍎 Collation avancée à <b>${snack.time}</b> : ${esc(advanced.replace(/^Avancée à \S+ \(prévue à [^)]+\) : /, ""))}`);
  lines.push(...(tomorrow.sessions.length ? tomorrow.sessions.map(sessionLine) : ["Aucune séance prévue"]));
  const d = today.intakes.find((i) => i.kind === "diner");
  for (const a of card.allergyAlerts) lines.push("", `<b>${esc(a)}</b>`);
  lines.push("", "<b>Dîner de ce soir</b>");
  if (today.j1.active) lines.push(`⬆️ Anticipation J-1 : ${esc(today.j1.reason ?? "")}`);
  if (card.athletePlate.completeDish) lines.push(esc(card.athletePlate.completeDish));
  else if (d?.starch) lines.push(`${card.athletePlate.starchG ?? d.starch.value} g de ${esc(card.athletePlate.starchLabel?.toLowerCase() ?? "féculents")} cuits`);
  if (card.athletePlate.vegetables) lines.push(esc(card.athletePlate.vegetables));
  if (d?.lowFat) lines.push("Pauvre en graisses (grosse séance demain matin)");
  const dinnerTask = tonight?.tasks.find((t) => t.kind === "diner");
  if (dinnerTask) lines.push(`🍳 ${esc(dinnerTask.text)}`);
  for (const m of tonight?.tasks.filter((t) => t.kind === "minibatch") ?? []) lines.push(`🥘 ${esc(m.text)}`);
  if (tonight && tonight.totalMin > tonight.minutes)
    lines.push(`⚠️ ${tonight.totalMin} min de cuisine prévues pour ${tonight.minutes} min ce soir : avancer la boîte de demain ou échanger le dîner (« Changer » dans Menu)`);
  lines.push("", ...preparationLines(tomorrow, card, tomorrowRecipes, tonight?.tasks.find((t) => t.kind === "boite") ?? null));
  for (const e of tonight?.tasks.filter((t) => t.kind === "oeufs") ?? []) lines.push(`🥚 ${esc(e.text)}`);
  if (motivation.length) lines.push("", ...motivation.map(esc));

  return { text: lines.join("\n") };
}

/**
 * « À préparer pour demain » (18h00) : assemblage concret — boîte bureau pesée selon la couleur de
 * demain, plats à sortir du congélateur, tampons, sac (shaker, fueling) ou kit nomade.
 */
export function preparationLines(tomorrow: DayPlan, card: ConjointCard, recipes: DayRecipes, boxTask: EveningTask | null = null): string[] {
  const out: string[] = card.tomorrowMorning.map((s) => `🧊 ${esc(s)}`);
  const intake = (k: string) => tomorrow.intakes.find((i) => i.kind === k);
  if (tomorrow.isTravelDay) {
    out.push(`🧳 Déplacement demain : préparer le kit nomade (${esc(TRAVEL.kit.replace(/^Kit nomade : /, ""))})`);
  } else if (tomorrow.isOfficeDay) {
    const lunch = intake("dejeuner");
    const r = recipes.dejeuner;
    const starch = r?.lego?.starch_options[0];
    out.push(
      `🍱 Boîte bureau${r ? ` : ${esc(r.title)}` : " (pas de plat planifié)"}${r?.starch_included ? " (plat complet, féculent inclus)" : lunch?.starch ? ` + peser ${starchPortionG(lunch.starch.value, starch)} g de ${esc((starch ? STARCH_INFO[starch].label : "féculents").toLowerCase())} cuits (${COLOR_NAME[lunch.starch.color]})` : ""}${boxTask ? (boxTask.min > 0 ? ` — à assembler ce soir (≈ ${boxTask.min} min)` : " — mettre de côté une portion du dîner") : ""}`,
    );
    const dessert = dairyDessertG(r);
    if (dessert > 0) out.push(`🥛 Dessert du déjeuner : ${dessert} g de skyr ou de fromage blanc (ou 1 yaourt, ou 20 g de fromage), pour la leucine`);
    for (const slot of ["petit_dejeuner", "collation"] as const) {
      const x = recipes[slot];
      if (x) out.push(`🥡 ${slot === "petit_dejeuner" ? "Petit-déjeuner" : "Collation"} à emporter : ${esc(x.title)}`);
    }
  }
  // Séance de demain sans horaire dans intervals.icu : l'heure des repas repose sur une supposition.
  for (const u of tomorrow.untimed?.today ?? [])
    out.push(`⏰ Sans horaire dans intervals.icu : « ${esc(u.title)} ». Je suppose ${u.start.replace(":", " h ")} : renseigne l'heure pour des repas à la bonne heure`);
  const tampon = intake("tampon");
  if (tampon) out.push(`🍌 Tampon de ${tampon.time} : ${esc(tampon.notes[0]?.split(" — ")[0] ?? "")}`);
  const mini = intake("tampon_seance");
  if (mini) out.push(`🥄 Mini-tampon de ${mini.time} : ${esc(mini.notes[0]?.split(" — ")[0] ?? "")}`);
  const shaker = intake("shaker");
  if (shaker && (tomorrow.isOfficeDay || tomorrow.isTravelDay)) out.push(`🥤 Shaker + ${clearWheyPowderG(shaker.protein.value)} g de Clear Whey (${shaker.protein.value} g de protéines) dans le sac`);
  for (const f of tomorrow.intraFueling) {
    const t = fuelingText({ ...f, title: esc(f.title) });
    out.push(`⚡ ${t.title} : ${f.totalCarbsG.join("–")} g de glucides (gels / boisson) ; ${t.sodium.replace("Sodium : ", "sodium ")}`);
  }
  if (tomorrow.isOfficeDay && !tomorrow.isTravelDay) out.push("💧 Électrolytes dans le sac");
  return out.length ? ["<b>À préparer pour demain</b>", ...out] : ["Rien de particulier à préparer pour demain"];
}

/** Carte Conjoint (17h30, /conjoint, alerte si le dîner change). */
export function conjointMessage(card: ConjointCard, date: string, title = "🍽 Dîner de ce soir"): OutgoingMessage {
  const a = card.athletePlate;
  const lines = [
    `<b>${title}</b> · ${dayLabel(date)}`,
    ...card.allergyAlerts.map((a) => `\n<b>${esc(a)}</b>`),
    ...(card.partnerAtDinner ? [] : ["", "ℹ️ Agenda : tu n'es pas au dîner ce soir"]),
    ...(card.dinnerHasEggs && card.allergyAlerts.length === 0 ? ["🥚 <b>Plat contenant des œufs (prévu car tu es noté absent) : ne pas en manger.</b>"] : []),
    ...(card.lateReturn
      ? ["", `⏰ <b>Retour tardif de l'Athlète</b> : « ${esc(card.lateReturn.session)} » jusqu'à ${card.lateReturn.sessionEnd} → son dîner à <b>${card.lateReturn.dinnerTime}</b> (au lieu de ${card.lateReturn.plannedTime}). Garder son assiette au chaud.`]
      : []),
    "",
    "<b>1. Socle commun famille</b>",
    esc(card.familyBase.dish ?? "Pas de plat planifié"),
    ...(card.familyBase.reheat ? [`Réchauffage : ${esc(card.familyBase.reheat)}`] : []),
    ...(card.familyBase.cook
      ? [`<b>${esc(cookLine(card.familyBase.cook))}</b>`, ...card.familyBase.cook.steps.map((l) => esc(l))]
      : []),
    "",
    "<b>2. Assiette Athlète (Lego)</b>",
    ...(card.athleteAway
      ? ["🧳 Athlète en déplacement ce soir : pas d'assiette à préparer"]
      : [
          `${a.proteinG} g de protéines${a.starchG !== null ? ` · ${a.starchG} g de ${esc(a.starchLabel?.toLowerCase() ?? "féculents")} cuits, pesés à part` : ""}`,
          ...(a.completeDish ? [esc(a.completeDish)] : []),
          ...(a.bread ? [`<i>Pour saucer : ${esc(a.bread)}</i>`] : []),
          ...(a.vegetables ? [esc(a.vegetables)] : []),
          ...(a.lowFat ? ["Pauvre en graisses"] : []),
          ...(card.oil ? [`🫒 ${esc(card.oil)}`] : []),
        ]),
    "",
    "<b>3. Demain matin</b>",
    ...(card.tomorrowMorning.length ? card.tomorrowMorning.map((s) => `🧊 ${esc(s)}`) : ["Rien à sortir du congélateur"]),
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

export function sosMessage(recipes: readonly (Pick<Recipe, "title" | "sos_kind" | "steps_md" | "prep_active_min" | "temps_cuisson_autonome_min"> & { egg_status?: Recipe["egg_status"] })[]): OutgoingMessage {
  const order = ["placard_5min", "batch_express_35min", "secours_bureau"];
  const sorted = [...recipes].sort((a, b) => order.indexOf(a.sos_kind ?? "") - order.indexOf(b.sos_kind ?? ""));
  if (!sorted.length) return { text: "Aucune fiche SOS dans le catalogue." };
  return {
    text: sorted
      .map((r) => `🆘 <b>${esc(r.title)}</b> (${r.prep_active_min + r.temps_cuisson_autonome_min} min)${EGG_MARK[r.egg_status ?? ""] ?? ""}\n${esc(r.steps_md)}`)
      .join("\n\n"),
  };
}

/** Bilan du dimanche (avant le batch). */
export function weeklySummaryMessage(summary: WeeklySummary, nextWeekMenuReady: boolean, motivation: readonly string[] = [], body: readonly string[] = []): OutgoingMessage {
  const lines = ["📊 <b>Bilan de la semaine</b>", "", ...weeklySummaryLines(summary, nextWeekMenuReady).map((l) => `• ${esc(l)}`)];
  // Suivi « m'affiner » : tendances seulement (poids moyen sur 7 jours, tour de taille).
  if (body.length) lines.push("", "📏 <b>Suivi</b>", ...body.map((l) => `• ${esc(l)}`));
  if (motivation.length) lines.push("", ...motivation.map(esc));
  return { text: lines.join("\n") };
}

const inLabel = (inMin: number) =>
  inMin >= 60 && inMin % 60 === 0 ? `${inMin / 60} h` : inMin > 60 ? `${Math.floor(inMin / 60)} h ${String(inMin % 60).padStart(2, "0")}` : `${inMin} min`;

/**
 * Rappels d'une séance prévue. « Préparation » (1 h avant) : heure, fueling, prise qui précède, enjeu
 * du jour et mantra. « Départ » (5 min avant) : c'est l'heure de se mettre en route, avec un mantra.
 */
export function sessionReminderMessage(r: SessionReminder, plan: DayPlan, now: LocalNow, motivation: readonly string[] = []): OutgoingMessage {
  const inMin = Math.max(1, toMinutes(r.start) - toMinutes(now.time));
  const when = `${r.timed ? r.start : `vers ${r.start} (créneau estimé)`} · ${r.durationMin} min`;
  if (r.stage === "go") {
    const lines = [`🚀 <b>C'est l'heure : ${esc(r.title)}</b>`, `Départ dans ${inLabel(inMin)} (${when}). On se met en route !`];
    const mantra = motivation.filter((l) => l.startsWith("💬"));
    if (mantra.length) lines.push("", ...mantra.map(esc));
    return { text: lines.join("\n") };
  }
  const lines = [`⏰ <b>Dans ${inLabel(inMin)} : ${esc(r.title)}</b>`, when];
  const fuel = plan.intraFueling.find((f) => String(f.workoutId) === r.workoutId);
  if (fuel) {
    const t = fuelingText({ ...fuel, title: esc(fuel.title) });
    lines.push(`⚡ ${t.carbs}`, `🧂 ${t.sodium}`);
  }
  const before = plan.intakes.filter((i) => toMinutes(i.time) <= toMinutes(r.start) && toMinutes(i.time) >= toMinutes(now.time)).at(-1);
  if (before) lines.push(`🍽 Avant : ${esc(before.label)} à ${before.time}`);
  if (motivation.length) lines.push("", ...motivation.map(esc));
  return { text: lines.join("\n") };
}

/** Rappel « quoi manger » avant une prise liée à une séance : la prise, sa dose, le plat et la consigne. */
export function intakeReminderMessage(r: IntakeReminder, recipes: DayRecipes, now: LocalNow): OutgoingMessage {
  const i = r.intake;
  const inMin = Math.max(0, toMinutes(i.time) - toMinutes(now.time));
  const recipe = recipes[i.kind as MealSlot];
  const lines = [`🍽 <b>${inMin > 0 ? `Dans ${inLabel(inMin)}` : "Maintenant"} (${i.time}) : ${esc(i.label)}</b>`];
  const dose = [i.protein.value > 0 ? `${i.protein.value} g de protéines` : null, i.carbsG > 0 ? `${i.carbsG} g de glucides` : null].filter(Boolean);
  if (recipe) lines.push(`${esc(recipe.title)}${dose.length ? ` — ${dose.join(" + ")}` : ""}`);
  else if (dose.length) lines.push(dose.join(" + "));
  if (i.starch) lines.push(recipe?.starch_included ? "Plat complet (féculent inclus)" : `Féculents cuits : ${starchPortionG(i.starch.value, recipe?.lego?.starch_options[0])} g`);
  const flags = [i.lowFat ? "pauvre en graisses" : null, i.cookedVegInsteadOfRaw ? "légumes cuits, pas de crudités" : null, i.postEffort ? "fenêtre post-effort" : null].filter(Boolean);
  if (flags.length) lines.push(flags.join(" · "));
  for (const n of i.notes.slice(0, 2)) lines.push(`<i>${esc(n)}</i>`);
  return { text: lines.join("\n") };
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

export const HELP_TEXT = [
  "<b>Fuelme</b> — commandes",
  "/today — brief du jour (Athlète)",
  "/conjoint — carte du dîner de ce soir",
  "/sos — fiches secours (placard, batch express, bureau)",
].join("\n");
