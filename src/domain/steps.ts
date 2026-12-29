import { spanText, type BatchSpan } from "./batchLive";
import { dishText } from "./batchSteps";
import { COMMUTE_RULES, STARCH_INFO, WALK, clearWheyPowderG } from "./constants";
import { parseSteps } from "./cookView";
import { intakeLogKeys, type DayPlan, type Intake } from "./dayPlan";
import type { BagItem } from "./daySummary";
import { COACH_EASED, easyOrder } from "./easySession";
import { isReadyLunch } from "./fatBudget";
import { hardBoiledEggs, type EveningTask } from "./eveningTasks";
import { bananasText, bottleOf, bottleText, formatDuration, rideBananas } from "./fuelingText";
import { ingredientTexts, isAthleteDessert } from "./ingredientText";
import { BOX_ASSEMBLY_MIN, eveningWorkMin, isAssembly, type MenuRecipe } from "./menu";
import { dishName, plateOf, reheatText, type PlateRecipe } from "./plate";
import { isRawProtein } from "./rawFood";
import type { Recipe } from "./recipe.schema";
import { asideText, shareText, type Serving, type Servings } from "./servings";
import type { SessionEval } from "./sessions";
import { freezeText } from "./shopping";
import { mealKey, needsThaw, starchSourceAt, starchSourceText, type StarchSources } from "./storage";
import { listed, normalizeText, oneWay } from "./text";
import { addDays, clock, fromMinutes, isoWeekday, toMinutes, type HHMM } from "./time";
import type { MealSlot } from "./types";
import { BATCH_TIMES, ONE_STORE_MIN, shoppingMin, shoppingTimes } from "./weekNav";

/**
 * La journée en consignes (Athlète, 24 décembre 2026 : « une fois que j'ai renseigné l'heure de mes séances, je n'ai
 * plus besoin de réfléchir […] c'est un plan que j'ai juste à suivre à la lettre »). Une consigne = une heure, un ordre,
 * des quantités ; jamais de « ou » ni de fourchette. L'accueil montre celle de maintenant et la suivante, Telegram en
 * envoie une à la fois : les deux lisent cette liste.
 */
export type StepKind = "reveil" | "trajet" | "prise" | "seance" | "marche" | "cuisine" | "courses" | "batch" | "soir";

export interface StepLine {
  text: string;
  /** Fiche à ouvrir depuis l'accueil. */
  recipeId?: number;
  /** Comment le préparer : quantités, puis étapes. Replié tant qu'on ne le demande pas. */
  how?: string[];
  /** `how` est une liste (les articles d'un magasin) : toucher la ligne la déplie. */
  list?: true;
}

export interface Step {
  /** Stable dans la journée : bouton « Fait », message déjà envoyé. */
  id: string;
  kind: StepKind;
  time: HHMM;
  /** La consigne quitte « Maintenant » à cette heure, même sans « Fait ». */
  until: HHMM;
  /** L'ordre : « Pars à la muscu ». */
  title: string;
  /** Ce qu'il faut, une chose par ligne. */
  lines: StepLine[];
  /** Prises à noter avec « Fait » (clés de journal). */
  logKeys: string[];
  /** Page où le faire (noter ses mesures). `telegram` : où la trouver, le bot ne connaît pas l'adresse de l'appli. */
  link?: { label: string; href: string; telegram?: string };
  /** Ce que dit le bouton quand « Fait » ne suffit pas (« Tout est acheté »). */
  done?: string;
}

/** Les courses de la semaine, en une consigne : ce qui reste à acheter, magasin par magasin. */
export interface ShoppingTrip {
  href: string;
  stores: { label: string; items: string[] }[];
  /** Fonds de placard utilisés cette semaine-là. */
  pantry: string[];
  /** Viande à congeler en rentrant, un sachet par jour de cuisson. */
  freeze: string[];
  /** Une partie est déjà dans le chariot. */
  started: boolean;
}

/** Le batch de la semaine, en une consigne ; le détail se suit sur sa page. */
export interface BatchDay {
  href: string;
  /** Du début à la dernière boîte. */
  min: number;
  dishes: number;
  starches: number;
  span: BatchSpan;
  /** Déplacé par « Un imprévu ? » : son heure, et la viande congelée la veille, à décongeler juste avant. */
  moved?: { time: HHMM; thaw: readonly string[] } | null;
  /** Viande congelée plus tôt, à mettre au frigo la veille au soir. */
  takeOut?: readonly string[];
  done?: boolean;
  /** Déjà commencé : « étape 5 sur 17 ». */
  running?: { n: number; total: number } | null;
}
/** La suite du batch, le mercredi : ce qui s'y cuit, pour quels jours. */
export interface MidweekBatch extends Pick<BatchDay, "href" | "min" | "span" | "running" | "done"> {
  names: readonly string[];
  days: readonly string[];
}

export type StepDish = NonNullable<PlateRecipe> & Partial<Pick<Recipe, "batch_cooking" | "prep_active_min" | "temps_cuisson_autonome_min" | "eaten_cold" | "reheat_steps" | "steps_md" | "storage" | "ingredients" | "sos_kind" | "appliance" | "oven_temp_c" | "extra_tasks">> & { id: number };
type Dishes = Partial<Record<MealSlot, StepDish | null | undefined>>;

export interface StepsInput {
  plan: DayPlan;
  dishes: Dishes;
  /** Déjeuner tiré du dîner de la veille : déjà cuisiné. */
  lunchIsLeftover: boolean;
  /** Heure du premier message un jour de Bureau. */
  wakeAt: HHMM;
  weighIn: boolean;
  tape: boolean;
  creatineG: number | null;
  /** Jour à venir : son menu n'est pas forcément prêt. */
  later?: boolean;
  /** Retour du bureau à la maison. */
  homeAt: HHMM;
  /** Le conjoint dîne à la maison : il finit le dîner les soirs de Bureau. */
  partnerHome: boolean;
  /** Tâches de ce soir (`eveningTasks`). */
  tasks: readonly EveningTask[];
  /** Resto ce soir (« Un imprévu ? ») : déjà noté, rien à préparer. */
  dinnerOut?: boolean;
  /** Repas du jour notés « autre chose » : plus rien à cuisiner pour eux. */
  eatenOtherwise?: ReadonlySet<string>;
  /** Où attend le féculent de chaque repas (`mealKey`). */
  starchFrom?: StarchSources;
  /** Quantités de chaque repas, part à garder et part de l'Athlète. Absent : celles de la fiche. */
  servings?: Servings;
  /** Départ en séance, minutes avant le début. */
  goMin: number;
  /** Courses ou batch du jour. */
  trip?: ShoppingTrip | null;
  batch?: BatchDay | null;
  midweek?: MidweekBatch | null;
  /** Ce soir pour demain : plats, sac du bureau (vide à la maison), séances sans horaire (placées d'office), vacances, courses ou batch. */
  tomorrow: { dishes: Dishes; bag: readonly BagItem[]; untimed?: readonly { title: string; start: HHMM }[]; vacation?: boolean; tripAt?: HHMM | null; batch?: { at: HHMM; min: number; takeOut?: readonly string[] } | null };
}

