import { breadLine, completeDishLine } from "./bread";
import { STARCH_INFO } from "./constants";
import type { DayPlan } from "./dayPlan";
import type { Recipe } from "./recipe.schema";
import type { MealSlot } from "./types";

type R = Pick<Recipe, "title" | "reheat_steps" | "lego" | "cooked_veg_swap" | "crudites" | "storage"> & {
  egg_status?: Recipe["egg_status"];
  starch_included?: boolean;
};

/** Carte Conjoint (17h30) en 3 blocs fixes — affichée sur le tableau de bord et envoyée par Telegram. */
export interface ConjointCard {
  familyBase: { dish: string | null; reheat: string | null };
  athletePlate: {
    proteinG: number;
    starchG: number | null;
    starchLabel: string | null;
    vegetables: string | null;
    lowFat: boolean;
    /** Plat complet hors-Lego : « Plat complet (féculent inclus) — consigne » (pas de pesée). */
    completeDish: string | null;
    /** Équivalence pain pour saucer (plat avec féculents Lego). */
    bread: string | null;
  };
  tomorrowMorning: string[];
  /** Consigne « Marge Huile Crue » du jour. */
  oil: string | null;
  /** Le conjoint partage-t-il le dîner ce soir ? */
  partnerAtDinner: boolean;
  /** Athlète en déplacement ce soir : pas d'assiette Athlète à préparer. */
  athleteAway: boolean;
  /** Alertes allergie (plat « contient des œufs » prévu sur un repas partagé). */
  allergyAlerts: string[];
  /** Plat du dîner « contient des œufs » (prévu parce qu'il est noté absent) : à ne pas manger. */
  dinnerHasEggs: boolean;
}

export function buildConjointCard(input: {
  plan: DayPlan;
  dinner: R | null;
  tomorrow: Partial<Record<MealSlot, R>>;
  oil?: { text: string } | null;
  partnerAtDinner?: boolean;
  allergy?: readonly { slot: MealSlot; title: string }[];
}): ConjointCard {
  const d = input.plan.intakes.find((i) => i.kind === "diner");
  const starch = input.dinner?.lego.starch_options[0];
  const complete = input.dinner?.starch_included ?? false;
  const vegetables = d?.cookedVegInsteadOfRaw
    ? `Légumes cuits à la place des crudités${input.dinner?.cooked_veg_swap ? ` : ${input.dinner.cooked_veg_swap}` : ""}`
    : input.dinner?.crudites
      ? "Crudités comme prévu"
      : null;

  const tomorrowMorning: string[] = [];
  for (const [slot, r] of Object.entries(input.tomorrow) as [MealSlot, R][]) {
    if (r.storage?.mode === "congelateur" || (r.storage?.thaw_lead_h ?? 0) > 0)
      tomorrowMorning.push(`Sortir « ${r.title} » du congélateur ce soir (${{ petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation", diner: "dîner" }[slot]})`);
  }

  return {
    familyBase: { dish: input.dinner?.title ?? null, reheat: input.dinner?.reheat_steps ?? null },
    athletePlate: {
      proteinG: d?.protein.value ?? 0,
      starchG: complete ? null : (d?.starch?.value ?? null),
      starchLabel: !complete && starch ? STARCH_INFO[starch].label : null,
      vegetables,
      lowFat: d?.lowFat ?? false,
      completeDish: complete ? completeDishLine(input.dinner?.lego.instructions) : null,
      bread: !complete && d?.starch ? breadLine(d.starch.value) : null,
    },
    tomorrowMorning,
    oil: input.oil?.text ?? null,
    partnerAtDinner: input.partnerAtDinner ?? true,
    athleteAway: input.plan.isTravelDay ?? false,
    dinnerHasEggs: input.dinner?.egg_status === "athlete_seule",
    allergyAlerts: (input.allergy ?? []).map(
      (a) => `⚠️ ALLERGIE ŒUFS : « ${a.title} » (contient des œufs) prévu au ${a.slot === "diner" ? "dîner" : "déjeuner"} partagé — changer le plat`,
    ),
  };
}
