import { classifyDay, upgradeColor, type DayClassification } from "./color";
import {
  DAILY_PLATE_CARBS,
  FAT,
  INTRA_FUELING,
  MEAL_SCHEDULE,
  OFFICE_SLOTS,
  POST_EFFORT,
  PRE_EFFORT_BUFFER,
  PROTEIN,
  STARCH_PER_MEAL,
  COMMUTE_RULES,
  type GramTarget,
  type MealSchedule,
} from "./constants";
import { computeJ1, workoutsForTonightsDinner, type J1Result } from "./j1";
import { hrvIsLow, movementStatus, proposeMovement } from "./movement";
import { evaluateSessions, type SessionEval } from "./sessions";
import { compareLocal, fromMinutes, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";
import {
  MEAL_SLOTS,
  type DayColor,
  type MealSlot,
  type MovementMode,
  type MovementSlot,
  type MovementStatus,
  type WellnessPoint,
  type Workout,
} from "./types";

export type IntakeKind = "tampon" | MealSlot | "shaker";

export interface Intake {
  kind: IntakeKind;
  time: HHMM;
  label: string;
  protein: GramTarget;
  /** Féculents Lego cuits (déjeuner / dîner uniquement). */
  starch: (GramTarget & { color: DayColor }) | null;
  /** Repas pauvre en graisses (vidange gastrique avant grosse séance en Jour Rouge). */
  lowFat: boolean;
  /** Règle J-1 : légumes cuits digestes à la place des crudités. */
  cookedVegInsteadOfRaw: boolean;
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
}

export interface DayPlan {
  date: IsoDate;
  isOfficeDay: boolean;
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
    fatG: readonly [number, number];
  };
  movement: { mode: MovementMode; reasons: string[]; slot: MovementSlot | null; status: MovementStatus };
}

export interface DayPlanInput {
  date: IsoDate;
  now: LocalNow;
  workouts: { yesterday: readonly Workout[]; today: readonly Workout[]; tomorrow: readonly Workout[] };
  office: { yesterday: boolean; today: boolean; tomorrow: boolean };
  hrvSeries: readonly WellnessPoint[];
  tendonStiffness: boolean;
  movementSlot: MovementSlot | null;
  movementManualStatus: MovementStatus;
  schedules?: { office: MealSchedule; remote: MealSchedule };
}

const MAIN_MEALS: readonly MealSlot[] = ["petit_dejeuner", "dejeuner", "diner"];

const MEAL_LABELS: Record<MealSlot, string> = {
  petit_dejeuner: "Petit-déjeuner",
  dejeuner: "Déjeuner",
  collation: "Collation",
  diner: "Dîner",
};

/** Grosse séance d'un Jour Rouge = séance cardio au TSS le plus élevé. */
export function bigSession(evals: readonly SessionEval[], color: DayColor): SessionEval | null {
  if (color !== "rouge") return null;
  const cardio = evals.filter((e) => e.category === "cardio");
  if (cardio.length === 0) return null;
  return cardio.reduce((best, e) =>
    e.tss > best.tss || (e.tss === best.tss && e.workout.durationMin > best.workout.durationMin) ? e : best,
  );
}

/** Dernier repas principal strictement avant `start`, ou `null` si la séance précède le petit-déjeuner. */
function mealBefore(schedule: MealSchedule, start: HHMM): MealSlot | null {
  let found: MealSlot | null = null;
  for (const slot of MAIN_MEALS) if (toMinutes(schedule[slot]) < toMinutes(start)) found = slot;
  return found;
}