/** Durées et seuils de la liste. */
export const STEP_RULES = {
  /** Trajet entre la maison et le bureau. */
  commuteMin: COMMUTE_RULES.inboundDurationMin,
  /** Une séance qui finit après cette heure un jour de Bureau se fait sur le chemin du retour. */
  eveningFrom: "17:00" as HHMM,
  /** Préparation du lendemain : après le dîner, jamais avant cette heure. */
  prepAt: "20:00" as HHMM,
  prepAfterDinnerMin: 30,
  /** Entre le retour des courses et le repas qui suit : le temps de ranger. */
  putAwayMin: 15,
  /** Un repas qui tomberait au début des courses se prend avant de partir. */
  mealBeforeTripMin: 30,
  /** Dernier jour de vacances : à acheter sur la route, d'ici le soir. */
  wayBackAt: "12:00" as HHMM,
  /** La suite du batch, le mercredi : elle commence deux heures avant le dîner. */
  midweekBeforeDinnerMin: 120,
  /** Une prise reste à l'écran ce temps-là, sauf si la consigne suivante arrive avant. */
  intakeShownMin: 60,
  /** La gourde se prépare avec l'en-cas s'il est pris dans ce délai avant la séance, sinon à part. */
  bottleWithSnackMin: 120,
  bottleBeforeLeavingMin: 15,
  /** Consigne en retard (serveur arrêté) : envoyée si elle date de moins d'une heure. */
  catchUpMin: 60,
  /** Courses et batch laissent ce temps avant une séance : l'en-cas, puis se changer. */
  beforeSessionMin: 45,
  /** « Hier : journée suivie » est proposé jusque-là ; ensuite, hier est compté comme prévu au frigo. */
  yesterdayUntil: "12:00" as HHMM,
} as const;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const MEAL_NAME: Record<MealSlot, string> = { petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation", diner: "dîner" };
const isMealSlot = (k: Intake["kind"]): k is MealSlot => k in MEAL_NAME;
const isMain = (slot: MealSlot): slot is "dejeuner" | "diner" => slot === "dejeuner" || slot === "diner";
/** Pas de menu cette semaine-là : un petit repas simple, toujours possible. */
const NOTHING_PLANNED = {
  petit_dejeuner: "300 g de skyr 0 %, 1 fruit et 40 g de flocons d'avoine.",
  collation: "250 g de skyr 0 % et 1 fruit.",
} as const;

/** À préparer la veille au soir, même à la maison : la fiche dit « La veille : … ». */
export const madeTheNightBefore = (d: Pick<StepDish, "steps_md">): boolean => /\bla veille\s*:/i.test(d.steps_md ?? "");

/** Minutes devant les fourneaux ; 0 pour un plat du batch. Les œufs durs sont déjà cuits de la veille. */
const workMin = (d: StepDish) => eveningWorkMin(hasBoiledEggs(d) ? { ...d, temps_cuisson_autonome_min: 0 } : d);
/** D'où sort le féculent de ce repas, quand il faut le dire : « à cuire : 65 g avant cuisson, 25 min ». */
function starchNote(d: StepDish, starchG: number, { starchFrom }: Pick<StepsInput, "starchFrom">, key: string, cookedNow: boolean): { text: string; min: number } | null {
  const source = starchG > 0 ? starchSourceAt(d, key, starchFrom, cookedNow) : undefined;
  const kind = d.lego?.starch_options?.[0] ?? "riz_basmati";
  return source ? { text: starchSourceText(source, starchG, kind), min: source === "a_cuire" ? STARCH_INFO[kind].cookMin : 0 } : null;
}
const hasBoiledEggs = (d: Pick<StepDish, "title" | "batch_cooking" | "ingredients">) => hardBoiledEggs([{ title: d.title, batch_cooking: d.batch_cooking, ingredients: d.ingredients as never }]) !== null;

/** « 305 g de skyr 0 %, 1 pomme, 10 g d'amandes » : ce qu'il faut sortir. */
export const neededText = (d: { ingredients?: Serving["ingredients"] }): string => ingredientTexts(d.ingredients ?? []).join(", ");

const NOT_NOW_RE = /\b(bureau|la veille|se transporte)\b/i;
/** Remarques de la fiche : rien à faire. */
const REMARK_RE = /^(?:sans gluten|ne se garde pas|tr[èe]s pauvre en)\b/i;
/** « Au bureau : … » : la version emportée, qui remplace la dernière étape de la maison. */
const AT_OFFICE_RE = /^au bureau\s*:\s*/i;
/** Étapes de la fiche pour la maison, ou pour le sac du bureau, sans les remarques. */
function stepsFor(d: Pick<StepDish, "steps_md">, office: boolean): string[] {
  const all = parseSteps(d.steps_md).map((s) => s.text.split(/(?<=\.)\s+/).filter((t) => !REMARK_RE.test(t)).join(" ")).filter((t) => t !== "");
  if (!office) return all.filter((t) => !AT_OFFICE_RE.test(t));
  const k = all.findIndex((t) => AT_OFFICE_RE.test(t));
  return k < 0 ? all : [...all.slice(0, Math.max(0, k - 1)), capital(all[k]!.replace(AT_OFFICE_RE, "")), ...all.slice(k + 1)];
}
/** Le four met une dizaine de minutes à chauffer : il s'allume avant tout le reste. L'Air Fry part à froid. */
const ovenFirst = (d: Pick<StepDish, "steps_md" | "appliance" | "oven_temp_c">): string[] =>
  d.appliance?.startsWith("four_") && d.oven_temp_c && !/\b(?:allume|pr[ée]chauff)/i.test(d.steps_md ?? "") ? [`Allume le four à ${d.oven_temp_c} °C.`] : [];
/** « Part Athlète : 1/5 des pizzas », « Assiette Athlète : 150 g de gnocchi » : la consigne du repas dit déjà sa part. */
const PLATE_RE = /^(?:(?:part|portion|assiette) athl[eè]te|ta part)\s*:/i;
/** Étapes de la fiche à suivre à la maison, au moment du repas : sans ce qui ne vaut que pour le bureau ou la veille. */
export function stepsNow(d: Pick<StepDish, "title" | "steps_md" | "batch_cooking" | "ingredients" | "appliance" | "oven_temp_c">): string[] {
  return ovenFirst(d).concat(stepsFor(d, false).flatMap((text) => {
    if (/^dessert de l.athl[eè]te/i.test(text) || (hasBoiledEggs(d) && /^(œ|oe)ufs? durs?\b.*\b10 min\b/i.test(text))) return [];
    const kept = text.replace(/\s*\([^)]*\b(?:bureau|la veille)\b[^)]*\)/gi, "").split(/(?<=\.)\s+/).flatMap((sentence) => {
      if (PLATE_RE.test(sentence)) return [];
      if (!NOT_NOW_RE.test(sentence)) return [sentence];
      const parts = sentence.split(/\s*[;:,]\s+/);
      const good = parts.slice(0, parts.findIndex((p) => NOT_NOW_RE.test(p)));
      return good.length ? [`${good.join(", ")}.`] : [];
    });
    return [oneWay(kept.join(" "))].filter((t) => t !== "");
  }));
}
/** Étapes à faire la veille : à la maison, ce qui se fait « le matin » attend le petit-déjeuner ; pour le bureau, tout part ce soir. */
const stepsTonight = (d: StepDish, office: boolean): string[] =>
  stepsFor(d, office)
    .filter((t) => office || !/\ble matin\b/i.test(t))
    .map((t) => t.replace(/^le matin\s*:\s*/i, ""))
    .filter((t) => !(hasBoiledEggs(d) && /^(œ|oe)ufs? durs?\b.*\b10 min\b/i.test(t)))
    .map((t) => oneWay(capital(t.replace(/^la veille\s*:\s*/i, ""))))
    .filter((t) => t !== "");
