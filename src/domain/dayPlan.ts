import { classifyDay, hasLongRide, upgradeColor, type DayClassification } from "./color";
import {
  DAY_TARGETS,
  FAT,
  INTAKE_SPACING,
  EA_RULES,
  INTRA_FUELING,
  MEAL_SCHEDULE,
  BREAKFAST_BY_WEEKDAY,
  OFFICE_SLOTS,
  POST_EFFORT,
  clearWheyPowderG,
  PRE_EFFORT_BUFFER,
  PRE_SESSION_BUFFER,
  PROTEIN,
  STARCH_PER_MEAL,
  type DayKind,
  COMMUTE_RULES,
  COOKED_STARCH_CARB_RATIO,
  EVENING_OFFICE_SESSION,
  BREAKFAST_BEFORE_SESSION,
  PRE_SESSION_SNACK_LEAD_MIN,
  RIDE_SWIM_CHAIN,
  EVENING_SESSION_SNACK,
  COLOR_RULES,
  SNACK_BEFORE_CARDIO_MIN,
  type CommuteMode,
  type GramTarget,
  type MealSchedule,
  WALK,
  WEEKEND_BREAKFAST,
} from "./constants";
import { cruditeFor, cruditeText } from "./crudites";
import { LUTEAL_RULES } from "./luteal";
import { CHECKPOINT, stepCutG } from "./checkpoint";
import type { FatPart } from "./fatBudget";
import { SKIPPED_BREAKFAST } from "./offPlan";
import { goalPhase, maintenanceCarbs, type GoalInput, type GoalPhase } from "./goal";
import { RECOVERY_RULES, recoveryStatus } from "./recovery";
import { computeJ1, workoutsForTonightsDinner, type J1Result } from "./j1";
import { hardEffortsOf, mealWindows, type MealWindow } from "./riche";
import { movementStatus, proposeMovement } from "./movement";
import { leaveSchedule } from "./leave";
import { cardioBlocks, categorize, effectiveStart, evaluateSessions, hasAssumedStart, isPlainWalk, isRunWalk, type EffortBlock, type SessionEval } from "./sessions";
import { addDays, compareLocal, fromMinutes, isoWeekday, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";
import {
  MEAL_SLOTS,
  type DayColor,
  type MealSlot,
  type MovementMode,
  type MovementStatus,
  type WellnessPoint,
  type Workout,
} from "./types";

export type IntakeKind = "tampon" | "tampon_seance" | MealSlot | "shaker" | "pont";

/** Prises d'effort (protéines d'effort, en plus de la cible des plats). */
export const EFFORT_PROTEIN_KINDS: readonly IntakeKind[] = ["tampon", "tampon_seance", "shaker"];

/**
 * Clé de journal de chaque prise du jour : son type, suffixé du rang à partir de la 2ᵉ prise du même
 * type (ex. deux shakers post-effort le même jour → « shaker » puis « shaker#2 »). Sans cela, valider
 * l'un validait l'autre et l'apport n'en comptait qu'un.
 */
export function intakeLogKeys(intakes: readonly { kind: IntakeKind }[]): string[] {
  const seen = new Map<IntakeKind, number>();
  return intakes.map((i) => {
    const n = (seen.get(i.kind) ?? 0) + 1;
    seen.set(i.kind, n);
    return n === 1 ? i.kind : `${i.kind}#${n}`;
  });
}
/** Type de prise d'une clé de journal (« shaker#2 » → « shaker »). */
export const logKeyKind = (key: string): IntakeKind => key.split("#")[0] as IntakeKind;

export interface Intake {
  kind: IntakeKind;
  time: HHMM;
  label: string;
  protein: GramTarget;
  /** Glucides de la prise d'effort (tampon), en g ; 0 pour les repas (cibles portées par les recettes). */
  carbsG: number;
  /**
   * Féculents Lego cuits (déjeuner / dîner uniquement). `bonusG` : bonus « Vert entretien » (hors courses).
   * `cutG` : féculents retirés par les crans du point des 4 semaines.
   * `topUpG` : appoint du plancher d'énergie (dans les courses, mais sans alerte Conjoint dédiée).
   * `dishesG` : ajout ou retrait d'après les plats du jour (`withEnergy`), sans alerte Conjoint non plus.
   */
  starch: (GramTarget & { color: DayColor; bonusG?: number; topUpG?: number; cutG?: number; dishesG?: number }) | null;
  /** Repas pauvre en graisses (vidange gastrique avant grosse séance en Jour Rouge). */
  lowFat: boolean;
  /**
   * Huile et noix de cette prise, posées par `withFats` une fois les plats connus. `null` : rien à ajouter ;
   * absent : menu incomplet, quantité inconnue.
   */
  fat?: FatPart | null;
  /** À manger en plus à ce repas : la part du petit-déjeuner qui n'a pas été pris. */
  added?: { text: string; kcal: number };
  /** Crudité de l'entrée, déjà choisie et pesée (« 100 g de carottes râpées ») ; absente quand il n'y a pas d'entrée. */
  starter?: string;
  /** Règle J-1, ou séance dure dans les 24 h (cadre Riché) : légumes cuits digestes à la place des crudités. */
  cookedVegInsteadOfRaw: boolean;
  /** Cadre Riché : séance dure dans les 24 h (`preEffort`), compétition dans les 48 h (`raceSoon`) — titres. */
  riche?: MealWindow;
  officeFriendlyRequired: boolean;
  /** Ce repas tombe dans la fenêtre post-effort (30–45 min). */
  postEffort: boolean;
  notes: string[];
  workoutId: string | null;
  /** Repas passé : on ne le recalcule plus (le snapshot fait foi dans meal_logs). */
  locked: boolean;
}

export interface IntraFueling {
  workoutId: string;
  title: string;
  carbsPerHour: readonly [number, number];
  sodiumMgPerL: readonly [number, number];
  totalCarbsG: [number, number];
  /** Durée du bloc d'effort (séances enchaînées comprises), en minutes. */
  durationMin: number;
  /** Sans ces glucides, la journée prévue passerait sous 30 kcal/kg de masse maigre : à remplacer s'ils ne sont pas pris. */
  neededForEnergy: boolean;
  /** Minutes de vélo du bloc quand la sortie est longue (2 h ou plus, hors compétition) : des bananes s'ajoutent à la gourde. */
  longRideMin?: number;
}

export interface DayPlan {
  date: IsoDate;
  /** « Semaine sans… » : ce que les entrées et les noix du jour évitent aussi. */
  without?: readonly string[];
  isOfficeDay: boolean;
  /** Déplacement : prises hors maison (encart kit nomade + 3 Ancreurs). */
  isTravelDay: boolean;
  /** Congés à la maison : même journée qu'en Télétravail, commencée plus tard. */
  isLeaveDay?: boolean;
  /** Transport du jour de Bureau, `null` hors Bureau. */
  commute: CommuteMode | null;
  classification: DayClassification;
  sessions: SessionEval[];
  lunchColor: DayColor;
  dinnerColor: DayColor;
  j1: J1Result;
  intakes: Intake[];
  intraFueling: IntraFueling[];
  targets: {
    proteinG: readonly [number, number];
    plateCarbsG: readonly [number, number];
    effortCarbsG: [number, number];
    /** Protéines d'effort (tampon + shaker), affichées EN PLUS de la cible des plats. */
    effortProteinG: number;
    fatG: readonly [number, number];
    /**
     * Déficit visé (kcal, phase « m'affiner ») et énergie disponible visée (kcal / kg de masse maigre).
     * Pas de déficit les jours d'endurance, les Jours Rouges ni la veille d'une grosse séance (J-1).
     */
    energy: {
      deficitKcal: readonly [number, number];
      ea: readonly [number, number];
      /** Énergie disponible estimée du plan suivi à la lettre (après l'appoint de féculents), kcal / kg de masse maigre ; jamais sous 32. */
      plannedEa: number;
      /** Phase du jour (« m'affiner » ou entretien) et raisons d'une pause automatique. */
      goal: GoalPhase;
      /** Lendemain d'un vélo de 3 h ou plus : aucun déficit. */
      afterLongestRide?: true;
    };
  };
  /** `start` : heure de la marche du jour, `null` quand une séance ou le vélotaf suffit. */
  movement: { mode: MovementMode; reason: string; start: HHMM | null; status: MovementStatus };
  /** Garde-fou récupération : « Vert entretien » (dîner à 160 g de féculents). */
  recovery: { maintenance: boolean; degraded: string[] };
  /** Phase lutéale appliquée (jour avec séance cardio ou musculation). */
  luteal: { active: boolean; applied: boolean; notes: string[] };
  /**
   * Séances (cardio, musculation) sans heure dans intervals.icu et sans moment choisi : l'heure affichée est
   * supposée (10h30). Aujourd'hui et demain, pour alerter assez tôt.
   */
  untimed?: { today: { title: string; start: HHMM }[]; tomorrow: { title: string; start: HHMM }[] };
  /** Dîner repoussé par une séance : l'Athlète rentre tard (carte Conjoint). `null` sinon. */
  lateDinner?: { time: HHMM; planned: HHMM; session: string; sessionEnd: HHMM } | null;
}

export interface DayPlanInput {
  /** « Semaine sans… » (`without.ts`). */
  without?: readonly string[];
  date: IsoDate;
  now: LocalNow;
  workouts: { yesterday: readonly Workout[]; today: readonly Workout[]; tomorrow: readonly Workout[] };
  office: { yesterday: boolean; today: boolean; tomorrow: boolean };
  /** Mode Déplacement (repas hors maison, pas de vélotaf ni de boîte bureau). */
  travel?: { today: boolean; tomorrow: boolean };
  /** Congés à la maison : la journée commence au petit-déjeuner, à cette heure. */
  leave?: { breakfast: HHMM };
  /** Transport un jour de Bureau (défaut : vélotaf). */
  commute?: CommuteMode;
  /** Transport de la veille / du lendemain (détection du vélotaf ces jours-là). */
  commuteAround?: { yesterday?: CommuteMode; tomorrow?: CommuteMode };
  hrvSeries: readonly WellnessPoint[];
  /** Compétitions des jours suivants non couvertes par `workouts.tomorrow` (J+2), pour la fenêtre Riché de 48 h. */
  upcomingRaces?: readonly UpcomingRace[];
  movementManualStatus: MovementStatus;
  schedules?: { office: MealSchedule; remote: MealSchedule };
  /** Petit-déjeuner pas pris : réparti sur le déjeuner et la collation. */
  breakfastSkipped?: boolean;
  /** « Un imprévu ? » : heure réelle d'un repas aujourd'hui (petit-déjeuner pris maintenant, déjeuner à 14 h 30). */
  mealTimes?: Partial<MealSchedule>;
  options?: DayPlanOptions;
}

/** Compétition à J+2 (au-delà de « demain ») : fenêtre Riché des 48 h. */
export interface UpcomingRace {
  date: IsoDate;
  start: HHMM;
  title: string;
}

export interface DayPlanOptions {
  /** Dose du shaker post-effort (30–40 g, défaut 40). */
  shakerProteinG?: number;
  /** Garde-fou récupération évalué (le jour même seulement : dépend du wellness du matin). */
  recoveryGuard?: boolean;
  /** « Très mauvaise nuit » signalée à la main : vaut les deux signaux du garde-fou récupération. */
  badNight?: boolean;
  /** Phase lutéale active ce jour (bascule manuelle ou intervals.icu). */
  luteal?: boolean;
  /** Masse maigre (kg, Réglages) pour le plancher d'énergie disponible ; défaut 50,4 kg. */
  leanMassKg?: number;
  /**
   * Objectif « m'affiner » et phase de saison (Réglages), avec ce qu'il faut pour les pauses automatiques.
   * Absent : phase « m'affiner », sans pause automatique (hors garde-fou récupération).
   */
  goal?: Omit<GoalInput, "date" | "recoveryTriggered">;
}

/** Déjeuner repoussé : la collation au moins 2 h 30 après. */
const LATE_LUNCH_SNACK_MIN = 150;
/** Repas repoussé après une séance : il la nourrit encore si on le prend dans les deux heures de plus. */
const MOVED_MEAL_COVERS_MIN = 120;

const MAIN_MEALS: readonly MealSlot[] = ["petit_dejeuner", "dejeuner", "diner"];

const MEAL_LABELS: Record<MealSlot, string> = {
  petit_dejeuner: "Petit-déjeuner",
  dejeuner: "Déjeuner",
  collation: "Collation",
  diner: "Dîner",
};

/** Grosse séance d'un Jour Rouge = bloc cardio (séance ou Brick) au TSS le plus élevé. */
export function bigSession(evals: readonly SessionEval[], color: DayColor): EffortBlock | null {
  if (color !== "rouge") return null;
  const blocks = cardioBlocks(evals);
  if (blocks.length === 0) return null;
  return blocks.reduce((best, b) =>
    b.tss > best.tss || (b.tss === best.tss && b.durationMin > best.durationMin) ? b : best,
  );
}

/** Plage d'effort : bloc cardio, musculation, ou enchaînement vélo/HT → natation. */
export interface EffortSpan {
  start: HHMM;
  end: HHMM;
  title: string;
  lastTitle: string;
  lastId: string;
  /** Début de chaque séance composant la plage. */
  starts: HHMM[];
  /** Séance de fin de journée un jour de Bureau (vélotaf retour après). */
  evening: boolean;
  /** Enchaînement vélo/HT → natation : pont liquide à la fin du vélo. */
  bridge: { time: HHMM; before: string } | null;
}

export function effortSpans(sessions: readonly SessionEval[], isOfficeDay: boolean): EffortSpan[] {
  const raw = [
    ...cardioBlocks(sessions).map((b) => ({
      start: b.start, end: b.end, title: b.title, lastId: b.workoutIds.at(-1) ?? b.id,
      ride: b.disciplines.every((d) => d === "ride"), swim: b.disciplines.every((d) => d === "swim"),
    })),
    ...sessions
      .filter((e) => e.category === "strength")
      .map((e) => ({ start: e.start, end: e.end, title: e.workout.title, lastId: e.workout.id, ride: false, swim: false })),
  ].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));

  const spans: (EffortSpan & { lastIsRide: boolean })[] = [];
  for (const e of raw) {
    const prev = spans.at(-1);
    const gap = prev ? toMinutes(e.start) - toMinutes(prev.end) : Infinity;
    if (prev && prev.lastIsRide && e.swim && gap >= -5 && gap <= RIDE_SWIM_CHAIN.maxGapMin) {
      prev.bridge = { time: prev.end, before: e.title };
      prev.title = `${prev.title} + ${e.title}`;
      prev.end = e.end;
      prev.lastTitle = e.title;
      prev.lastId = e.lastId;
      prev.starts.push(e.start);
      prev.lastIsRide = false;
      continue;
    }
    spans.push({ start: e.start, end: e.end, title: e.title, lastTitle: e.title, lastId: e.lastId, starts: [e.start], evening: false, bridge: null, lastIsRide: e.ride });
  }
  // Fin de journée au Bureau : une des séances de la plage démarre entre 17h00 et 19h30.
  for (const sp of spans) {
    sp.evening =
      isOfficeDay &&
      sp.starts.some(
        (s) => toMinutes(s) >= toMinutes(EVENING_OFFICE_SESSION.startWindow[0]) && toMinutes(s) <= toMinutes(EVENING_OFFICE_SESSION.startWindow[1]),
      );
  }
  return spans.map(({ lastIsRide: _, ...sp }) => sp);
}

