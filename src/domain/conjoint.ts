import { COMPLETE_DISH } from "./bread";
import { plateOf, reheatText } from "./plate";
import { asideText, shareText, type Serving } from "./servings";
import { eveningWorkMin } from "./menu";
import { stepsNow, withNeeds } from "./steps";
import { starchPortionG } from "./starchPortion";
import { STARCH_INFO } from "./constants";
import { formatQuantity } from "./shopping";
import { mealKey, needsThaw, starchSourceAt, starchSourceText, type StarchSources } from "./storage";
import type { DayPlan } from "./dayPlan";
import type { Recipe } from "./recipe.schema";
import { addDays, clock, fromMinutes, toMinutes, type HHMM } from "./time";
import type { MealSlot } from "./types";

type R = { id?: number } & Pick<Recipe, "title" | "reheat_steps" | "lego" | "cooked_veg_swap" | "crudites" | "storage"> & {
  egg_status?: Recipe["egg_status"];
  starch_included?: boolean;
} & Partial<Pick<Recipe, "sos_kind" | "eaten_cold" | "batch_cooking" | "appliance" | "oven_temp_c" | "prep_active_min" | "temps_cuisson_autonome_min" | "extra_tasks" | "steps_md" | "kind" | "ingredients" | "yield_athlete_meals">>;

/** Carte Conjoint (17h30) en 3 blocs fixes — affichée sur le tableau de bord et envoyée par Telegram. */
export interface ConjointCard {
  familyBase: {
    dish: string | null;
    /** « Pour réchauffer chaque assiette : 2 min 30 au micro-ondes, couvert. », « Ça se mange froid. » ; `null` : cuit ce soir. */
    reheat: string | null;
    /** Cuisson du jour (plat hors batch) : qui s'en occupe, à quelle heure, durée et étapes. `null` : plat du batch à réchauffer. */
    cook?: { by: "conjoint" | "athlete"; at: HHMM; min: number; steps: string[]; fromBatch: boolean } | null;
  };
  /** L'Athlète rentre tard à cause d'une séance : heure de son dîner, séance en cause. */
  lateReturn?: { dinnerTime: string; plannedTime: string; session: string; sessionEnd: string } | null;
  athletePlate: {
    /** « un tiers du plat » : ce qui fait ses protéines ; `null` tant que le menu ne le dit pas. */
    share: string | null;
    proteinG: number;
    starchG: number | null;
    starchLabel: string | null;
    /** D'où sort son féculent, quand il faut le dire : « au congélateur : 3 min au micro-ondes ». */
    starchFrom: string | null;
    vegetables: string | null;
    lowFat: boolean;
    /** Plat complet hors-Lego : pas de pesée. */
    completeDish: string | null;
    /** Entrée et son huile, dessert : quantités exactes, à poser à côté du plat. */
    sides: string[];
  };
  /** À sortir du congélateur ce soir pour demain : seulement quand l'Athlète n'est pas là pour le faire. */
  tomorrowMorning: string[];
  /** À sortir du congélateur ce matin : le plat du dîner de ce soir (12 h de décongélation au frigo). */
  thisMorning: string[];
  /** Le conjoint partage-t-il le dîner ce soir ? */
  partnerAtDinner: boolean;
  /** Athlète en déplacement, ou au resto sans la famille : pas d'assiette Athlète à préparer. */
  athleteAway: "deplacement" | "resto" | null;
  /** Le conjoint cuisine, ou l'Athlète est absent : la part du dîner à garder pour demain midi. */
  keepBox: string | null;
  /** Resto en famille ce soir : rien à préparer du tout. */
  familyOut: boolean;
  /** Alertes allergie (plat « contient des œufs » prévu sur un repas partagé). */
  allergyAlerts: string[];
  /** Plat du dîner « contient des œufs » (prévu parce qu'il est noté absent) : à ne pas manger. */
  dinnerHasEggs: boolean;
}