/** La boîte d'un plat d'assemblage : tout y va froid, la sauce à part quand la fiche le dit. */
const boxSteps = (d: StepDish): string[] => [
  "Mets tout dans ta boîte, sans rien réchauffer.",
  ...parseSteps(d.steps_md).flatMap(({ text }) => (/petit pot/i.test(text) ? [capital(text.replace(/^bo[iî]te bureau\s*:\s*/i, ""))] : [])),
];
const stepsThisMorning = (d: StepDish): string[] => stepsFor(d, false).filter((t) => /\ble matin\b/i.test(t)).map((t) => oneWay(capital(t.replace(/^le matin\s*:\s*/i, ""))));

/** Mise en route d'un légume surgelé au micro-ondes ; le reste suit la quantité (notices Samsung et Bosch, paquets Bonduelle). */
const MICROWAVE_START_MIN = 3.5;
/** « Haricots verts encore surgelés : 14 min au micro-ondes » vaut pour toute la fiche : moins de minutes pour moins de légumes. */
const microwaveFor = (text: string, ratio: number): string =>
  /encore surgel/i.test(text)
    ? text.replace(/\b(\d{2}) min(?= au micro-ondes)/, (_, n) => `${Math.round(MICROWAVE_START_MIN + (Number(n) - MICROWAVE_START_MIN) * ratio)} min`)
    : text;
const weight = (list: readonly { name: string; quantity: number; unit: string }[] = []) => list.reduce((s, i) => s + (i.unit === "piece" || isAthleteDessert(i.name) ? 0 : i.quantity), 0);

/** Ce qu'il faut sortir pour ce repas-là, puis les étapes. */
export const withNeeds = (d: Pick<StepDish, "ingredients">, steps: readonly string[], serving?: Serving): string[] => {
  const needs = neededText(serving ?? d);
  const ratio = serving && weight(d.ingredients) > 0 ? weight(serving.ingredients) / weight(d.ingredients) : 1;
  return [...(needs ? [`Il te faut : ${needs}.`] : []), ...steps.map((t) => microwaveFor(t, ratio))];
};

/** « Par portion : 3 muffins, 3 galettes de riz, 1 banane. » : ce qu'on mange d'une fournée du batch. */
const portionOf = (d: StepDish): string | null => (d.batch_cooking === false ? null : (/\bpar (?:portion|collation)\s*:\s*([^.]+)\./i.exec(d.steps_md ?? "")?.[1] ?? null));

/** Ce que la fiche garde pour le moment du repas ; les boîtes du catalogue sont complètes, celles d'une fiche à soi pas toujours. */
const servingLines = (d: StepDish): StepLine[] =>
  d.batch_cooking === false || !d.appliance ? [] : dishText({ title: d.title, steps_md: d.steps_md ?? "", appliance: d.appliance, temps_cuisson_autonome_min: d.temps_cuisson_autonome_min ?? 0, extra_tasks: d.extra_tasks ?? [] }).serving.map((text) => ({ text }));

/** Quoi sortir du congélateur : la viande ou le poisson d'un plat à cuisiner, sinon la portion du plat. */
function thawOrder(d: StepDish): StepLine {
  const raw = d.batch_cooking === false ? d.ingredients?.find((i) => isRawProtein(i.name))?.name : undefined;
  return { text: `Sors du congélateur et mets au frigo : ${raw ? `${raw}, pour ` : ""}« ${dishName(d.title)} ».` };
}

const GENERIC_TITLES = ["musculation", "muscu", "hiit", "natation", "velo", "marche", "marche/course", "course", "course a pied", "home trainer", "renforcement"];
function sessionOrder(e: SessionEval): string {
  const { discipline, title } = e.workout;
  if (/hiit/i.test(title)) return "Fais ton HIIT";
  if (discipline === "strength") return "Pars à la muscu";
  if (discipline === "swim") return "Va nager";
  if (discipline === "walk") return "Pars marcher";
  if (discipline === "run") return /marche/i.test(title) ? "Pars pour ta marche/course" : "Pars courir";
  if (discipline === "ride") return /home.?trainer|\bht\b|zwift/i.test(title) ? "Monte sur le home trainer" : "Pars à vélo";
  return "C'est l'heure de ta séance";
}

type Draft = Omit<Step, "until"> & { until?: HHMM };

/** Séances du plan à annoncer : ni vélotaf, ni séance annulée, ni sortie faite sans être prévue. */
export const ownSessions = (plan: Pick<DayPlan, "sessions">) => plan.sessions.filter((e) => e.category !== "commute" && e.category !== "skipped" && !e.workout.unplanned);

/** Séance en cours, pas encore terminée : aucun message tant qu'elle dure. */
export const inSession = (plan: Pick<DayPlan, "sessions">, time: HHMM): boolean =>
  ownSessions(plan).some((e) => e.workout.status === "planned" && toMinutes(e.start) <= toMinutes(time) && toMinutes(time) < toMinutes(e.end));