/**
 * Blocs cardio où un fueling intra-effort est prévu (plan ET EA, mêmes règles) : cardio > 60 min,
 * cardio intense ≥ 45 min, ou vélo / HT d'un enchaînement vélo → natation.
 */
export function fuelingBlocks(sessions: readonly SessionEval[], isOfficeDay: boolean): (EffortBlock & { chained: boolean })[] {
  const chainStarts = new Set(effortSpans(sessions, isOfficeDay).filter((sp) => sp.bridge).map((sp) => sp.start));
  return cardioBlocks(sessions).flatMap((b) => {
    const chained = chainStarts.has(b.start) && b.disciplines.every((d) => d === "ride");
    const due = b.durationMin > (b.plainWalk ? INTRA_FUELING.walkAboveMin : INTRA_FUELING.aboveDurationMin) || (b.intense && !b.shortHiit && b.durationMin >= INTRA_FUELING.intenseFromMin) || chained;
    return due ? [{ ...b, chained }] : [];
  });
}

/**
 * Féculents Lego d'un repas selon le type de journée (Jaune musculation ou endurance) ; un dîner monté par le J-1
 * prend la dose de sa couleur (Jaune endurance ou Rouge). Pas de bonus vélotaf : l'Athlète roule tranquillement
 * (17 décembre 2026 : « je vais vraiment doucement », portions réduites à sa dépense réelle).
 */