export function buildConjointCard(input: {
  plan: DayPlan;
  dinner: R | null;
  tomorrow: Partial<Record<MealSlot, R>>;
  partnerAtDinner?: boolean;
  /** Resto ce soir (« Un imprévu ? »). */
  dinnerOut?: "famille" | "seule" | null;
  /** Quantités et parts du dîner (`weekServings`). */
  serving?: Serving;
  /** Demain au Bureau : ce qui est gardé ce soir est sa boîte. */
  tomorrowOffice?: boolean;
  allergy?: readonly { slot: MealSlot; title: string }[];
  /** Portions de bases servies demain depuis le congélateur (plan de batch de la semaine). */
  frozenBases?: readonly { title: string; grams: number }[];
  /** Où attend le féculent de chaque repas (`mealKey`). */
  starchFrom?: StarchSources;
}): ConjointCard {
  const d = input.plan.intakes.find((i) => i.kind === "diner");
  const starch = input.dinner?.lego.starch_options[0];
  const complete = input.dinner?.starch_included ?? false;
  const plate = d && input.dinner ? plateOf(d, input.dinner) : null;
  // Cuisson du jour : le plat n'est pas dans les boîtes du batch, il est à cuisiner ce soir.
  const fresh = input.dinner?.batch_cooking === false;
  const starchFrom = plate?.starch ? starchSourceAt(input.dinner!, mealKey(input.plan.date, "diner"), input.starchFrom, fresh) : undefined;
  const vegetables = d?.cookedVegInsteadOfRaw
    ? `Légumes cuits à la place des crudités${input.dinner?.cooked_veg_swap ? ` : ${input.dinner.cooked_veg_swap}` : ""}`
    : input.dinner?.crudites
      ? "Crudités comme prévu"
      : null;

  const tomorrowMorning: string[] = [];
  if (input.plan.isTravelDay) {
    // Le dîner de demain se sort demain matin (`thisMorning` de demain), pas la veille au soir.
    for (const [slot, r] of Object.entries(input.tomorrow) as [MealSlot, R][])
      if (slot !== "diner" && needsThaw(r, addDays(input.plan.date, 1)) && r.id !== input.dinner?.id)
        tomorrowMorning.push(`Sortir « ${r.title} » du congélateur ce soir (${{ petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation" }[slot]})`);
    for (const b of input.frozenBases ?? [])
      if (b.grams > 0) tomorrowMorning.push(`Sortir ${formatQuantity(b.grams, "g")} de « ${b.title} » du congélateur ce soir (base pour demain)`);
  }

  const late = input.plan.lateDinner && !input.plan.isTravelDay ? input.plan.lateDinner : null;
  const cookMin = Math.max(input.dinner ? eveningWorkMin(input.dinner) : 0, starchFrom === "a_cuire" ? STARCH_INFO[starch ?? "riz_basmati"].cookMin : 0);
  const athleteAway = input.dinnerOut === "seule" ? "resto" : input.plan.isTravelDay ? "deplacement" : null;
  // Une seule personne : le conjoint les soirs de Bureau (s'il est là) et de déplacement, sinon l'Athlète.
  const partnerCooks = athleteAway !== null || (input.plan.isOfficeDay && input.partnerAtDinner !== false);
  const aside = input.serving?.aside ?? null;
  return {
    familyBase: {
      dish: input.dinner?.title ?? null,
      reheat: fresh || !input.dinner ? null : reheatText(input.dinner, input.serving ? input.serving.mine !== null : true),
      cook: fresh
        ? {
            by: partnerCooks ? "conjoint" : "athlete",
            at: fromMinutes(Math.floor((toMinutes(late?.planned ?? d?.time ?? "19:30") - cookMin) / 5) * 5),
            min: cookMin,
            steps: withNeeds(input.dinner!, stepsNow(input.dinner!), input.serving),
            // Plat d'assemblage : à finir ce soir avec les bases préparées au batch.
            fromBatch: input.dinner!.kind !== "base" && (input.dinner!.ingredients ?? []).some((i) => !!i.base),
          }
        : null,
    },
    lateReturn: late ? { dinnerTime: late.time, plannedTime: late.planned, session: late.session, sessionEnd: late.sessionEnd } : null,
    athletePlate: {
      share: shareText(input.serving),
      proteinG: d?.protein.value ?? 0,
      starchG: complete || !d?.starch ? null : starchPortionG(d.starch.value, starch),
      starchLabel: !complete && starch ? STARCH_INFO[starch].cooked : null,
      starchFrom: starchFrom ? starchSourceText(starchFrom, plate!.starchG, starch) : null,
      vegetables,
      lowFat: d?.lowFat ?? false,
      completeDish: complete ? COMPLETE_DISH : null,
      sides: plate ? [plate.starter, plate.dessert].filter((x): x is string => x !== null) : [],
    },
    tomorrowMorning,
    thisMorning: input.dinner && needsThaw(input.dinner, input.plan.date) ? [`Ce matin : sortir « ${input.dinner.title} » du congélateur`] : [],
    partnerAtDinner: input.partnerAtDinner ?? true,
    athleteAway,
    keepBox: aside !== null && partnerCooks ? asideText(aside, input.tomorrowOffice ? "sa boîte" : "le déjeuner") : null,
    familyOut: input.dinnerOut === "famille",
    dinnerHasEggs: input.dinner?.egg_status === "athlete_seule",
    allergyAlerts: (input.allergy ?? []).map(
      (a) => `⚠️ ALLERGIE ŒUFS : « ${a.title} » (contient des œufs) prévu au ${a.slot === "diner" ? "dîner" : "déjeuner"} partagé — changer le plat`,
    ),
  };
}

/** Consigne de cuisine du dîner, pour le conjoint : à lui, avec l'heure, ou rien à faire. */
export function cookLine(cook: NonNullable<ConjointCard["familyBase"]["cook"]>): string {
  if (cook.by === "athlete") return `🍳 L'Athlète s'occupe du dîner (${cook.min} min) : rien à faire.`;
  return `🍳 À ${clock(cook.at)}, ${cook.fromBatch ? "finis" : "cuisine"} le dîner : ${cook.min} min${cook.fromBatch ? ", avec les boîtes du batch" : ""}.`;
}