/** Cette tâche tient-elle à cette heure sans toucher à une séance ni à l'en-cas qui la précède ? */
export const freeSlot = (t: HHMM, min: number, sessions: readonly SessionEval[]): boolean =>
  sessions.every((e) => toMinutes(e.end) <= toMinutes(t) || toMinutes(e.start) - STEP_RULES.beforeSessionMin >= toMinutes(t) + min);
const slotFor = (times: readonly HHMM[], min: number, sessions: readonly SessionEval[]): HHMM => times.find((t) => freeSlot(t, min, sessions)) ?? times[0]!;
/** Heure des courses : le week-end à 10 h, sinon (retour de vacances, batch déplacé) après le travail. */
export function tripTime(plan: Pick<DayPlan, "date" | "sessions" | "isOfficeDay">, homeAt: HHMM): HHMM {
  if (isoWeekday(plan.date) < 6) return plan.isOfficeDay ? fromMinutes(toMinutes(homeAt) - STEP_RULES.commuteMin) : "17:30";
  return slotFor(shoppingTimes(plan.date), shoppingMin(plan.date), ownSessions(plan));
}
/** Dîner d'un soir où les courses se font en rentrant du bureau : le temps d'arriver et de ranger. */
export const dinnerAfterTrip = (homeAt: HHMM): HHMM => fromMinutes(toMinutes(homeAt) - STEP_RULES.commuteMin + ONE_STORE_MIN + STEP_RULES.putAwayMin);
/** Heure du batch : celle où il a été déplacé, sinon 14 h 30, jamais avant la fin des courses du même jour. */
export function batchTime(plan: Pick<DayPlan, "date" | "sessions">, { min, moved }: Pick<BatchDay, "min" | "moved">, tripAt: HHMM | null = null): HHMM {
  if (moved) return moved.time;
  const from = tripAt === null ? 0 : toMinutes(tripAt) + shoppingMin(plan.date);
  const times = BATCH_TIMES.filter((t) => toMinutes(t) >= from);
  return slotFor(times.length ? times : BATCH_TIMES, min, ownSessions(plan));
}

/** Dîner au milieu du batch : la pause, cuisine comprise (`cookAt`), en minutes de la journée ; `null` s'il tombe avant ou après. */
export function dinnerBreak(plan: Pick<DayPlan, "intakes">, at: HHMM, min: number, cookAt?: HHMM): { from: number; to: number } | null {
  const dinner = toMinutes(plan.intakes.find((i) => i.kind === "diner")?.time ?? "00:00");
  return dinner >= toMinutes(at) && dinner < toMinutes(at) + min ? { from: cookAt ? Math.max(toMinutes(at), toMinutes(cookAt)) : dinner, to: dinner + STEP_RULES.prepAfterDinnerMin } : null;
}

/**
 * Vacances : l'appli se tait, sauf pour partir en séance et préparer sa gourde. Le dernier jour, `back` : de quoi manger
 * demain avant les courses, et le sac à préparer.
 */
export function vacationSteps(input: Pick<StepsInput, "plan" | "goMin">, back: { buy: readonly string[]; bag: Step } | null = null): Step[] {
  const sessions = ownSessions(input.plan);
  const out = sessionSteps(input, sessions);
  addBottles(input, sessions, out);
  // Après la séance du midi, qui la cacherait.
  const buyAt = sessions.reduce((t, e) => (toMinutes(e.start) - input.goMin <= t + STEP_RULES.intakeShownMin ? Math.max(t, toMinutes(e.end)) : t), toMinutes(STEP_RULES.wayBackAt));
  if (back?.buy.length)
    out.push({ id: "retour", kind: "cuisine", time: fromMinutes(buyAt), until: back.bag.time, title: "En rentrant, achète de quoi manger demain", lines: [{ text: `${capital(back.buy.join(", "))}.` }], logKeys: [] });
  if (back?.bag.lines.length) out.push({ ...back.bag, id: "sac", kind: "cuisine" });
  return arrange(out, sessions);
}

/** La liste des consignes d'une journée, dans l'ordre, jamais deux à la même heure ni une pendant une séance. */
export function daySteps(input: StepsInput): Step[] {
  const { plan, dishes } = input;
  const office = plan.isOfficeDay;
  const bike = plan.commute === "velotaf";
  const sessions = ownSessions(plan);
  // Séance entre le bureau et la maison (piscine du jeudi) : on rentre juste après.
  const onTheWay = office
    ? sessions.filter((e) => toMinutes(e.end) >= toMinutes(STEP_RULES.eveningFrom) && toMinutes(e.start) < toMinutes(input.homeAt)).at(-1)
    : undefined;
  const homeLines: StepLine[] = [];
  const out: Draft[] = [
    ...sessionSteps(input, sessions),
    ...intakeSteps(input, sessions, onTheWay),
  ];
  if (!office) addBottles(input, sessions, out);
  if (office) {
    out.push({
      id: "trajet:aller", kind: "trajet", time: COMMUTE_RULES.outbound, until: fromMinutes(toMinutes(COMMUTE_RULES.outbound) + STEP_RULES.commuteMin),
      title: bike ? "Pars à vélo" : "Pars au bureau", logKeys: [],
      lines: [{ text: "Ton sac est prêt au frigo depuis hier soir." }, ...(input.trip && !bike ? [{ text: "Prends la voiture : tu fais les courses en rentrant." }] : [])],
    });
    const dinner = plan.intakes.find((i) => i.kind === "diner");
    const min = dishes.diner && dinner ? Math.max(workMin(dishes.diner), starchNote(dishes.diner, plateOf(dinner, dishes.diner).starchG, input, mealKey(plan.date, "diner"), true)?.min ?? 0) : 0;
    const partner: StepLine[] = dishes.diner && input.partnerHome && !input.dinnerOut ? [{ text: min > 0 ? `Ton conjoint finit le dîner (${min} min).` : "Ton conjoint réchauffe le dîner." }] : [];
    const goHome = bike ? "Rentre à vélo" : "Rentre à la maison";
    const shaker = onTheWay && out.find((s) => s.kind === "prise" && s.time === onTheWay.end);
    // Les courses se font sur le chemin du retour.
    if (input.trip) homeLines.push(...partner);
    else if (shaker) shaker.lines.push({ text: `Puis ${lower(goHome)}.` }, ...partner);
    else out.push({ id: "trajet:retour", kind: "trajet", time: onTheWay ? onTheWay.end : fromMinutes(toMinutes(input.homeAt) - STEP_RULES.commuteMin), title: goHome, lines: partner, logKeys: [] });
  }
  const tripAt = input.trip ? tripTime(plan, input.homeAt) : null;
  if (input.trip) {
    // Au Bureau, le placard ne se vérifie pas avant de partir.
    const trip = tripStep(office ? { ...input.trip, pantry: [] } : input.trip);
    out.push({ ...trip, time: tripAt!, title: `${trip.title}${office ? " en rentrant" : ""}`, lines: [...trip.lines, ...homeLines] });
    const back = toMinutes(tripAt!) + shoppingMin(plan.date);
    aroundTrip(out, toMinutes(tripAt!), back);
    if (input.trip.freeze.length) out.push(putAwayStep(input.trip.freeze, fromMinutes(back)));
  }
  let batchEnd = 0;
  /** Début, fin, et pause du dîner. */
  const cooking = (at: HHMM, { min, done }: Pick<BatchDay, "min" | "done">) => {
    const pause = input.dinnerOut ? null : dinnerBreak(plan, at, min, out.find((s) => s.id === "cuisine:diner")?.time);
    const end = toMinutes(at) + min + (pause ? pause.to - pause.from : 0);
    if (!done) batchEnd = end;
    return [at, end, pause] as const;
  };
  if (input.batch) out.push(...batchSteps(input.batch, ...cooking(batchTime(plan, input.batch, tripAt), input.batch)));
  // Le jour des courses, la marche attend le retour ; avec le batch le même jour, elle saute.
  const walkAt = plan.movement.start && tripAt ? (input.batch ? null : WALK.afterShopping) : plan.movement.start;
  if (walkAt)
    out.push({ id: "marche", kind: "marche", time: walkAt, until: fromMinutes(toMinutes(walkAt) + WALK.durationMin), title: `Va marcher ${WALK.durationMin} min`, lines: [], logKeys: [] });
  const dinnerAt = toMinutes(plan.intakes.find((i) => i.kind === "diner")?.time ?? "19:30");
  if (input.midweek) out.push(...midweekSteps(input.midweek, ...cooking(fromMinutes(dinnerAt - STEP_RULES.midweekBeforeDinnerMin), input.midweek)));
  addWakeUp(input, out);
  // Le sac de demain attend les boîtes d'un batch du soir.
  out.push(tonight(input, Math.max(dinnerAt + STEP_RULES.prepAfterDinnerMin, batchEnd)));
  return arrange(out, sessions);
}