export function starchFor(kind: DayKind, mealColor: DayColor): GramTarget {
  const own = kind === "jaune_force" || kind === "jaune_endurance" ? "jaune" : kind;
  return own === mealColor ? DAY_TARGETS[kind].starch : STARCH_PER_MEAL[mealColor];
}

/** Glucides d'assiette du jour : la montée J-1 du dîner décale la fourchette d'autant. */
export function plateCarbs(kind: DayKind, dinnerColor: DayColor): readonly [number, number] {
  const [lo, hi] = DAY_TARGETS[kind].plateCarbs;
  const extra = Math.round((starchFor(kind, dinnerColor).value - DAY_TARGETS[kind].starch.value) * COOKED_STARCH_CARB_RATIO);
  return extra === 0 ? DAY_TARGETS[kind].plateCarbs : [lo + extra, hi + extra];
}

/**
 * Plancher d'énergie disponible (17 décembre 2026) : le déficit se règle par type de journée, mais une séance
 * longue un Jour Vert (course de 1 h) ou la musculation + le vélotaf ne doivent pas faire tomber la journée sous
 * 32 kcal/kg de masse maigre (« je ne veux pas avoir de jour sous les 30 », Athlète, 12 décembre 2026 ; 2 de marge,
 * l'estimation étant grossière). Ce n'est pas la cible : l'énergie visée par type de journée (`DAY_TARGETS[…].ea`)
 * est un repère du document des nutritionnistes, que les dépenses estimées à 7 kcal/min ne permettent pas de suivre
 * au jour près.
 * Journée suivie à la lettre : 4 prises + protéines et glucides d'effort, milieu des fourchettes de glucides
 * d'assiette et de lipides, fueling au bas de sa fourchette ; dépense à 7 kcal/min (musculation, cardio, mouvement),
 * 11 pour la course continue et 9 pour la marche/course (équations ACSM, coût net, vers 80 kg), 5 pour la marche
 * (4,8 MET à 5,6 km/h, coût net, vers 81 kg), 4 pour le vélotaf.
 * Sous le plancher, on ajoute des féculents midi et soir, par 10 g, sans dépasser 480 g cuits par repas
 * (450 auparavant sur un Jour Rouge). La limite porte sur le repas entier : un cran de déficit ne bloque plus l'appoint.
 */
export const ENERGY_FLOOR = { eaMin: 32, defaultLeanMassKg: 50.4, kcalPerMin: 7, commuteMin: 50, commuteKcalPerMin: 4, runKcalPerMin: 11, runWalkKcalPerMin: 9, walkKcalPerMin: 5, stepG: 10, maxMealStarchG: 480 } as const;

/** Dépense nette estimée d'une séance sans calories mesurées. */
export const sessionKcalPerMin = (w: Pick<Workout, "discipline" | "title">): number =>
  isPlainWalk(w) ? ENERGY_FLOOR.walkKcalPerMin : w.discipline !== "run" ? ENERGY_FLOOR.kcalPerMin : isRunWalk(w) ? ENERGY_FLOOR.runWalkKcalPerMin : ENERGY_FLOOR.runKcalPerMin;

export function energyTopUp(a: {
  sessions: readonly SessionEval[];
  bike: boolean;
  intakes: readonly Intake[];
  effortCarbsLowG: number;
  plateCarbsG: readonly [number, number];
  fatG: readonly [number, number];
  eaFloor: number;
  leanMassKg: number;
}): { perMealG: number; plannedEa: number } {
  const minutes = (c: SessionEval["category"]) => a.sessions.filter((e) => e.category === c).reduce((t, e) => t + e.workout.durationMin, 0);
  const commute = Math.max(minutes("commute"), a.bike ? ENERGY_FLOOR.commuteMin : 0);
  // Vélotaf roulé tranquillement (Athlète, 17 décembre 2026) : 4 kcal/min au lieu de 7.
  const effort = a.sessions
    .filter((e) => e.category === "cardio" || e.category === "strength" || e.category === "movement")
    .reduce((t, e) => t + sessionKcalPerMin(e.workout) * e.workout.durationMin, 0);
  const spent = effort + ENERGY_FLOOR.commuteKcalPerMin * commute;
  const protein = a.intakes.reduce((t, i) => t + i.protein.value, 0);
  const effortCarbs = a.intakes.reduce((t, i) => t + i.carbsG, 0) + a.effortCarbsLowG;
  const mid = (r: readonly [number, number]) => (r[0] + r[1]) / 2;
  const intake = 4 * protein + 9 * mid(a.fatG) + 4 * (mid(a.plateCarbsG) + effortCarbs);
  const ea = (intake - spent) / a.leanMassKg;
  const lego = a.intakes.filter((i) => i.starch).length;
  if (ea >= a.eaFloor || lego === 0) return { perMealG: 0, plannedEa: Math.round(ea * 10) / 10 };
  const carbsNeeded = ((a.eaFloor - ea) * a.leanMassKg) / 4;
  const largestG = Math.max(...a.intakes.map((i) => i.starch?.value ?? 0));
  const perMeal = Math.min(
    Math.max(0, ENERGY_FLOOR.maxMealStarchG - largestG),
    Math.ceil(carbsNeeded / COOKED_STARCH_CARB_RATIO / lego / ENERGY_FLOOR.stepG) * ENERGY_FLOOR.stepG,
  );
  const plannedEa = ea + (4 * perMeal * lego * COOKED_STARCH_CARB_RATIO) / a.leanMassKg;
  return { perMealG: perMeal, plannedEa: Math.round(plannedEa * 10) / 10 };
}

const shiftRange = (r: readonly [number, number], d: number): readonly [number, number] => (d === 0 ? r : [r[0] + d, r[1] + d]);

