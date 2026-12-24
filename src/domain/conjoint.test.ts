import { describe, expect, it } from "vitest";
import { buildConjointCard, cookLine } from "./conjoint";
import { computeDayPlan, conjointSignature, dinnerSignature } from "./dayPlan";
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
      familyBase: { dish: "Filet mignon basse température", reheat: "2 min au micro-ondes", cook: null },
      lateReturn: null,
      athletePlate: {
        proteinG: 40, starchG: 150, starchLabel: "patate douce rôtie", vegetables: "Crudités comme prévu", lowFat: false,
        completeDish: null, bread: "ou 100 g féculents + 20 g pain (ou 60 g pain seul)",
        sides: ["50 g de mâche avec 1 c. à soupe d'huile de colza"],
      },
      tomorrowMorning: [],
      thisMorning: [],
      partnerAtDinner: true,
      athleteAway: null,
      familyOut: false,
      allergyAlerts: [],
      dinnerHasEggs: false,
    });
  });
  it("resto sans la famille : le conjoint s'occupe du dîner, pas d'assiette de l'Athlète ; en famille, rien du tout", () => {
    const fresh = { ...dinner, batch_cooking: false, prep_active_min: 10, temps_cuisson_autonome_min: 5 };
    const card = (dinnerOut: "famille" | "seule") => buildConjointCard({ plan: computeDayPlan(planInput()), dinner: fresh, tomorrow: {}, dinnerOut });
    expect(card("seule")).toMatchObject({ athleteAway: "resto", familyOut: false, familyBase: { cook: { by: "conjoint", min: 15 } } });
    expect(card("famille")).toMatchObject({ athleteAway: null, familyOut: true });
  });

  it("veille de grosse séance : grammage J-1 et légumes cuits de la recette", () => {
    const vo2 = wo({ date: "2026-12-02", discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 70, title: "VO2" });
    const card = buildConjointCard({ plan: computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [vo2] } })), dinner, tomorrow: {} });
    expect(card.athletePlate).toMatchObject({ starchG: 390, vegetables: "Légumes cuits à la place des crudités : Haricots verts vapeur" });
  });

  it("demain matin : ce qu'il faut sortir du congélateur", () => {
    const frozen = { ...dinner, title: "Bœuf Doufeu", storage: { mode: "congelateur" as const, keeps_days: 60, thaw_lead_h: 12 } };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: null, tomorrow: { dejeuner: frozen, diner: dinner } });
    expect(card.tomorrowMorning).toEqual(["Sortir « Bœuf Doufeu » du congélateur ce soir (déjeuner)"]);
    expect(card.familyBase.dish).toBeNull();
  });

  it("l'huile et le dessert de l'assiette Athlète sont écrits à la quantité près", () => {
    const base = computeDayPlan(planInput());
    const withFat = (fat: { oilTbsp: number; nutsG: number }) => ({
      ...base, intakes: base.intakes.map((i) => (i.kind === "diner" ? { ...i, fat: { slot: "diner" as const, fatG: 0, ...fat } } : i)),
    });
    const sides = (oilTbsp: number, nutsG: number) => buildConjointCard({ plan: withFat({ oilTbsp, nutsG }), dinner, tomorrow: {} }).athletePlate.sides;
    expect(sides(1, 0)).toEqual(["50 g de mâche avec 1 c. à soupe d'huile de colza"]);
    expect(sides(0, 0)).toEqual(["50 g de mâche"]);
    const skyr = { ...dinner, ingredients: [{ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 50 }], yield_athlete_meals: 1 };
    expect(buildConjointCard({ plan: withFat({ oilTbsp: 1, nutsG: 0 }), dinner: skyr, tomorrow: {} }).athletePlate.sides).toEqual(["50 g de mâche avec 1 c. à soupe d'huile de colza", "50 g de skyr"]);
  });

  it("alerte allergie", () => {
    const card = buildConjointCard({
      plan: computeDayPlan(planInput()), dinner, tomorrow: {},
      allergy: [{ slot: "diner", title: "Omelette" }],
    });
    expect(card.allergyAlerts).toEqual(["⚠️ ALLERGIE ŒUFS : « Omelette » (contient des œufs) prévu au dîner partagé — changer le plat"]);
  });
});