/** Pendant les courses, rien ne se mange ni ne se cuisine : avant de partir si ça tombait au début, sinon en rentrant. */
function aroundTrip(out: readonly Draft[], from: number, back: number) {
  for (const meal of out.filter((s) => s.kind === "prise")) {
    const cook = out.find((s) => s.id === meal.id.replace("prise:", "cuisine:"));
    const [start, at] = [toMinutes((cook ?? meal).time), toMinutes(meal.time)];
    if (at < from || start >= back) continue;
    const shift = at - from <= (back - from) / 2 ? from - STEP_RULES.mealBeforeTripMin - at : back + STEP_RULES.putAwayMin - start;
    for (const s of cook ? [cook, meal] : [meal]) s.time = fromMinutes(toMinutes(s.time) + shift);
  }
}

const plural = (n: number, one: string) => `${n} ${one}${n > 1 ? "s" : ""}`;

/** « Fais les courses » : le placard d'abord, puis un magasin par ligne. */
function tripStep(t: ShoppingTrip): Omit<Draft, "time"> {
  const list = (text: string, items: readonly string[]): StepLine => ({ text, how: [...items], list: true });
  return {
    id: "courses", kind: "courses", title: t.started ? "Finis les courses" : "Fais les courses", logKeys: [], done: "Tout est acheté",
    link: { label: "Ouvrir ma liste", href: t.href },
    lines: [
      ...(t.pantry.length ? [list(`Avant de partir, vérifie ton placard : ${plural(t.pantry.length, "produit")}.`, t.pantry)] : []),
      ...t.stores.map((s) => list(`${s.label} : ${plural(s.items.length, "article")}.`, s.items)),
    ],
  };
}

/** Au retour : la viande cuite plus tard dans la semaine ne tiendrait pas crue au frigo. */
const putAwayStep = (freeze: readonly string[], time: HHMM): Draft => ({
  id: "rangement", kind: "cuisine", time, title: "Range les courses", logKeys: [],
  lines: [{ text: capital(freezeText(freeze).replace("En rentrant, ", "")) }, { text: "Le reste va au frigo et au placard." }],
});

/** « Fais le batch » : combien de temps, jusqu'à quand ; la suite se lit une étape à la fois sur sa page. Il reprend après le dîner. */
function batchSteps(b: BatchDay, at: HHMM, end: number, pause: ReturnType<typeof dinnerBreak>): Draft[] {
  const what = [...(b.dishes > 0 ? [plural(b.dishes, "plat")] : []), ...(b.starches > 0 ? [plural(b.starches, "féculent")] : [])].join(" et ");
  return cookingSteps(b, { id: "batch", title: "Fais le batch", resume: "Reprends le batch" }, at, end, pause, [
    ...(b.moved?.thaw.length ? [`D'abord, décongèle au micro-ondes : ${b.moved.thaw.join(", ")}.`] : []), `${what} pour la semaine.`,
  ]);
}

/** La consigne de la suite du batch, le mercredi. */
export const MIDWEEK_STEP = "batch:mercredi";
/** « Cuis la suite de la semaine » : les bases des repas de jeudi à dimanche, sur la même page que le batch. */
const midweekSteps = (b: MidweekBatch, at: HHMM, end: number, pause: ReturnType<typeof dinnerBreak>): Draft[] =>
  cookingSteps(b, { id: MIDWEEK_STEP, title: "Cuis la suite de la semaine", resume: "Reprends la suite de la semaine" }, at, end, pause, [`${capital(listed(b.names.map(lower)))}, pour ${listed(b.days)}.`]);

function cookingSteps(b: Pick<BatchDay, "href" | "span" | "running" | "done">, name: { id: string; title: string; resume: string }, at: HHMM, end: number, pause: ReturnType<typeof dinnerBreak>, what: readonly string[]): Draft[] {
  const where: StepLine[] = b.running ? [{ text: `Tu en es à l'étape ${b.running.n} sur ${b.running.total}.` }] : [];
  const step = { kind: "batch" as const, logKeys: [], done: "Tout est cuisiné" };
  const link = (label: string) => ({ label: b.running ? name.resume.replace(/^Reprends/, "Reprendre") : label, href: b.href, telegram: "Dans l'appli, touche « Batch » puis « Je commence »." });
  return [
    {
      ...step, id: name.id, time: at, until: fromMinutes(Math.min(23 * 60, pause?.from ?? end)), title: name.title, link: link("Commencer, une étape à la fois"),
      lines: b.running ? where : [...what.map((text) => ({ text })), { text: spanText(b.span, toMinutes(at), pause) }],
    },
    ...(pause && !b.done ? [{ ...step, id: `${name.id}${name.id.includes(":") ? "_" : ":"}suite`, time: fromMinutes(pause.to), until: fromMinutes(Math.min(23 * 60, end)), title: name.resume, link: link("Voir l'étape"), lines: where }] : []),
  ];
}