export function computeDayPlan(input: DayPlanInput): DayPlan {
  const schedules = input.schedules ?? MEAL_SCHEDULE;
  const schedule = input.office.today ? schedules.office : schedules.remote;
  const tomorrowSchedule = input.office.tomorrow ? schedules.office : schedules.remote;

  const sessions = evaluateSessions(input.workouts.today, input.office.today);
  const yesterdayEvals = evaluateSessions(input.workouts.yesterday, input.office.yesterday);
  const tomorrowForDinner = evaluateSessions(
    workoutsForTonightsDinner(input.workouts.tomorrow, input.date),
    input.office.tomorrow,
  );

  const classification = classifyDay(sessions);
  const color = classification.color;
  const j1 = computeJ1(tomorrowForDinner);
  const lunchColor = color;
  const dinnerColor = j1.active ? upgradeColor(color) : color;

  // --- Lipides allégés avant grosse séance (Jour Rouge) ---
  const lowFatSlots = new Set<MealSlot>();
  const big = bigSession(sessions, color);
  if (big) {
    const slot = mealBefore(schedule, big.start);
    if (slot) lowFatSlots.add(slot);
  }
  const tomorrowBig = bigSession(tomorrowForDinner, classifyDay(tomorrowForDinner).color);
  if (tomorrowBig && mealBefore(tomorrowSchedule, tomorrowBig.start) === null) lowFatSlots.add("diner");

  // --- Repas principaux ---
  const intakes: Intake[] = MEAL_SLOTS.map((slot) => {
    const isLegoMeal = slot === "dejeuner" || slot === "diner";
    const mealColor = slot === "diner" ? dinnerColor : lunchColor;
    const notes: string[] = [];
    const lowFat = lowFatSlots.has(slot);
    if (lowFat) notes.push(`Repas pauvre en graisses (≤ ${FAT.lowFatMealMaxG} g) avant la grosse séance`);
    const cookedVeg = slot === "diner" && j1.active;
    if (cookedVeg) notes.push("Légumes cuits digestes à la place des crudités (anticipation J-1)");
    if (slot === "diner" && j1.active && j1.reason) notes.push(j1.reason);
    if (slot === "dejeuner" && input.movementSlot === "apres_dejeuner")
      notes.push("Mouvement juste après : alléger graisses et crudités (reportées au dîner)");
    if (slot === "collation" && input.office.today) notes.push("Goûter pré-côte avant le vélotaf retour");
    return {
      kind: slot,
      time: schedule[slot],
      label: MEAL_LABELS[slot],
      protein: slot === "collation" ? PROTEIN.collation : PROTEIN.mainMeal,
      starch: isLegoMeal ? { ...STARCH_PER_MEAL[mealColor], color: mealColor } : null,
      lowFat,
      cookedVegInsteadOfRaw: cookedVeg,
      officeFriendlyRequired: input.office.today && OFFICE_SLOTS.includes(slot),
      postEffort: false,
      notes,
      workoutId: null,
      locked: false,
    };
  });

  // --- Tampon anti-cortisol : toute séance (vélotaf compris) avant le petit-déjeuner ---
  const breakfast = toMinutes(schedule.petit_dejeuner);
  const preBreakfast = sessions
    .filter((e) => e.category !== "skipped" && toMinutes(e.start) < breakfast)
    .map((e) => ({ start: toMinutes(e.start), title: e.workout.title, id: e.workout.id as string | null }));
  if (input.office.today && toMinutes(COMMUTE_RULES.outbound) < breakfast) {
    preBreakfast.push({ start: toMinutes(COMMUTE_RULES.outbound), title: "Vélotaf aller", id: null });
  }
  const first = preBreakfast.sort((a, b) => a.start - b.start)[0];
  if (first) {
    intakes.push({
      kind: "tampon",
      time: fromMinutes(first.start - PRE_EFFORT_BUFFER.leadMin),
      label: "Tampon anti-cortisol",
      protein: PROTEIN.buffer,
      starch: null,
      lowFat: false,
      cookedVegInsteadOfRaw: false,
      officeFriendlyRequired: false,
      postEffort: false,
      notes: [`${PRE_EFFORT_BUFFER.content} — 10–15 min avant « ${first.title} »`],
      workoutId: first.id,
      locked: false,
    });
  }

  // --- Fenêtre post-effort (cardio + musculation) ---
  for (const e of sessions) {
    if (e.category !== "cardio" && e.category !== "strength") continue;
    const end = toMinutes(e.end);
    const meal = intakes.find(
      (i) => i.kind !== "tampon" && i.kind !== "shaker" && toMinutes(i.time) >= end && toMinutes(i.time) <= end + POST_EFFORT.windowMaxMin,
    );
    if (meal) {
      meal.postEffort = true;
      meal.notes.push(`Fenêtre post-effort après « ${e.workout.title} »`);
    } else {
      intakes.push({
        kind: "shaker",
        time: fromMinutes(end + POST_EFFORT.shakerOffsetMin),
        label: "Shaker post-effort",
        protein: PROTEIN.postEffort,
        starch: null,
        lowFat: false,
        cookedVegInsteadOfRaw: false,
        officeFriendlyRequired: false,
        postEffort: true,
        notes: [`${POST_EFFORT.content} — dans les 30–45 min après « ${e.workout.title} »`],
        workoutId: e.workout.id,
        locked: false,
      });
    }
  }

  intakes.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
  for (const i of intakes) i.locked = compareLocal({ date: input.date, time: i.time }, input.now) < 0;

  // --- Fueling intra-effort ---
  const intraFueling: IntraFueling[] = sessions
    .filter((e) => e.category === "cardio" && (color === "rouge" || e.workout.durationMin > INTRA_FUELING.aboveDurationMin))
    .map((e) => {
      const h = e.workout.durationMin / 60;
      return {
        workoutId: e.workout.id,
        title: e.workout.title,
        carbsPerHour: INTRA_FUELING.carbsPerHour,
        sodiumMgPerL: INTRA_FUELING.sodiumMgPerL,
        totalCarbsG: [Math.round(h * INTRA_FUELING.carbsPerHour[0]), Math.round(h * INTRA_FUELING.carbsPerHour[1])],
      };
    });
  const effortCarbsG = intraFueling.reduce<[number, number]>(
    (acc, f) => [acc[0] + f.totalCarbsG[0], acc[1] + f.totalCarbsG[1]],
    [0, 0],
  );

  // --- Mouvement quotidien ---
  const proposal = proposeMovement({
    todayEvals: sessions,
    yesterdayEvals,
    hrvLow: hrvIsLow(input.hrvSeries, input.date),
    tendonStiffness: input.tendonStiffness,
  });

  return {
    date: input.date,
    isOfficeDay: input.office.today,
    classification,
    sessions,
    lunchColor,
    dinnerColor,
    j1,
    intakes,
    intraFueling,
    targets: {
      proteinG: PROTEIN.dailyRange,
      plateCarbsG: DAILY_PLATE_CARBS[color],
      effortCarbsG,
      fatG: lowFatSlots.size > 0 ? FAT.lightDailyRange : FAT.normalDailyRange,
    },
    movement: {
      mode: proposal.mode,
      reasons: proposal.reasons,
      slot: input.movementSlot,
      status: movementStatus(input.movementManualStatus, input.workouts.today, proposal.mode),
    },
  };
}

/**
 * Empreinte du dîner telle que vue par le Conjoint (plat exclu, ajouté au jalon menu).
 * Une alerte Conjoint n'est envoyée que si cette empreinte change.
 */
export function dinnerSignature(plan: DayPlan): string {
  const d = plan.intakes.find((i) => i.kind === "diner");
  return JSON.stringify({
    color: plan.dinnerColor,
    starchG: d?.starch?.value ?? null,
    cookedVeg: d?.cookedVegInsteadOfRaw ?? false,
    lowFat: d?.lowFat ?? false,
  });
}