export function computeDayPlan(rawInput: DayPlanInput): DayPlan {
  // Déplacement : jamais de vélotaf ni de boîte bureau ce jour-là.
  const travel = rawInput.travel?.today ?? false;
  const input: DayPlanInput = rawInput.travel
    ? { ...rawInput, office: { ...rawInput.office, today: rawInput.office.today && !travel, tomorrow: rawInput.office.tomorrow && !rawInput.travel.tomorrow } }
    : rawInput;
  const schedules = input.schedules ?? MEAL_SCHEDULE;
  // Voiture : pas de vélotaf aller / retour (ni tampon lié, ni shaker vestiaires, ni dîner décalé).
  const commute: CommuteMode = input.commute ?? "velotaf";
  const bike = input.office.today && commute === "velotaf";
  // Week-end hors Bureau : réveil vers 9h30, le petit-déjeuner suit (les autres repas gardent leur heure).
  const weekend = (d: IsoDate) => isoWeekday(d) >= 6;
  // Exceptions par jour : mercredi à la maison 8h30, jeudi au Bureau 9h00 (après le HIIT du matin).
  const scheduleFor = (office: boolean, d: IsoDate): MealSchedule => {
    const base = office ? schedules.office : schedules.remote;
    if (input.leave) return leaveSchedule(base, input.leave.breakfast);
    const special = !office && weekend(d) ? WEEKEND_BREAKFAST : BREAKFAST_BY_WEEKDAY[office ? "office" : "remote"][isoWeekday(d)];
    return special ? { ...base, petit_dejeuner: special } : base;
  };
  const planned = scheduleFor(input.office.today, input.date);
  const schedule: MealSchedule = { ...planned, ...input.mealTimes };

  // Vélotaf détecté seulement les jours de Bureau en vélo (en voiture, un HT court reste une séance).
  const bikeTomorrow = input.office.tomorrow && input.commuteAround?.tomorrow !== "voiture";
  const sessions = evaluateSessions(input.workouts.today, bike);
  const tomorrowForDinner = evaluateSessions(
    workoutsForTonightsDinner(input.workouts.tomorrow, input.date),
    bikeTomorrow,
  );

  const yesterday = evaluateSessions(input.workouts.yesterday, input.office.yesterday && input.commuteAround?.yesterday !== "voiture");
  const classification = classifyDay(sessions, hasLongRide(yesterday));
  const color = classification.color;
  const kind = classification.kind;
  const j1 = computeJ1(tomorrowForDinner);
  // Déficit léger d'un jour qui était Vert : il garde les lipides du Jour Vert, pour que son énergie ne baisse pas.
  const fatRange = DAY_TARGETS[classification.light ? "vert" : kind].fat;
  const lunchColor = color;
  const dinnerColor = j1.active ? upgradeColor(color) : color;

  // --- Mouvement quotidien ---
  const proposal = proposeMovement(sessions, bike);
  const movementState = movementStatus(input.movementManualStatus, input.workouts.today);

  // --- Repas principaux ---
  const intakes: Intake[] = MEAL_SLOTS.map((slot) => {
    const isLegoMeal = slot === "dejeuner" || slot === "diner";
    const mealColor = slot === "diner" ? dinnerColor : lunchColor;
    const notes: string[] = [];
    const cookedVeg = slot === "diner" && j1.active;
    if (cookedVeg) notes.push("Légumes cuits digestes à la place des crudités (anticipation J-1)");
    if (slot === "diner" && j1.active && j1.reason) notes.push(j1.reason);
    if (slot === "collation" && bike) notes.push("Goûter pré-côte avant le vélotaf retour");
    if (travel) notes.push("Hors maison (déplacement) : protéines d'abord, puis légumes, puis glucides");
    return {
      kind: slot,
      time: schedule[slot],
      label: MEAL_LABELS[slot],
      protein: slot === "collation" ? PROTEIN.collation : PROTEIN.mainMeal,
      carbsG: 0,
      starch: isLegoMeal ? { ...starchFor(kind, mealColor), color: mealColor } : null,
      lowFat: false,
      cookedVegInsteadOfRaw: cookedVeg,
      officeFriendlyRequired: input.office.today && OFFICE_SLOTS.includes(slot),
      postEffort: false,
      notes,
      workoutId: null,
      locked: false,
      ...(input.breakfastSkipped && (slot === "dejeuner" || slot === "collation")
        ? { added: { text: input.office.today ? SKIPPED_BREAKFAST.office : SKIPPED_BREAKFAST.home, kcal: SKIPPED_BREAKFAST.kcalEach } }
        : {}),
    };
  });

  // --- Garde-fou récupération (Jour Vert, ou déficit léger sans vraie musculation, le jour même) : 2 signaux sur 3 → « Vert entretien » ---
  const night = input.options?.recoveryGuard ? recoveryStatus(input.hrvSeries, input.date) : { maintenance: false, degraded: [] };
  // Velocity a allégé une séance pour mauvaise récupération : pas de déficit, même si Fuelme ne voit rien dans la nuit,
  // et même s'il reste une vraie musculation ce jour-là.
  const byCoach = input.workouts.today.some((w) => w.coach?.recovery);
  const rec = input.options?.badNight
    ? { maintenance: true, degraded: ["très mauvaise nuit"] }
    : byCoach && !night.maintenance ? { maintenance: true, degraded: ["séance allégée par Velocity"] } : night;
  const lightDeficit = classification.light !== undefined || (byCoach && kind === "jaune_force");
  const maintenance = (color === "vert" || lightDeficit) && rec.maintenance;
  if (maintenance) {
    const dinner = intakes.find((i) => i.kind === "diner");
    if (dinner?.starch && dinner.starch.color === "vert") {
      const base = dinner.starch.value;
      dinner.starch = { ...RECOVERY_RULES.dinnerStarch, color: "vert", bonusG: RECOVERY_RULES.dinnerStarch.value - base };
      dinner.notes.push(`Vert entretien (${rec.degraded.join(", ")}) : plus de féculents ce soir ; caféine avant 14h, coucher tôt`);
    } else if (lightDeficit && dinner?.starch?.color === "jaune") {
      // Déficit léger : même supplément au dîner qu'un Jour Vert.
      const bonusG = RECOVERY_RULES.dinnerStarch.value - DAY_TARGETS.vert.starch.value;
      dinner.starch = { ...dinner.starch, value: dinner.starch.value + bonusG, range: [dinner.starch.range[0] + bonusG, dinner.starch.range[1] + bonusG], bonusG };
      dinner.notes.push(`Récupération (${rec.degraded.join(", ")}) : pas de déficit, plus de féculents ce soir ; caféine avant 14h, coucher tôt`);
    }
  }

  // --- Plages d'effort : blocs cardio (Brick = 1 bloc) + musculation, puis enchaînements ---
  const spans = effortSpans(sessions, bike);
  const eveningSpan = spans.filter((sp) => sp.evening).at(-1) ?? null;

  // Repas tombant pendant une plage d'effort : repas principal décalé à la fin ; collation avancée
  // 30 min avant si elle reste ≥ 1 h après le déjeuner, sinon décalée à la fin. Répété jusqu'à ce
  // qu'aucune prise ne tombe dans une plage (plages successives).
  const inside = (t: number) => spans.find((e) => t >= toMinutes(e.start) && t < toMinutes(e.end));
  type LateDinner = NonNullable<DayPlan["lateDinner"]>;
  const late: { dinner: LateDinner | null } = { dinner: null };
  for (let pass = 0; pass < 10; pass++) {
    let moved = false;
    for (const meal of intakes) {
      const during = inside(toMinutes(meal.time));
      if (!during) continue;
      moved = true;
      const before = toMinutes(during.start) - PRE_SESSION_SNACK_LEAD_MIN;
      const lunch = toMinutes(intakes.find((i) => i.kind === "dejeuner")?.time ?? schedule.dejeuner);
      const early = toMinutes(during.start) - BREAKFAST_BEFORE_SESSION.leadMin;
      const tooCloseToLunch = meal.kind === "petit_dejeuner" && toMinutes(during.end) > lunch - BREAKFAST_BEFORE_SESSION.minGapBeforeLunchMin;
      if (meal.kind === "collation" && before >= lunch + 60 && !inside(before)) {
        meal.notes.push(`Avancée avant « ${during.title} » (prévue à ${meal.time})`);
        meal.time = fromMinutes(before);
      } else if (tooCloseToLunch && early >= toMinutes(BREAKFAST_BEFORE_SESSION.earliest) && !inside(early)) {
        // Longue séance du matin : petit-déjeuner pris AVANT (sinon il tomberait sur le déjeuner).
        meal.notes.push(`Avancé à ${fromMinutes(early)}, avant « ${during.title} » (prévu à ${meal.time}) : après la séance, il tomberait sur le déjeuner`);
        meal.time = fromMinutes(early);
      } else if (tooCloseToLunch) {
        // Départ trop matinal pour manger avant : petit-déjeuner après la séance, déjeuner reculé de 2 h.
        meal.notes.push(`Décalé après « ${during.title} » (prévu à ${meal.time})`);
        meal.time = during.end;
        const lunchMeal = intakes.find((i) => i.kind === "dejeuner");
        const lunchAt = toMinutes(during.end) + BREAKFAST_BEFORE_SESSION.minGapBeforeLunchMin;
        if (lunchMeal && toMinutes(lunchMeal.time) < lunchAt) {
          lunchMeal.notes.push(`Reculé à ${fromMinutes(lunchAt)} (prévu à ${lunchMeal.time}) : 2 h après le petit-déjeuner pris après « ${during.title} »`);
          lunchMeal.time = fromMinutes(lunchAt);
        }
      } else {
        meal.notes.push(`Décalé après « ${during.title} » (prévu à ${meal.time})`);
        if (meal.kind === "diner") late.dinner = { time: during.end, planned: late.dinner?.planned ?? meal.time, session: during.title, sessionEnd: during.end };
        meal.time = during.end;
      }
    }
    if (!moved) break;
  }

  // Séance du soir un jour de Bureau : vélotaf retour après la séance → dîner après le retour.
  if (eveningSpan) {
    const dinner = intakes.find((i) => i.kind === "diner");
    const earliest = toMinutes(eveningSpan.end) + EVENING_OFFICE_SESSION.dinnerAfterEndMin;
    if (dinner && toMinutes(dinner.time) < earliest) {
      dinner.notes.push(`Après « ${eveningSpan.title} » et le vélotaf retour (prévu à ${dinner.time})`);
      late.dinner = { time: fromMinutes(earliest), planned: late.dinner?.planned ?? dinner.time, session: eveningSpan.title, sessionEnd: eveningSpan.end };
      dinner.time = fromMinutes(earliest);
    }
    const collation = intakes.find((i) => i.kind === "collation");
    if (collation) collation.notes = collation.notes.map((n) => (n.startsWith("Goûter pré-côte") ? `Goûter pré-séance avant « ${eveningSpan.title} »` : n));
  }
  let snackMovedFor: number | null = null;
  // Séance de fin de journée un jour de Bureau : collation avancée (début − 2 h, ≤ 16h00, ≥ déjeuner + 2 h 30).
  if (input.office.today) {
    const late = spans.find((sp) => {
      const t = toMinutes(sp.start);
      return t >= toMinutes(EVENING_SESSION_SNACK.startWindow[0]) && t <= toMinutes(EVENING_SESSION_SNACK.startWindow[1]);
    });
    const collation = intakes.find((i) => i.kind === "collation");
    const lunch = intakes.find((i) => i.kind === "dejeuner");
    if (late && collation && lunch) {
      const target = Math.max(
        toMinutes(lunch.time) + EVENING_SESSION_SNACK.minAfterLunchMin,
        Math.min(toMinutes(EVENING_SESSION_SNACK.latest), toMinutes(late.start) - EVENING_SESSION_SNACK.leadMin),
      );
      // Cible dans une autre séance : 30 min avant celle-ci, si l'écart avec le déjeuner le permet.
      const blocking = inside(target);
      const at = blocking ? toMinutes(blocking.start) - PRE_SESSION_SNACK_LEAD_MIN : target;
      const minAt = toMinutes(lunch.time) + EVENING_SESSION_SNACK.minAfterLunchMin;
      if (at < toMinutes(collation.time) && at >= minAt && !inside(at)) {
        // Une seule note : l'heure d'origine du planning, sans l'ancien « Avancée avant / Décalé après ».
        collation.notes = collation.notes.filter((n) => !n.startsWith("Goûter pré-") && !n.startsWith("Avancée avant") && !n.startsWith("Décalé après"));
        collation.notes.push(`Avancée à ${fromMinutes(at)} (prévue à ${schedule.collation}) : prise au bureau avant le départ, digérée avant « ${late.title} » (${late.start})`);
        collation.time = fromMinutes(at);
        snackMovedFor = toMinutes(late.start);
      }
    }
  }
  // Espacement des quatre prises à 40 g (Athlète, 12 décembre 2026 : « on cherche à avoir 4 h entre les prises,
  // 3 h mini et 5 h maxi ») : l'heure de la collation n'est pas fixe, elle se cale chaque jour entre le déjeuner
  // et le dîner réels (après décalages dus aux séances). Une collation déjà placée par rapport à une séance
  // (avancée, décalée, goûter pré-séance) n'est pas touchée. Déjeuner et dîner à moins de 6 h l'un de l'autre :
  // le dîner recule (une heure au plus) pour laisser 3 h de chaque côté.
  {
    const lunch = intakes.find((i) => i.kind === "dejeuner");
    const collation = intakes.find((i) => i.kind === "collation");
    const dinner = intakes.find((i) => i.kind === "diner");
    const tied = (n: string) => n.startsWith("Avancée") || n.startsWith("Décalé") || n.startsWith("Goûter pré-séance");
    // Longue séance de l'après-midi : une collation avancée à moins de 3 h du déjeuner ne fait pas une vraie prise.
    // Elle devient la prise de récupération, 15 min après la séance (elle remplace le shaker), si cela reste à
    // 5 h au plus du déjeuner ; le dîner recule alors pour garder 3 h (une heure au plus).
    if (lunch && collation && dinner && snackMovedFor === null && collation.notes.some((n) => n.startsWith("Avancée avant")) &&
        toMinutes(collation.time) - toMinutes(lunch.time) < INTAKE_SPACING.minMin) {
      const span = spans.find((sp) => toMinutes(sp.start) >= toMinutes(collation.time));
      const at = span ? toMinutes(span.end) + POST_EFFORT.shakerOffsetMin : null;
      const dinnerAt = at === null ? null : Math.max(toMinutes(dinner.time), at + INTAKE_SPACING.minMin);
      if (span && at !== null && dinnerAt !== null && at - toMinutes(lunch.time) >= INTAKE_SPACING.minMin && at - toMinutes(lunch.time) <= INTAKE_SPACING.maxMin &&
          dinnerAt - toMinutes(dinner.time) <= INTAKE_SPACING.dinnerPushMaxMin && !inside(at)) {
        collation.notes = collation.notes.filter((n) => !n.startsWith("Avancée avant"));
        collation.notes.push(`Décalé après « ${span.title} » (prévu à ${schedule.collation}) : collation de récupération, à la place du shaker`);
        collation.time = fromMinutes(at);
        if (dinnerAt > toMinutes(dinner.time)) {
          dinner.notes.push(`Décalé à ${fromMinutes(dinnerAt)} (prévu à ${dinner.time}) : 3 h au moins entre deux prises`);
          dinner.time = fromMinutes(dinnerAt);
        }
      }
    }
    if (lunch && collation && dinner && snackMovedFor === null && !collation.notes.some(tied)) {
      const { minMin, targetMin, maxMin, dinnerPushMaxMin } = INTAKE_SPACING;
      const l = toMinutes(lunch.time);
      let d = toMinutes(dinner.time);
      // Déjeuner repoussé par un imprévu : le dîner garde son heure (toute la famille l'attend), la collation se met entre les deux.
      const lateLunch = input.mealTimes?.dejeuner !== undefined;
      if (!lateLunch && d - l < 2 * minMin && l + 2 * minMin - d <= dinnerPushMaxMin && !inside(l + 2 * minMin)) {
        const pushed = l + 2 * minMin;
        dinner.notes.push(`Décalé à ${fromMinutes(pushed)} (prévu à ${dinner.time}) : 3 h au moins entre deux prises`);
        dinner.time = fromMinutes(pushed);
        d = pushed;
      }
      const at = d - l >= 2 * minMin ? Math.min(Math.max(l + targetMin, l + minMin, d - maxMin), d - minMin) : Math.max(lateLunch ? l + LATE_LUNCH_SNACK_MIN : 0, Math.round((l + d) / 2 / 5) * 5);
      if (at !== toMinutes(collation.time) && !inside(at)) collation.time = fromMinutes(at);
    }
  }
  // Cardio peu après la collation (vélo de 17h00, collation de 16h30) : elle passe 1 h 30 avant, pour être digérée.
  // Jamais moins de 3 h après le déjeuner ; une collation de récupération ou déplacée par l'Athlète ne bouge pas.
  {
    const lunch = intakes.find((i) => i.kind === "dejeuner");
    const collation = intakes.find((i) => i.kind === "collation");
    if (lunch && collation && snackMovedFor === null && !input.mealTimes?.collation && !collation.notes.some((n) => n.startsWith("Décalé"))) {
      const t = toMinutes(collation.time);
      const next = sessions.find((e) => e.category === "cardio" && toMinutes(e.start) >= t && toMinutes(e.start) - t < SNACK_BEFORE_CARDIO_MIN);
      const at = next ? Math.max(toMinutes(lunch.time) + INTAKE_SPACING.minMin, toMinutes(next.start) - SNACK_BEFORE_CARDIO_MIN) : t;
      if (next && at < t && !inside(at)) {
        collation.notes = collation.notes.filter((n) => !n.startsWith("Avancée avant"));
        collation.notes.push(`Avancée à ${fromMinutes(at)} (prévue à ${collation.time}) : digérée avant « ${next.workout.title} » (${next.start})`);
        collation.time = fromMinutes(at);
      }
    }
  }
  const mealTime = (slot: MealSlot) => toMinutes(intakes.find((i) => i.kind === slot)?.time ?? schedule[slot]);

  // --- Lipides allégés avant grosse séance (Jour Rouge) ---
  const lowFatSlots = new Set<MealSlot>();
  const big = bigSession(sessions, color);
  if (big) {
    const start = toMinutes(big.start);
    for (const slot of MAIN_MEALS) {
      const t = mealTime(slot);
      if (t < start && start - t <= FAT.lowFatWindowMin) lowFatSlots.add(slot);
    }
  }
  const tomorrowBig = bigSession(tomorrowForDinner, classifyDay(tomorrowForDinner).color);
  if (tomorrowBig && toMinutes(tomorrowBig.start) < toMinutes(FAT.morningBefore)) lowFatSlots.add("diner");
  for (const meal of intakes) {
    if (!MEAL_SLOTS.includes(meal.kind as MealSlot) || !lowFatSlots.has(meal.kind as MealSlot)) continue;
    meal.lowFat = true;
    meal.notes.unshift(`Repas pauvre en graisses (≤ ${FAT.lowFatMealMaxG} g) avant la grosse séance : ni huile ni beurre ajoutés, rattrapés au dîner`);
  }

  // --- Cadre Riché : séance dure (VO2max, grosse séance d'un Jour Rouge, compétition) dans les 24 h,
  // compétition dans les 48 h ; ailleurs, crudités en entrée ---
  const efforts = [
    ...hardEffortsOf(input.date, sessions, big),
    ...hardEffortsOf(addDays(input.date, 1), tomorrowForDinner, tomorrowBig),
    ...(input.upcomingRaces ?? []).map((r) => ({ ...r, kind: "course" as const })),
  ];
  const windows = mealWindows(
    intakes.filter((i) => MEAL_SLOTS.includes(i.kind as MealSlot)).map((i) => ({ date: input.date, slot: i.kind as MealSlot, time: i.time })),
    efforts,
  );
  for (const meal of intakes) {
    if (!MEAL_SLOTS.includes(meal.kind as MealSlot)) continue;
    const w = windows.get(`${input.date}#${meal.kind}`);
    const main = meal.kind === "dejeuner" || meal.kind === "diner";
    if (w) meal.riche = w;
    if (w?.preEffort && main) {
      meal.cookedVegInsteadOfRaw = true;
      meal.notes = meal.notes.filter((n) => !n.startsWith("Légumes cuits digestes à la place des crudités"));
      meal.notes.push(`Avant « ${w.preEffort} » (Riché) : légumes très cuits, pelés, fondants (¼ d'assiette) ; ni crudités, ni wok croquant, ni viande rouge`);
    } else if (w?.preEffort && meal.kind === "collation") {
      meal.notes.push(`Avant « ${w.preEffort} » (Riché) : fruit mûr peu acide (banane, kaki) ou compote`);
    }
    if (w?.raceSoon) meal.notes.push(`Approche de « ${w.raceSoon} » (Riché) : sans gluten, lait de vache ni pommes de terre (riz basmati)`);
    if ((meal.kind === "dejeuner" || meal.kind === "diner") && !w?.preEffort && !meal.cookedVegInsteadOfRaw && !travel) {
      const crudite = cruditeFor(input.date, meal.kind, input.without);
      if (crudite) meal.starter = cruditeText(crudite);
    }
  }

  // --- Phase lutéale : seulement les jours avec une séance cardio ou de musculation ---
  const lutealApplied = !!input.options?.luteal && sessions.some((e) => e.category === "cardio" || e.category === "strength");

  // --- Tampon avant une séance à jeun (avant le petit-déjeuner) ---
  // Depuis le 17 décembre 2026 (avis des nutritionnistes, choix de l'Athlète) : seulement avant une séance intense
  // (HIIT compris), une séance de plus de 45 min, ou quand le petit-déjeuner tombe plus d'1 h après la fin.
  // Rien avant le vélotaf, le mouvement du matin ou une séance facile courte suivie du petit-déjeuner. Contenu :
  // 30 g de glucides, sans protéines (les 4 prises de 40 g couvrent le besoin).
  const breakfast = input.mealTimes?.petit_dejeuner ? toMinutes(planned.petit_dejeuner) : mealTime("petit_dejeuner");
  const preBreakfast = sessions
    .filter((e) => e.category !== "skipped" && e.category !== "commute" && e.category !== "movement" && toMinutes(e.start) < breakfast)
    .map((e) => ({
      start: toMinutes(e.start),
      title: e.workout.title,
      id: e.workout.id as string | null,
      needed: e.intense || e.workout.durationMin > PRE_EFFORT_BUFFER.easyMaxMin || breakfast - toMinutes(e.end) > PRE_EFFORT_BUFFER.breakfastWithinMin,
    }));
  // Le vélotaf aller ne demande pas de tampon, mais s'il passe avant une séance qui en demande un, le tampon se prend avant lui.
  if (bike && toMinutes(COMMUTE_RULES.outbound) < breakfast)
    preBreakfast.push({ start: toMinutes(COMMUTE_RULES.outbound), title: "Vélotaf aller", id: null, needed: false });
  const first = preBreakfast.sort((a, b) => a.start - b.start)[0];
  const demanding = preBreakfast.find((p) => p.needed);
  if (first && demanding) {
    const kind = PRE_EFFORT_BUFFER.carbs;
    const carbs = lutealApplied ? Math.min(LUTEAL_RULES.bufferMaxCarbsG, kind.carbsG + LUTEAL_RULES.bufferExtraCarbsG) : kind.carbsG;
    const content = lutealApplied ? kind.lutealContent : kind.content;
    intakes.push({
      kind: "tampon",
      time: fromMinutes(first.start - PRE_EFFORT_BUFFER.leadMin),
      label: "Avant la séance",
      protein: { value: 0, range: [0, 0] },
      carbsG: carbs,
      starch: null,
      lowFat: false,
      cookedVegInsteadOfRaw: false,
      officeFriendlyRequired: false,
      postEffort: false,
      notes: [`${content} — 10–15 min avant « ${first.title} »${demanding !== first ? ` (puis « ${demanding.title} »)` : ""}`],
      workoutId: first.id,
      locked: false,
    });
  }

  // --- Pont énergétique liquide entre vélo/HT et natation rapprochés ---
  for (const sp of spans) {
    if (!sp.bridge) continue;
    intakes.push({
      kind: "pont",
      time: sp.bridge.time,
      label: "Entre les deux séances",
      protein: { value: 0, range: [0, 0] },
      carbsG: 0,
      starch: null,
      lowFat: false,
      cookedVegInsteadOfRaw: false,
      officeFriendlyRequired: false,
      postEffort: false,
      notes: [`${RIDE_SWIM_CHAIN.bridge} — avant « ${sp.bridge.before} »`],
      workoutId: null,
      locked: false,
    });
  }

  // --- Fenêtre post-effort (une fois par plage d'effort) ---
  const settingG = Math.min(
    PROTEIN.shakerSetting.max,
    Math.max(PROTEIN.shakerSetting.min, Math.round(input.options?.shakerProteinG ?? PROTEIN.shakerSetting.default)),
  );
  // Phase lutéale : +5 g seulement si la dose réglée est < 40 g, plafond 40 g.
  const shakerG = lutealApplied && settingG < LUTEAL_RULES.shakerMaxG ? Math.min(LUTEAL_RULES.shakerMaxG, settingG + LUTEAL_RULES.shakerExtraG) : settingG;
  const shaker = (time: number, note: string, id: string): Intake => ({
    kind: "shaker",
    time: fromMinutes(time),
    label: "Shaker post-effort",
    protein: { value: shakerG, range: PROTEIN.postEffort.range },
    carbsG: 0,
    starch: null,
    lowFat: false,
    cookedVegInsteadOfRaw: false,
    officeFriendlyRequired: false,
    postEffort: true,
    notes: [`${POST_EFFORT.content}, ${shakerG} g de protéines (${clearWheyPowderG(shakerG)} g de poudre) — ${note}`],
    workoutId: id,
    locked: false,
  });
  // Repas repoussé par un imprévu : il compte toujours comme celui d'après la séance (pas de shaker à préparer en plus).
  // Séance déplacée un jour de Bureau : le sac est déjà fait sans ce shaker, le repas suivant la nourrit.
  const delayed = (i: Intake, sessionId: string) =>
    input.mealTimes?.[i.kind as MealSlot] || (input.office.today && sessions.some((e) => e.workout.id === sessionId && e.workout.movedFrom !== undefined)) ? MOVED_MEAL_COVERS_MIN : 0;
  spans.forEach((e, k) => {
    const end = toMinutes(e.end);
    // Une autre séance démarre dans les 45 min : la fenêtre post-effort est reportée après celle-ci.
    const next = spans[k + 1];
    if (next && toMinutes(next.start) - end <= POST_EFFORT.windowMaxMin) return;
    // Repas principal apportant au moins la dose du shaker dans les 30 min : il couvre la fenêtre.
    const meal = intakes.find(
      (i) =>
        (MAIN_MEALS.includes(i.kind as MealSlot) || (i.kind === "collation" && i.notes.some((n) => n.includes("collation de récupération")))) &&
        i.protein.value >= shakerG &&
        toMinutes(i.time) >= end &&
        toMinutes(i.time) <= end + (i.kind === "petit_dejeuner" || !e.evening ? POST_EFFORT.breakfastCoversWithinMin : POST_EFFORT.mealCoversWithinMin) + delayed(i, e.lastId),
    );
    if (meal) {
      meal.postEffort = true;
      meal.notes.push(`Couvre la fenêtre post-effort après « ${e.bridge ? e.lastTitle : e.title} »`);
    } else if (e.evening) {
      intakes.push(shaker(end, `dès la fin de « ${e.title} » (vestiaires), avant le vélotaf retour`, e.lastId));
    } else if (e.bridge) {
      intakes.push(shaker(end, `juste après « ${e.lastTitle} »`, e.lastId));
    } else {
      intakes.push(shaker(end + POST_EFFORT.shakerOffsetMin, `dans les 30–45 min après « ${e.title} » (prochain repas trop éloigné)`, e.lastId));
    }
  });

  // --- Mini-tampon pré-séance : séance ≥ 3 h après la dernière prise du jour (repas ou collation) ---
  // Musculation / mouvement → protéines seules ; cardio ou intense → + compote (+10 g en phase lutéale).
  // Rien avant le petit-déjeuner (tampon avant la séance), ni pour le vélotaf. Un seul par jour.
  // « Prise » : repas, collation, mais aussi shaker / pont (jamais 55 g de protéines en 5 min).
  const mealTimes = intakes.filter((i) => MEAL_SLOTS.includes(i.kind as MealSlot) || i.kind === "shaker" || i.kind === "pont").map((i) => toMinutes(i.time));
  const between = [
    ...spans.map((sp) => {
      const inSpan = sessions.filter((e) => sp.starts.includes(e.start) && (e.category === "cardio" || e.category === "strength"));
      return { start: toMinutes(sp.start), title: sp.title, id: sp.lastId, cardio: inSpan.some((e) => e.category === "cardio" || e.intense) };
    }),
    // Petite course (≤ 25 min) seulement, jamais une simple marche.
    ...sessions
      .filter((e) => e.category === "movement" && e.workout.discipline !== "walk")
      .map((e) => ({ start: toMinutes(e.start), title: e.workout.title, id: e.workout.id as string | null, cardio: e.intense })),
  ].sort((a, b) => a.start - b.start);
  for (const s of between) {
    // La séance qui a fait avancer la collation est couverte par celle-ci (pas de mini-tampon en plus).
    if (s.start === snackMovedFor) continue;
    const last = Math.max(...mealTimes.filter((t) => t <= s.start));
    if (!Number.isFinite(last) || s.start - last < PRE_SESSION_BUFFER.minGapMin) continue;
    // Jamais pendant une séance précédente (ex. vélo 09h00–10h15 puis musculation 10h45).
    const at = s.start - PRE_SESSION_BUFFER.leadMin;
    if (spans.some((sp) => toMinutes(sp.start) < s.start && toMinutes(sp.end) > at)) continue;
    const kind = s.cardio ? PRE_SESSION_BUFFER.cardio : PRE_SESSION_BUFFER.light;
    const carbs = s.cardio && lutealApplied ? kind.carbsG + LUTEAL_RULES.bufferExtraCarbsG : kind.carbsG;
    intakes.push({
      kind: "tampon_seance",
      time: fromMinutes(s.start - PRE_SESSION_BUFFER.leadMin),
      label: "Avant la séance",
      protein: PROTEIN.buffer,
      carbsG: carbs,
      starch: null,
      lowFat: false,
      cookedVegInsteadOfRaw: false,
      officeFriendlyRequired: false,
      postEffort: false,
      notes: [`${carbs !== kind.carbsG ? kind.lutealContent : kind.content} — 30–45 min avant « ${s.title} » (dernière prise il y a ${Math.floor((s.start - last) / 60)} h ${String((s.start - last) % 60).padStart(2, "0")})`],
      workoutId: s.id,
      locked: false,
    });
    break;
  }

  intakes.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
  for (const i of intakes) i.locked = compareLocal({ date: input.date, time: i.time }, input.now) < 0;

  // --- Fueling intra-effort ---
  const intraFueling: IntraFueling[] = fuelingBlocks(sessions, input.office.today)
    .map((b) => {
      const h = b.durationMin / 60;
      const rides = sessions.filter((e) => b.workoutIds.includes(e.workout.id) && e.workout.discipline === "ride");
      const rideMin = rides.reduce((t, e) => t + e.workout.durationMin, 0);
      // Une compétition se prépare à part.
      const long = rideMin >= INTRA_FUELING.longRideMinMin && !rides.some((e) => e.workout.isRace);
      return {
        workoutId: b.workoutIds[0] ?? b.id,
        title: b.title,
        carbsPerHour: INTRA_FUELING.carbsPerHour,
        sodiumMgPerL: lutealApplied ? LUTEAL_RULES.sodiumMgPerL : INTRA_FUELING.sodiumMgPerL,
        totalCarbsG: [Math.round(h * INTRA_FUELING.carbsPerHour[0]), Math.round(h * INTRA_FUELING.carbsPerHour[1])],
        durationMin: b.durationMin,
        neededForEnergy: false,
        ...(long ? { longRideMin: rideMin } : {}),
      };
    });
  const effortCarbsG = intraFueling.reduce<[number, number]>(
    (acc, f) => [acc[0] + f.totalCarbsG[0], acc[1] + f.totalCarbsG[1]],
    [0, 0],
  );

  // --- Objectif « m'affiner » / entretien (phase de saison et pauses automatiques) ---
  const goal: GoalPhase = goalPhase({
    setting: input.options?.goal?.setting ?? { mode: "affiner", since: input.date },
    ...input.options?.goal,
    date: input.date,
    recoveryTriggered: maintenance,
  });
  // Pause due au seul garde-fou récupération : le bonus « Vert entretien » du dîner tient lieu de glucides en plus (non-cumul).
  const extraCarbs = goal.phase === "entretien" && goal.reasons.some((r) => r !== "recuperation");
  const extra = extraCarbs ? maintenanceCarbs(kind) : { plateG: 0, starchPerMealG: 0 };
  if (extra.starchPerMealG > 0)
    for (const i of intakes)
      if (i.starch) i.starch = { ...i.starch, value: i.starch.value + extra.starchPerMealG, range: [i.starch.range[0] + extra.starchPerMealG, i.starch.range[1] + extra.starchPerMealG] };

  // --- Plancher d'énergie disponible (déficit par type de journée) ---
  // Pas de déficit en entretien, ni la veille d'une grosse séance (J-1 : dîner monté d'un cran).
  // Ni le lendemain d'un vélo de 3 h ou plus : portions sans cran, sans rien ajouter d'autre.
  const afterLongestRide = hasLongRide(yesterday, COLOR_RULES.dayAfterLongestRideMinMin);
  const noDeficit = j1.active || afterLongestRide || goal.phase === "entretien";
  const energy: { deficitKcal: readonly [number, number]; ea: readonly [number, number] } = {
    deficitKcal: noDeficit ? ([0, 0] as const) : DAY_TARGETS[kind].deficitKcal,
    ea: noDeficit && DAY_TARGETS[kind].deficitKcal[1] > 0 ? DAY_TARGETS.jaune_endurance.ea : DAY_TARGETS[kind].ea,
  };
  // Point des 4 semaines : crans de déficit en plus, seulement les jours à déficit (Vert, musculation).
  const steps = noDeficit || DAY_TARGETS[kind].deficitKcal[1] === 0 ? 0 : Math.max(0, Math.min(CHECKPOINT.maxSteps, input.options?.goal?.deficitSteps ?? 0));
  let cutTotalG = 0;
  if (steps > 0)
    for (const i of intakes)
      if (i.starch) {
        const cut = stepCutG(i.starch.value, steps);
        if (cut === 0) continue;
        cutTotalG += cut;
        i.starch = { ...i.starch, value: i.starch.value - cut, range: [i.starch.range[0] - cut, i.starch.range[1] - cut], cutG: cut };
      }
  const cutCarbsG = Math.round(cutTotalG * COOKED_STARCH_CARB_RATIO);
  if (cutTotalG > 0) {
    intakes.find((i) => i.starch?.cutG)?.notes.push(`Féculents réduits (${steps} cran${steps > 1 ? "s" : ""} de déficit)`);
    const cutKcal = Math.round((cutTotalG * COOKED_STARCH_CARB_RATIO * 4) / 10) * 10;
    energy.deficitKcal = [energy.deficitKcal[0] + cutKcal, energy.deficitKcal[1] + cutKcal];
  }
  const eaFloor = ENERGY_FLOOR.eaMin - steps * CHECKPOINT.floorPerStep;
  const basePlate = shiftRange(
    plateCarbs(kind, dinnerColor),
    -cutCarbsG + extra.plateG + Math.round((intakes.find((i) => i.kind === "diner")?.starch?.bonusG ?? 0) * COOKED_STARCH_CARB_RATIO),
  );
  const topUp = energyTopUp({
    sessions, bike, intakes, effortCarbsLowG: effortCarbsG[0], plateCarbsG: basePlate, fatG: fatRange,
    eaFloor, leanMassKg: input.options?.leanMassKg ?? ENERGY_FLOOR.defaultLeanMassKg,
  });
  if (topUp.perMealG > 0) {
    for (const i of intakes)
      if (i.starch) i.starch = { ...i.starch, value: i.starch.value + topUp.perMealG, range: [i.starch.range[0] + topUp.perMealG, i.starch.range[1] + topUp.perMealG], topUpG: topUp.perMealG };
    const lunch = intakes.find((i) => i.kind === "dejeuner");
    lunch?.notes.push(`Plus de féculents midi et soir : séance(s) du jour, pour ne pas descendre sous ${eaFloor} kcal/kg de masse maigre`);
  }
  const leanMassKg = input.options?.leanMassKg ?? ENERGY_FLOOR.defaultLeanMassKg;
  const withoutFueling = topUp.plannedEa - (4 * effortCarbsG[0]) / leanMassKg;
  if (withoutFueling < EA_RULES.lowBelow) for (const f of intraFueling) f.neededForEnergy = true;
  const lego = intakes.filter((i) => i.starch).length;
  const plateCarbsG = shiftRange(basePlate, Math.round(topUp.perMealG * lego * COOKED_STARCH_CARB_RATIO));

  return {
    ...(input.without?.length ? { without: input.without } : {}),
    date: input.date,
    isOfficeDay: input.office.today && !travel,
    isTravelDay: travel,
    ...(input.leave ? { isLeaveDay: true } : {}),
    commute: input.office.today ? commute : null,
    classification,
    sessions,
    untimed: {
      today: sessions
        .filter((e) => (e.category === "cardio" || e.category === "strength") && hasAssumedStart(e.workout))
        .map((e) => ({ title: e.workout.title, start: e.start })),
      tomorrow: input.workouts.tomorrow
        .filter((w) => hasAssumedStart(w) && ["cardio", "strength"].includes(categorize(w, input.office.tomorrow)))
        .map((w) => ({ title: w.title, start: effectiveStart(w, input.office.tomorrow) })),
    },
    lunchColor,
    dinnerColor,
    j1,
    intakes,
    intraFueling,
    targets: {
      proteinG: PROTEIN.dailyRange,
      plateCarbsG,
      effortCarbsG,
      effortProteinG: intakes.filter((i) => EFFORT_PROTEIN_KINDS.includes(i.kind)).reduce((s, i) => s + i.protein.value, 0),
      // Allègement porté par les repas concernés (≤ 12 g chacun) ; retour aux lipides normaux après la séance.
      fatG: fatRange,
      energy: { ...energy, plannedEa: topUp.plannedEa, goal, ...(afterLongestRide ? { afterLongestRide: true as const } : {}) },
    },
    movement: {
      mode: proposal.mode,
      reason: proposal.reason,
      start: proposal.mode === "covered" ? null : input.office.today ? fromMinutes(mealTime("dejeuner") + WALK.officeAfterLunchMin) : WALK.start,
      status: movementState,
    },
    recovery: { maintenance, degraded: maintenance ? rec.degraded : [] },
    luteal: { active: !!input.options?.luteal, applied: lutealApplied, notes: lutealApplied ? [LUTEAL_RULES.hydration] : [] },
    // Heure finale du dîner (d'autres règles ont pu la retoucher après le décalage).
    lateDinner: late.dinner ? { ...late.dinner, time: intakes.find((i) => i.kind === "diner")?.time ?? late.dinner.time } : null,
  };
}