describe("plat complet hors-Lego sur la carte Conjoint", () => {
  it("pas de pesée de féculents ni d'équivalence pain : « Plat complet (féculent inclus) » + consigne", () => {
    const pizza = { ...dinner, title: "Pizza familiale au Skyr", starch_included: true, lego: { starch_options: [], instructions: "2 parts + salade" } };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: pizza, tomorrow: {} });
    expect(card.athletePlate).toMatchObject({ starchG: null, starchLabel: null, bread: null, completeDish: "Plat complet (féculent inclus) — 2 parts + salade" });
  });

  it("séance du soir qui repousse le dîner : le Conjoint voit le retour tardif et l'heure du dîner de l'Athlète", () => {
    const swim = wo({ discipline: "swim", durationMin: 75, startTime: "18:45", title: "Natation seuils", tssPlanned: 60 });
    const plan = computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim], tomorrow: [] } }));
    expect(plan.lateDinner).toEqual({ time: "20:00", planned: "19:30", session: "Natation seuils", sessionEnd: "20:00" });
    expect(buildConjointCard({ plan, dinner, tomorrow: {} }).lateReturn).toEqual({ dinnerTime: "20:00", plannedTime: "19:30", session: "Natation seuils", sessionEnd: "20:00" });
    // L'empreinte de la carte change : un retard apparu (ou annulé par un zap) après 17h30 prévient le Conjoint.
    expect(conjointSignature(plan)).toBe(`${dinnerSignature(plan)}|retard:20:00`);
    expect(conjointSignature(computeDayPlan(planInput()))).toBe(dinnerSignature(computeDayPlan(planInput())));
    // Séance terminée avant le dîner : pas de retard.
    const early = wo({ discipline: "swim", durationMin: 60, startTime: "17:00", title: "Natation", tssPlanned: 40 });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [early], tomorrow: [] } })).lateDinner).toBeNull();
  });

  it("cuisson du jour : « à cuisiner ce soir » avec la durée et les étapes, pas de réchauffage", () => {
    const fresh = { ...dinner, title: "Bœuf sauté au wok", batch_cooking: false, prep_active_min: 20, temps_cuisson_autonome_min: 0, steps_md: "1. Émincer.\n2. Saisir 2 min.\n\n3. Servir." };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: fresh, tomorrow: {} });
    expect(card.familyBase).toEqual({ dish: "Bœuf sauté au wok", reheat: null, cook: { by: "athlete", at: "19:10", min: 20, steps: ["1. Émincer.", "2. Saisir 2 min.", "3. Servir."] } });
    expect(cookLine(card.familyBase.cook!)).toBe("🍳 L'Athlète s'occupe du dîner (20 min) : rien à faire.");
    // Plat du batch : rien à cuisiner, seulement le réchauffage.
    expect(buildConjointCard({ plan: computeDayPlan(planInput()), dinner: { ...dinner, batch_cooking: true }, tomorrow: {} }).familyBase.cook).toBeNull();
  });

  it("plat d'assemblage : « à finir ce soir » avec ses bases ; bases congelées à sortir pour demain", () => {
    const plat = {
      ...dinner, title: "Poulet sauce tomate", batch_cooking: false, prep_active_min: 10, temps_cuisson_autonome_min: 0, steps_md: "Réchauffer la sauce.",
      ingredients: [{ base: "base-poulet" }, { base: null }, { base: "base-poulet" }],
    };
    const office = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: false } }));
    const card = buildConjointCard({
      plan: office, dinner: plat, tomorrow: {},
      baseTitles: new Map([["base-poulet", "Poulet rôti nature"]]),
      frozenBases: [{ title: "Bœuf mijoté nature", grams: 450 }, { title: "Rien", grams: 0 }],
    });
    expect(card.familyBase.cook).toEqual({ by: "conjoint", at: "19:20", min: 10, steps: ["Réchauffer la sauce."], bases: ["Poulet rôti nature"] });
    expect(cookLine(card.familyBase.cook!)).toBe("🍳 À 19 h 20, finis le dîner : 10 min, avec « Poulet rôti nature » préparé au batch.");
    // Le conjoint n'est pas là : c'est l'Athlète, en rentrant.
    expect(buildConjointCard({ plan: office, dinner: plat, tomorrow: {}, partnerAtDinner: false }).familyBase.cook?.by).toBe("athlete");
    expect(card.tomorrowMorning).toEqual(["Sortir 450 g de « Bœuf mijoté nature » du congélateur ce soir (base pour demain)"]);
  });
  it("plat congelé au dîner : à sortir le matin même, pas la veille au soir ; le déjeuner reste la veille", () => {
    const frozenDinner = { ...dinner, title: "Chili congelé", storage: { mode: "congelateur" as const, keeps_days: 90, thaw_lead_h: 12 } };
    const today = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: frozenDinner, tomorrow: {} });
    expect(today.thisMorning).toEqual(["Ce matin : sortir « Chili congelé » du congélateur"]);
    const eve = buildConjointCard({ plan: computeDayPlan(planInput()), dinner, tomorrow: { diner: frozenDinner, dejeuner: frozenDinner } });
    expect(eve.thisMorning).toEqual([]);
    expect(eve.tomorrowMorning).toEqual(["Sortir « Chili congelé » du congélateur ce soir (déjeuner)"]);
  });
});