function sessionSteps(input: Pick<StepsInput, "plan" | "goMin">, sessions: readonly SessionEval[]): Draft[] {
  // Séance avant le petit-déjeuner : l'accueil ne montre que la consigne suivante, elle dit donc quand il vient.
  const breakfast = input.plan.intakes.find((i) => i.kind === "petit_dejeuner")?.time;
  const lastBefore = breakfast ? sessions.filter((e) => toMinutes(e.end) <= toMinutes(breakfast)).at(-1) : undefined;
  return sessions.map((e) => {
    const fuel = input.plan.intraFueling.find((f) => f.workoutId === e.workout.id);
    const what = GENERIC_TITLES.includes(normalizeText(e.workout.title)) ? "" : `${e.workout.title} : `;
    const lines: StepLine[] = [{ text: `${what}${formatDuration(e.workout.durationMin)}, jusqu'à ${clock(e.end)}.` }];
    if (e.workout.eased) lines.push({ text: easyOrder(e.workout) });
    else if (e.workout.coach?.recovery) lines.push({ text: COACH_EASED });
    if (e.workout.startTime === null && e.workout.status !== "completed") lines.push({ text: `Elle n'a pas d'heure : je l'ai placée à ${clock(e.start)}.` });
    if (fuel) lines.push({ text: bottleOf(fuel).count > 1 ? "Bois tes gourdes pendant la séance." : "Bois ta gourde pendant la séance." });
    const bananas = fuel ? rideBananas(fuel) : 0;
    if (bananas > 0) lines.push({ text: `Mange ${bananasText(bananas)} en plus, par petits morceaux.` });
    if (breakfast && e === lastBefore) lines.push({ text: `Petit-déjeuner après, à ${clock(breakfast)}.` });
    return { id: `seance:${e.workout.id}`, kind: "seance", time: fromMinutes(Math.max(0, toMinutes(e.start) - input.goMin)), until: e.end, title: sessionOrder(e), lines, logKeys: [] };
  });
}

function intakeSteps(input: StepsInput, sessions: readonly SessionEval[], onTheWay: SessionEval | undefined): Draft[] {
  const { plan } = input;
  const keys = intakeLogKeys(plan.intakes);
  const lastEnd = Math.max(-1, ...sessions.map((e) => toMinutes(e.end)));
  // Phase lutéale : l'eau en plus se boit avec la première prise après la dernière séance.
  let water = plan.luteal.applied && lastEnd >= 0;
  return plan.intakes.flatMap((i, k) => {
    const at = toMinutes(i.time);
    if (i.kind === "diner" && input.dinnerOut) return [{ id: "prise:diner", kind: "prise" as const, time: i.time, title: "Au resto", lines: [{ text: DINNER_OUT }], logKeys: [] }];
    const [title, lines, before] = isMealSlot(i.kind) ? mealLines(input, i, i.kind, sessions) : drinkLines(i, !!onTheWay && i.time >= onTheWay.end);
    if (water && at >= lastEnd) {
      lines.push({ text: "Bois aussi 500 ml d'eau avec 2 pincées de sel." });
      water = false;
    }
    return [...before, { id: `prise:${keys[k]!}`, kind: "prise" as const, time: i.time, title, lines, logKeys: [keys[k]!] }];
  });
}

/** Au resto : une seule règle, la même que pour l'assiette de la maison. */
export const DINNER_OUT = "Viande ou poisson, des légumes, un féculent.";

/** Shaker, en-cas et boisson de séance. */
function drinkLines(i: Intake, afterWork: boolean): [string, StepLine[], Draft[]] {
  if (i.kind === "shaker") return [afterWork ? "Au vestiaire, bois ton shaker" : "Bois ton shaker", [{ text: `${clearWheyPowderG(i.protein.value)} g de Clear Whey dans de l'eau.` }], []];
  const title = i.kind === "tampon" ? "Mange un en-cas avant ta séance" : i.kind === "pont" ? "Bois entre tes deux séances" : "Bois ton shaker avant ta séance";
  return [title, [{ text: `${capital(i.notes[0]?.split(" — ")[0] ?? "")}.` }], []];
}

