import { completeDishLine } from "./bread";
import { plateOf } from "./plate";
import { starchPortionG } from "./starchPortion";
import { STARCH_INFO } from "./constants";
import { formatQuantity } from "./shopping";
import { mealKey, needsThaw, ownStarch, starchSourceText, type StarchSources } from "./storage";
import type { DayPlan } from "./dayPlan";
import type { Recipe } from "./recipe.schema";
import { addDays, clock, fromMinutes, toMinutes, type HHMM } from "./time";
import type { MealSlot } from "./types";

type R = { id?: number } & Pick<Recipe, "title" | "reheat_steps" | "lego" | "cooked_veg_swap" | "crudites" | "storage"> & {
  egg_status?: Recipe["egg_status"];
  starch_included?: boolean;
} & Partial<Pick<Recipe, "sos_kind" | "batch_cooking" | "prep_active_min" | "temps_cuisson_autonome_min" | "steps_md" | "kind">> & {
  ingredients?: readonly { base?: string | null; name?: string; quantity?: number }[];
  yield_athlete_meals?: number;
};

/** Carte Conjoint (17h30) en 3 blocs fixes — affichée sur le tableau de bord et envoyée par Telegram. */
export interface ConjointCard {
  familyBase: {
    dish: string | null;
    reheat: string | null;
    /** Cuisson du jour (plat hors batch) : qui s'en occupe, à quelle heure, durée et étapes. `null` : plat du batch à réchauffer. */
    cook?: { by: "conjoint" | "athlete"; at: HHMM; min: number; steps: string[]; bases?: string[] } | null;
  };
  /** L'Athlète rentre tard à cause d'une séance : heure de son dîner, séance en cause. */
  lateReturn?: { dinnerTime: string; plannedTime: string; session: string; sessionEnd: string } | null;
  athletePlate: {
    proteinG: number;
    starchG: number | null;
    starchLabel: string | null;
    /** Le féculent est dans le sachet congelé de ce soir : « au congélateur : 3 min au micro-ondes ». */
    starchFrom: string | null;
    vegetables: string | null;
    lowFat: boolean;
    /** Plat complet hors-Lego : « Plat complet (féculent inclus) — consigne » (pas de pesée). */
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
  /** Athlète absent ce soir, et le plat du dîner est sa boîte de demain : une portion à garder. */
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
  /** Plat de la boîte bureau de demain. */
  tomorrowBox?: number | null;
  allergy?: readonly { slot: MealSlot; title: string }[];
  /** Portions de bases servies demain depuis le congélateur (plan de batch de la semaine). */
  frozenBases?: readonly { title: string; grams: number }[];
  /** Titres des bases par slug (plat d'assemblage : « à finir avec … »). */
  baseTitles?: ReadonlyMap<string, string>;
  /** Repas (`mealKey`) dont le féculent n'attend pas au frigo. */
  starchFrom?: StarchSources;
}): ConjointCard {
  const d = input.plan.intakes.find((i) => i.kind === "diner");
  const starch = input.dinner?.lego.starch_options[0];
  const complete = input.dinner?.starch_included ?? false;
  const named = input.dinner?.ingredients?.flatMap(({ name, quantity }) => (name !== undefined && quantity !== undefined ? [{ name, quantity }] : []));
  const plate = d && input.dinner ? plateOf(d, { ...input.dinner, ingredients: named }) : null;
  const starchFrom = plate?.starch && !ownStarch(input.dinner!) ? input.starchFrom?.get(mealKey(input.plan.date, "diner")) : undefined;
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

  // Cuisson du jour : le plat n'est pas dans les boîtes du batch, il est à cuisiner ce soir.
  // Plat d'assemblage : à finir ce soir avec les bases préparées au batch.
  const fresh = input.dinner?.batch_cooking === false;
  const bases = [...new Set((input.dinner?.ingredients ?? []).map((i) => i.base).filter((b): b is string => !!b))].map(
    (b) => input.baseTitles?.get(b) ?? b,
  );
  const late = input.plan.lateDinner && !input.plan.isTravelDay ? input.plan.lateDinner : null;
  const cookMin = (input.dinner?.prep_active_min ?? 0) + (input.dinner?.temps_cuisson_autonome_min ?? 0);
  const athleteAway = input.dinnerOut === "seule" ? "resto" : input.plan.isTravelDay ? "deplacement" : null;
  return {
    familyBase: {
      dish: input.dinner?.title ?? null,
      reheat: fresh ? null : (input.dinner?.reheat_steps ?? null),
      cook: fresh
        ? {
            // Une seule personne : le conjoint les soirs de Bureau (s'il est là) et de déplacement, sinon l'Athlète.
            by: input.plan.isTravelDay || input.dinnerOut === "seule" || (input.plan.isOfficeDay && input.partnerAtDinner !== false) ? "conjoint" : "athlete",
            at: fromMinutes(Math.floor((toMinutes(late?.planned ?? d?.time ?? "19:30") - cookMin) / 5) * 5),
            min: cookMin,
            steps: (input.dinner?.steps_md ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6),
            ...(bases.length && input.dinner?.kind !== "base" ? { bases } : {}),
          }
        : null,
    },
    lateReturn: late ? { dinnerTime: late.time, plannedTime: late.planned, session: late.session, sessionEnd: late.sessionEnd } : null,
    athletePlate: {
      proteinG: d?.protein.value ?? 0,
      starchG: complete || !d?.starch ? null : starchPortionG(d.starch.value, starch),
      starchLabel: !complete && starch ? STARCH_INFO[starch].cooked : null,
      starchFrom: starchFrom ? starchSourceText(starchFrom, plate!.starchG, starch) : null,
      vegetables,
      lowFat: d?.lowFat ?? false,
      completeDish: complete ? completeDishLine(input.dinner?.lego.instructions) : null,
      sides: plate ? [plate.starter, plate.dessert].filter((x): x is string => x !== null) : [],
    },
    tomorrowMorning,
    thisMorning: input.dinner && needsThaw(input.dinner, input.plan.date) ? [`Ce matin : sortir « ${input.dinner.title} » du congélateur`] : [],
    partnerAtDinner: input.partnerAtDinner ?? true,
    athleteAway,
    keepBox: athleteAway && input.dinner && input.dinner.id === input.tomorrowBox ? "Avant de servir, mets une portion de côté : c'est sa boîte de demain." : null,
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
  const bases = cook.bases?.length ? `, avec ${cook.bases.map((b) => `« ${b} »`).join(", ")} préparé${cook.bases.length > 1 ? "s" : ""} au batch` : "";
  return `🍳 À ${clock(cook.at)}, ${bases ? "finis" : "cuisine"} le dîner : ${cook.min} min${bases}.`;
}
