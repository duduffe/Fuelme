import { describe, expect, it } from "vitest";
import { buildConjointCard } from "./conjoint";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";

const dinner = {
  title: "Filet mignon basse température", reheat_steps: "2 min au micro-ondes", crudites: true,
  cooked_veg_swap: "Haricots verts vapeur", lego: { starch_options: ["patate_douce" as const], instructions: "" },
  storage: { mode: "sous_vide" as const, keeps_days: 5, thaw_lead_h: 0 },
};

describe("carte Conjoint (3 blocs)", () => {
  it("jour normal : plat, réchauffage, assiette Lego avec crudités", () => {
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner, tomorrow: {} });
    expect(card).toEqual({
      familyBase: { dish: "Filet mignon basse température", reheat: "2 min au micro-ondes" },
      athletePlate: {
        proteinG: 40, starchG: 90, starchLabel: "Patate douce (rôtie)", vegetables: "Crudités comme prévu", lowFat: false,
        completeDish: null, bread: "ou 50 g féculents + 25 g pain (ou 50 g pain seul)",
      },
      tomorrowMorning: [],
      oil: null,
      partnerAtDinner: true,
      athleteAway: false,
      allergyAlerts: [],
      dinnerHasEggs: false,
    });
  });

  it("veille de grosse séance : grammage J-1 et légumes cuits de la recette", () => {
    const vo2 = wo({ date: "2026-12-02", discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 70, title: "VO2" });
    const card = buildConjointCard({ plan: computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [vo2] } })), dinner, tomorrow: {} });
    expect(card.athletePlate).toMatchObject({ starchG: 160, vegetables: "Légumes cuits à la place des crudités : Haricots verts vapeur" });
  });

  it("demain matin : ce qu'il faut sortir du congélateur", () => {
    const frozen = { ...dinner, title: "Bœuf Doufeu", storage: { mode: "congelateur" as const, keeps_days: 60, thaw_lead_h: 12 } };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: null, tomorrow: { dejeuner: frozen, diner: dinner } });
    expect(card.tomorrowMorning).toEqual(["Sortir « Bœuf Doufeu » du congélateur ce soir (déjeuner)"]);
    expect(card.familyBase.dish).toBeNull();
  });

  it("consigne huile et alerte allergie", () => {
    const card = buildConjointCard({
      plan: computeDayPlan(planInput()), dinner, tomorrow: {}, oil: { text: "Marge bons lipides : +20 g → ajouter ~2 c. à s." },
      allergy: [{ slot: "diner", title: "Omelette" }],
    });
    expect(card.oil).toContain("~2 c. à s.");
    expect(card.allergyAlerts).toEqual(["⚠️ ALLERGIE ŒUFS : « Omelette » (contient des œufs) prévu au dîner partagé — changer le plat"]);
  });
});

describe("plat complet hors-Lego sur la carte Conjoint", () => {
  it("pas de pesée de féculents ni d'équivalence pain : « Plat complet (féculent inclus) » + consigne", () => {
    const pizza = { ...dinner, title: "Pizza familiale au Skyr", starch_included: true, lego: { starch_options: [], instructions: "2 parts + salade" } };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: pizza, tomorrow: {} });
    expect(card.athletePlate).toMatchObject({ starchG: null, starchLabel: null, bread: null, completeDish: "Plat complet (féculent inclus) — 2 parts + salade" });
  });
});