/** Un repas : l'entrée, le plat et son féculent pesé, le dessert, les noix ; et la cuisine d'avant quand il y en a. */
function mealLines(input: StepsInput, i: Intake, slot: MealSlot, sessions: readonly SessionEval[]): [string, StepLine[], Draft[]] {
  const { plan } = input;
  const name = MEAL_NAME[slot];
  let title = capital(name);
  const lines: StepLine[] = [];
  const before: Draft[] = [];
  if (plan.isTravelDay) return [capital(name), [{ text: "Hors de la maison : mange les protéines d'abord, puis les légumes, puis les féculents." }], []];
  const d = input.dishes[slot];
  const plate = plateOf(i, d);
  const packed = plan.isOfficeDay && slot !== "diner";
  const serving = input.servings?.get(mealKey(plan.date, slot));
  const partnerCooks = slot === "diner" && plan.isOfficeDay && input.partnerHome;
  // Le repas de demain se met de côté avant de servir, pas après ; quand le conjoint cuisine, sa carte lui dit combien.
  const kept = input.tomorrow.bag.length > 0 ? "ta boîte" : "le déjeuner";
  if (serving?.aside) lines.push({ text: partnerCooks ? `Ton conjoint garde d'abord ${kept} de demain.` : asideText(serving.aside, kept) });
  if (plate.starter) lines.push({ text: `${capital(plate.starter)}.` });
  if (!d) lines.push({ text: input.later ? "Le menu n'est pas encore prêt." : isMain(slot) ? `Rien au menu : touche « Un imprévu ? », puis « Pas de ${name} ».` : NOTHING_PLANNED[slot] });
  else if (packed && isReadyLunch(d)) lines.push({ text: `Achète près du bureau : ${neededText(d)}.`, recipeId: d.id });
  else {
    const cooked = packed || partnerCooks || (slot === "dejeuner" && input.lunchIsLeftover);
    // La boîte emportée est déjà complète ; à table, le féculent sort du congélateur, ou cuit en même temps que le plat.
    const cookMin = cooked ? 0 : workMin(d);
    const starch = packed ? null : starchNote(d, plate.starchG, input, mealKey(plan.date, slot), cookMin > 0);
    const work = Math.max(cookMin, partnerCooks ? 0 : (starch?.min ?? 0));
    const night = !isMain(slot) && madeTheNightBefore(d);
    const side = plate.starch ? `${plate.starch}${starch ? ` (${starch.text})` : ""}` : null;
    const share = packed ? null : shareText(serving);
    const line: StepLine = { text: `${packed ? (isMain(slot) ? "Ta boîte : " : "Dans ton sac : ") : ""}${dishName(d.title)}${share ? ` : ${share}` : ""}`, recipeId: d.id };
    const how = night ? stepsThisMorning(d) : withNeeds(d, stepsNow(d), serving);
    if (work > 0 && !night) {
      const at = toMinutes(i.time);
      const from = Math.floor((at - work) / 5) * 5;
      const busy = sessions.some((e) => from < toMinutes(e.end) && at > toMinutes(e.start) - input.goMin);
      if (input.eatenOtherwise?.has(slot)) line.how = how;
      else if (isMain(slot) && !busy && !(plan.isOfficeDay && from < toMinutes(input.homeAt)))
        before.push({ id: `cuisine:${slot}`, kind: "cuisine", time: fromMinutes(from), title: `Prépare le ${name}`, lines: [{ text: `${dishName(d.title)} : ${work} min.`, recipeId: d.id, how }, ...(starch?.min ? [{ text: `En même temps, ${side}.` }] : [])], logKeys: [] });
      else {
        title += `, ${work} min à préparer`;
        line.how = how;
      }
    } else if (night && !packed && how.length) line.how = how;
    // Cuit avec le dîner : c'est déjà dit au moment de cuisiner, ou sur la fiche du conjoint.
    const told = !!starch?.min && (partnerCooks || before.length > 0);
    line.text += side ? `, avec ${told ? plate.starch : side}.` : ".";
    lines.push(line);
    const portion = isMain(slot) ? null : portionOf(d);
    if (portion) lines.push({ text: `${capital(portion)}.` });
    if (isMain(slot) && cookMin === 0 && !partnerCooks) lines.push({ text: reheatText(d, !packed && !!serving?.mine) });
    if (isMain(slot)) lines.push(...servingLines(d));
  }
  if (plate.dessert) lines.push({ text: `${capital(plate.dessert)}.` });
  if (i.added) lines.push({ text: `Ajoute ${i.added.text}.` });
  if (plate.nuts) lines.push({ text: `${capital(plate.nuts)}.` });
  if (slot === "petit_dejeuner" && input.creatineG) lines.push({ text: `Avec ${String(input.creatineG).replace(".", ",")} g de créatine.` });
  return [title, lines, before];
}

/** Gourde faite à la maison : avec l'en-cas d'avant la séance, sinon juste avant de partir. Au Bureau, elle est dans le sac. */
function addBottles({ plan, goMin }: Pick<StepsInput, "plan" | "goMin">, sessions: readonly SessionEval[], out: Draft[]) {
  for (const f of plan.intraFueling) {
    const e = sessions.find((x) => x.workout.id === f.workoutId);
    if (!e) continue;
    const start = toMinutes(e.start);
    const bananas = rideBananas(f);
    const kit: StepLine[] = [{ text: `Prépare ${bottleText(f)}.` }, ...(bananas > 0 ? [{ text: `Prends ${bananasText(bananas)} en plus pour la sortie.` }] : [])];
    const snack = out.filter((s) => s.kind === "prise" && toMinutes(s.time) < start && toMinutes(s.time) >= start - STEP_RULES.bottleWithSnackMin).at(-1);
    if (snack) snack.lines.push(...kit);
    else out.push({ id: `gourde:${e.workout.id}`, kind: "cuisine", time: fromMinutes(Math.max(0, start - goMin - STEP_RULES.bottleBeforeLeavingMin)), title: bottleOf(f).count > 1 ? "Prépare tes gourdes" : "Prépare ta gourde", lines: kit, logKeys: [] });
  }
}

/** Réveil : une consigne à part avant de partir au Bureau ; à la maison, en tête de la première consigne du jour. */
function addWakeUp({ plan, dishes, weighIn, tape, wakeAt }: StepsInput, out: Draft[]) {
  const dinner = dishes.diner;
  const thaw = dinner && !plan.isTravelDay && needsThaw(dinner, plan.date) ? thawOrder(dinner) : null;
  const kit: StepLine | null = plan.isTravelDay ? { text: "Emporte ton shaker, de la Clear Whey et des compotes sans sucres ajoutés." } : null;
  const link = tape ? { link: { label: "Noter mes mesures", href: "/progres#mesures", telegram: "Note-les dans l'appli : Mes progrès." } } : {};
  const first = [...out].sort((a, b) => toMinutes(a.time) - toMinutes(b.time))[0];
  if (!first || !(weighIn || tape || thaw || kit)) return;
  const rest = [thaw, kit].filter((x): x is StepLine => x !== null);
  if (plan.isOfficeDay && toMinutes(wakeAt) < toMinutes(first.time)) {
    const title = weighIn && tape ? "Pèse-toi, puis prends tes 4 mesures" : weighIn ? "Pèse-toi" : tape ? "Prends tes 4 mesures" : thaw ? "Sors le dîner du congélateur" : "Prépare ton départ";
    out.push({ id: "reveil", kind: "reveil", time: wakeAt, title, logKeys: [], ...link, lines: [...(tape ? [{ text: "Taille, hanches, cuisse, bras." }] : []), ...rest] });
    return;
  }
  first.lines.unshift(
    ...(weighIn ? [{ text: "Pèse-toi avant de manger." }] : []),
    ...(tape ? [{ text: "Prends tes 4 mesures : taille, hanches, cuisse, bras." }] : []),
    ...rest,
  );
  Object.assign(first, link);
}