/**
 * Empreinte du dîner telle que vue par le Conjoint (plat exclu, ajouté au jalon menu).
 * Une alerte Conjoint n'est envoyée que si cette empreinte change.
 */
/**
 * Empreinte de la carte Conjoint : le dîner, plus le retour tardif de l'Athlète (séance du soir
 * ajoutée, déplacée ou zappée après l'envoi de la carte → le Conjoint est prévenu).
 */
export function conjointSignature(plan: DayPlan): string {
  return plan.lateDinner ? `${dinnerSignature(plan)}|retard:${plan.lateDinner.time}` : dinnerSignature(plan);
}

export function dinnerSignature(plan: DayPlan): string {
  const d = plan.intakes.find((i) => i.kind === "diner");
  return JSON.stringify({
    color: plan.dinnerColor,
    // Bonus « Vert entretien », appoint du plancher d'énergie et ajustement aux plats du jour (quelques dizaines de
    // grammes) exclus : pas d'alerte Conjoint dédiée.
    starchG: d?.starch ? d.starch.value - (d.starch.bonusG ?? 0) - (d.starch.topUpG ?? 0) - (d.starch.dishesG ?? 0) : null,
    cookedVeg: d?.cookedVegInsteadOfRaw ?? false,
    lowFat: d?.lowFat ?? false,
    // Athlète en déplacement : pas d'assiette Athlète (carte Conjoint différente).
    away: plan.isTravelDay,
  });
}