/** Le soir, tout ce qui se prépare pour demain, en une fois. */
function tonight({ plan, tasks, tomorrow, dishes, starchFrom, servings, batch }: StepsInput, from: number): Draft {
  const lines: StepLine[] = (["petit_dejeuner", "dejeuner", "collation"] as const).flatMap((slot) => {
    const d = tomorrow.dishes[slot];
    return d && needsThaw(d, addDays(plan.date, 1)) && d.id !== dishes.diner?.id ? [thawOrder(d)] : [];
  });
  for (const t of tasks) if (t.order && (t.kind === "decongeler" || t.kind === "oeufs" || (t.kind === "minibatch" && t.min === 0))) lines.push({ text: t.order });
  const office = tomorrow.bag.length > 0;
  let total = 0;
  for (const b of tomorrow.bag) {
    if (b.key === "electrolytes") continue; // Toujours dans le sac : rien à y remettre.
    const slot = (["petit_dejeuner", "dejeuner", "collation"] as const).find((s) => s === b.key);
    const planned = slot && tomorrow.dishes[slot];
    const d = isReadyLunch(planned || null) ? null : planned;
    const starch = d ? starchNote(d, b.starchG ?? 0, { starchFrom }, mealKey(addDays(plan.date, 1), slot!), false) : null;
    // Un plat d'assemblage est déjà cuit : il part froid dans la boîte, et se réchauffe au bureau.
    const cold = !!d && isAssembly(d as MenuRecipe);
    const min = Math.max(d && d.id !== dishes.diner?.id ? (cold ? BOX_ASSEMBLY_MIN : workMin(d)) : 0, starch?.min ?? 0);
    total += min;
    const portion = d && slot !== "dejeuner" ? portionOf(d) : null;
    lines.push({ text: `${min > 0 ? b.text.replace(" : ", `, ${min} min : `) : b.text}${portion ? ` (${portion})` : ""}${starch ? ` (${starch.min ? starch.text : "au congélateur"})` : ""}.`, ...(d ? { recipeId: d.id } : {}), ...(d && min > 0 ? { how: withNeeds(d, cold ? boxSteps(d) : stepsTonight(d, true), servings?.get(mealKey(addDays(plan.date, 1), slot!))) } : {}) });
  }
  if (!office)
    for (const slot of ["petit_dejeuner", "collation"] as const) {
      const d = tomorrow.dishes[slot];
      if (!d || !madeTheNightBefore(d)) continue;
      total += workMin(d);
      lines.push({ text: `Prépare ${slot === "collation" ? "la collation" : "le petit-déjeuner"} de demain, ${workMin(d)} min : ${dishName(d.title)}.`, recipeId: d.id, how: withNeeds(d, stepsTonight(d, false), servings?.get(mealKey(addDays(plan.date, 1), slot))) });
    }
  if (tomorrow.batch?.takeOut?.length) lines.push({ text: `Sors du congélateur et mets au frigo, pour le batch : ${tomorrow.batch.takeOut.join(", ")}.` });
  const toDo = lines.length > 0;
  for (const u of tomorrow.untimed ?? []) lines.push({ text: `Demain, « ${u.title} » n'a pas d'heure : je l'ai placée à ${clock(u.start)}.` });
  if (tomorrow.tripAt) lines.push({ text: `Demain à ${clock(tomorrow.tripAt)} : les courses. Le menu est prêt, ta liste aussi.` });
  if (tomorrow.batch) lines.push({ text: `Demain à ${clock(tomorrow.batch.at)} : le batch, ${formatDuration(tomorrow.batch.min)} en cuisine.` });
  if (batch && !batch.done) lines.push({ text: "Le batch n'est pas fait ? « Un imprévu ? » te donne la suite." });
  if (tomorrow.vacation) lines.push({ text: "Demain, vacances : plus aucune consigne, sauf tes séances. Profite !" });
  return {
    id: "soir", kind: "soir", time: fromMinutes(Math.min(23 * 60, Math.max(toMinutes(STEP_RULES.prepAt), from))), until: "23:59",
    title: !toDo ? "Ta journée est finie" : `${office ? "Prépare ton sac de demain" : "Prépare demain"}${total > 0 ? `, ${total} min` : ""}`, lines, logKeys: [],
  };
}

/** Tri, sortie des séances, fusion des consignes de même heure, puis durée d'affichage. */
function arrange(drafts: Draft[], sessions: readonly SessionEval[]): Step[] {
  for (const s of drafts)
    if (s.kind !== "seance")
      for (const e of sessions) if (toMinutes(s.time) > toMinutes(e.start) && toMinutes(s.time) < toMinutes(e.end)) s.time = e.end;
  // Courses et batch gardent leur propre consigne (leur page, leur bouton) : juste après celle de la même heure.
  for (const s of drafts)
    if (s.kind === "courses" || s.kind === "batch")
      while (drafts.some((o) => o !== s && o.time === s.time)) s.time = fromMinutes(toMinutes(s.time) + 5);
  const sorted = [...drafts].sort((a, b) => toMinutes(a.time) - toMinutes(b.time) || Number(a.kind === "seance") - Number(b.kind === "seance"));
  const merged: Draft[] = [];
  for (const s of sorted) {
    const prev = merged.at(-1);
    if (!prev || prev.time !== s.time) {
      merged.push({ ...s, lines: [...s.lines] });
      continue;
    }
    prev.lines = [...prev.lines, { text: `Puis ${lower(s.title)}.` }, ...s.lines];
    prev.logKeys = [...prev.logKeys, ...s.logKeys];
    if (s.until) prev.until = s.until;
    if (s.link) prev.link = s.link;
  }
  return merged.map((s, k) => {
    const next = merged[k + 1];
    const cap = next ? toMinutes(next.time) : 23 * 60 + 59;
    const own = s.until ? toMinutes(s.until) : s.kind === "prise" ? toMinutes(s.time) + STEP_RULES.intakeShownMin : cap;
    return { ...s, until: fromMinutes(Math.min(own, cap)) };
  });
}

/** Consigne de maintenant et suivante. `now` absent : rien à faire jusqu'à `next`. */
export function nowAndNext(steps: readonly Step[], time: HHMM, done: ReadonlySet<string>): { now: Step | null; next: Step | null } {
  const t = toMinutes(time);
  const now = steps.find((s) => toMinutes(s.time) <= t && t < toMinutes(s.until)) ?? null;
  return { now: now && !done.has(now.id) ? now : null, next: steps.find((s) => toMinutes(s.time) > t && !done.has(s.id)) ?? null };
}

/**
 * Message à envoyer maintenant : la dernière consigne échue, si elle date de moins d'une heure. Les plus anciennes, ou
 * celles déjà faites, sont passées sans bruit (`skip`). Pendant une séance, rien d'autre que son propre départ.
 */
export function stepToSend(steps: readonly Step[], time: HHMM, sent: ReadonlySet<string>, done: ReadonlySet<string>): { send: Step | null; skip: string[] } {
  const t = toMinutes(time);
  const due = steps.filter((s) => toMinutes(s.time) <= t && !sent.has(s.id));
  const last = due.at(-1);
  if (!last) return { send: null, skip: [] };
  const old = due.slice(0, -1).map((s) => s.id);
  if (done.has(last.id) || t - toMinutes(last.time) > STEP_RULES.catchUpMin) return { send: null, skip: [...old, last.id] };
  return { send: last, skip: old };
}
