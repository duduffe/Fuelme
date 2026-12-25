import { describe, expect, it } from "vitest";
import { buildConjointCard, cookLine } from "./conjoint";
import { computeDayPlan, conjointSignature, dinnerSignature } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";

const dinner = {
  title: "Filet mignon basse température", reheat_steps: "2 min au micro-ondes", crudites: true,
  cooked_veg_swap: "Haricots verts vapeur", lego: { starch_options: ["patate_douce" as const], instructions: "" },
  storage: { mode: "sous_vide" as const, keeps_days: 5, thaw_lead_h: 0 },
};

const line = (i: { name: string; quantity: number; base?: string; scope?: "athlete" }) => ({ unit: "g" as const, store: "gms" as const, scope: "famille" as const, pantry: false, base: null, ...i });

describe("carte Conjoint (3 blocs)", () => {
  it("jour normal : plat, réchauffage, assiette Lego avec crudités", () => {
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner, tomorrow: {} });
    expect(card).toEqual({
      familyBase: { dish: "Filet mignon basse température", reheat: "Pour réchauffer chaque assiette : 2 min au micro-ondes.", cook: null },
      lateReturn: null,
      athletePlate: {
        share: null, proteinG: 40, starchG: 150, starchLabel: "patate douce rôtie", starchFrom: null, vegetables: "Crudités comme prévu", lowFat: false,
        completeDish: null,
        sides: ["50 g de mâche avec 1 c. à soupe d'huile de colza"],
      },
      tomorrowMorning: [],
      thisMorning: [],
      partnerAtDinner: true,
      athleteAway: null,
      keepBox: null,
      familyOut: false,
      allergyAlerts: [],
      dinnerHasEggs: false,
    });
  });
  it("chaud ou froid : un seul ordre, écrit même quand la fiche n'en dit rien", () => {
    const reheat = (over: object, serving?: Parameters<typeof buildConjointCard>[0]["serving"]) =>
      buildConjointCard({ plan: computeDayPlan(planInput()), dinner: { ...dinner, ...over }, tomorrow: {}, serving }).familyBase.reheat;
    expect(reheat({ reheat_steps: null })).toBe("Pour réchauffer chaque assiette : 2 min 30 au micro-ondes, couvert.");
    expect(reheat({ reheat_steps: null, eaten_cold: true })).toBe("Ça se mange froid.");
    expect(reheat({ reheat_steps: "3 min à l'Air Fry à 180 °C" })).toBe("Pour réchauffer : 3 min à l'Air Fry à 180 °C.");
    // Un plat pour elle seule : il n'y a qu'une assiette.
    expect(reheat({}, { ingredients: [], aside: null, mine: null, count: null })).toBe("Pour réchauffer : 2 min au micro-ondes.");
    expect(reheat({ batch_cooking: false })).toBeNull();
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

  it("à sortir ce soir pour demain : seulement quand l'Athlète est en déplacement, jamais un plat resté au frigo ni le plat de ce soir", () => {
    const frozen = { ...dinner, id: 1, title: "Bœuf Doufeu", storage: { mode: "congelateur" as const, keeps_days: 60, thaw_lead_h: 12 } };
    const morning = (over: Parameters<typeof planInput>[0], tonight: typeof frozen | null = null) =>
      buildConjointCard({ plan: computeDayPlan(planInput(over)), dinner: tonight, tomorrow: { dejeuner: frozen, diner: frozen } }).tomorrowMorning;
    const away = { travel: { today: true, tomorrow: false } };
    expect(morning({ date: "2026-12-02", ...away })).toEqual(["Sortir « Bœuf Doufeu » du congélateur ce soir (déjeuner)"]);
    // Elle est là : c'est sur sa journée à elle, pas à faire deux fois.
    expect(morning({ date: "2026-12-02" })).toEqual([]);
    // Demain est un lundi : le plat du batch est au frigo.
    expect(morning({ date: "2026-12-06", ...away })).toEqual([]);
    // Le déjeuner de demain est le reste de ce soir.
    expect(morning({ date: "2026-12-02", ...away }, frozen)).toEqual([]);
  });

  it("ce plat est aussi le déjeuner de demain : une part à garder, dite à celui qui cuisine", () => {
    const serving = { ingredients: [], aside: 0.24, mine: 0.35, count: null };
    const office = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: true } }));
    const card = (over: Partial<Parameters<typeof buildConjointCard>[0]>) => buildConjointCard({ plan: computeDayPlan(planInput()), dinner, tomorrow: {}, serving, tomorrowOffice: true, ...over });
    expect(card({ dinnerOut: "seule" }).keepBox).toBe("Avant de servir, mets un quart du plat de côté : c'est sa boîte de demain.");
    expect(card({ dinnerOut: "seule", tomorrowOffice: false }).keepBox).toBe("Avant de servir, mets un quart du plat de côté : c'est le déjeuner de demain.");
    // Il cuisine les soirs de Bureau ; à la maison, c'est dans ses consignes à elle.
    expect(card({ plan: office }).keepBox).not.toBeNull();
    expect(card({}).keepBox).toBeNull();
    expect(card({ dinnerOut: "seule", serving: { ...serving, aside: null } }).keepBox).toBeNull();
    expect([card({}).athletePlate.share, card({ serving: { ...serving, aside: null } }).athletePlate.share]).toEqual(["un tiers du reste", "un tiers du plat"]);
  });

  it("sachet de féculent congelé de ce soir : où il est et ses minutes ; ni pour un plat complet, ni pour un plat de placard", () => {
    const from = (d: typeof dinner & { starch_included?: boolean; sos_kind?: "placard_5min" }, frozen = "2026-12-01:diner") =>
      buildConjointCard({ plan: computeDayPlan(planInput()), dinner: d, tomorrow: {}, starchFrom: new Map([[frozen, "congelateur"]]) }).athletePlate.starchFrom;
    expect(from(dinner)).toBe("au congélateur : 3 min au micro-ondes");
    expect(from(dinner, "2026-12-01:dejeuner")).toBeNull();
    expect(from({ ...dinner, starch_included: true })).toBeNull();
    expect(from({ ...dinner, sos_kind: "placard_5min" })).toBeNull();
    // Au frigo : à réchauffer à part seulement si le plat, lui, sort de la poêle.
    const fridge = (over: object) => buildConjointCard({ plan: computeDayPlan(planInput()), dinner: { ...dinner, ...over }, tomorrow: {}, starchFrom: new Map([["2026-12-01:diner", "frigo"]]) }).athletePlate.starchFrom;
    expect([fridge({}), fridge({ batch_cooking: false }), fridge({ batch_cooking: false, eaten_cold: true })]).toEqual([null, "au frigo : 1 min 30 au micro-ondes", null]);
  });

  it("l'huile et le dessert de l'assiette Athlète sont écrits à la quantité près", () => {
    const base = computeDayPlan(planInput());
    const withFat = (fat: { oilTbsp: number; nutsG: number }) => ({
      ...base, intakes: base.intakes.map((i) => (i.kind === "diner" ? { ...i, fat: { slot: "diner" as const, fatG: 0, ...fat } } : i)),
    });
    const sides = (oilTbsp: number, nutsG: number) => buildConjointCard({ plan: withFat({ oilTbsp, nutsG }), dinner, tomorrow: {} }).athletePlate.sides;
    expect(sides(1, 0)).toEqual(["50 g de mâche avec 1 c. à soupe d'huile de colza"]);
    expect(sides(0, 0)).toEqual(["50 g de mâche"]);
    const skyr = { ...dinner, ingredients: [line({ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 50, scope: "athlete" })], yield_athlete_meals: 1 };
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
  it("pas de pesée de féculents ni d'équivalence pain : « Plat complet (féculent inclus) »", () => {
    const pizza = { ...dinner, title: "Pizza familiale au Skyr", starch_included: true, lego: { starch_options: [], instructions: "2 parts + salade" } };
    const card = buildConjointCard({ plan: computeDayPlan(planInput()), dinner: pizza, tomorrow: {} });
    expect(card.athletePlate).toMatchObject({ starchG: null, starchLabel: null, completeDish: "Plat complet (féculent inclus)" });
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
    expect(card.familyBase).toEqual({ dish: "Bœuf sauté au wok", reheat: null, cook: { by: "athlete", at: "19:10", min: 20, steps: ["Émincer.", "Saisir 2 min.", "Servir."], fromBatch: false } });
    expect(cookLine(card.familyBase.cook!)).toBe("🍳 L'Athlète s'occupe du dîner (20 min) : rien à faire.");
    // Un féculent encore à cuire (batch pas fait) prend plus longtemps que le plat : c'est lui qui donne l'heure de départ.
    expect(buildConjointCard({ plan: computeDayPlan(planInput()), dinner: fresh, tomorrow: {}, starchFrom: new Map([["2026-12-01:diner", "a_cuire"]]) }).familyBase.cook).toMatchObject({ at: "19:05", min: 25 });
    // Plat du batch : rien à cuisiner, seulement le réchauffage.
    expect(buildConjointCard({ plan: computeDayPlan(planInput()), dinner: { ...dinner, batch_cooking: true }, tomorrow: {} }).familyBase.cook).toBeNull();
  });

  it("sa recette : les quantités de ce soir, puis les étapes, sans le dessert ni la boîte du bureau", () => {
    const plat = {
      ...dinner, title: "Bœuf sauté", batch_cooking: false, ingredients: [line({ name: "rumsteck", quantity: 600 })],
      steps_md: "1. Émincer.\n2. Saisir 2 min.\n3. Boîte bureau : assembler la veille au soir.\n4. Part Athlète : 1/5 du plat.\nDessert de l'Athlète, pour la leucine : 50 g de skyr (ou 1 yaourt nature).",
    };
    const serving = { ingredients: [{ name: "rumsteck", quantity: 410, unit: "g" as const }], aside: null, mine: 0.35, count: null };
    expect(buildConjointCard({ plan: computeDayPlan(planInput()), dinner: plat, tomorrow: {}, serving }).familyBase.cook!.steps).toEqual(["Il te faut : 410 g de rumsteck.", "Émincer.", "Saisir 2 min."]);
  });

  it("plat d'assemblage : « à finir ce soir » avec ses bases ; bases congelées à sortir pour demain", () => {
    const plat = {
      ...dinner, title: "Poulet sauce tomate", batch_cooking: false, prep_active_min: 10, temps_cuisson_autonome_min: 0, steps_md: "Réchauffer la sauce.",
      ingredients: [line({ name: "poulet rôti", quantity: 500, base: "base-poulet" }), line({ name: "riz", quantity: 80 }), line({ name: "poulet rôti", quantity: 75, base: "base-poulet", scope: "athlete" })],
    };
    const office = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: false } }));
    const card = buildConjointCard({ plan: office, dinner: plat, tomorrow: {} });
    expect(card.familyBase.cook).toEqual({ by: "conjoint", at: "19:20", min: 10, steps: ["Il te faut : 575 g de poulet rôti, 80 g de riz.", "Réchauffer la sauce."], fromBatch: true });
    expect(cookLine(card.familyBase.cook!)).toBe("🍳 À 19 h 20, finis le dîner : 10 min, avec les boîtes du batch.");
    // Le conjoint n'est pas là : c'est l'Athlète, en rentrant.
    expect(buildConjointCard({ plan: office, dinner: plat, tomorrow: {}, partnerAtDinner: false }).familyBase.cook?.by).toBe("athlete");
    // Les bases de demain ne le regardent que si l'Athlète n'est pas là.
    const frozenBases = [{ title: "Bœuf mijoté nature", grams: 450 }, { title: "Rien", grams: 0 }];
    const travel = computeDayPlan(planInput({ travel: { today: true, tomorrow: false } }));
    expect(buildConjointCard({ plan: office, dinner: plat, tomorrow: {}, frozenBases }).tomorrowMorning).toEqual([]);
    expect(buildConjointCard({ plan: travel, dinner: plat, tomorrow: {}, frozenBases }).tomorrowMorning).toEqual(["Sortir 450 g de « Bœuf mijoté nature » du congélateur ce soir (base pour demain)"]);
  });
  it("plat congelé au dîner : à sortir le matin même ; le lundi et le mardi, le plat du batch est encore au frigo", () => {
    const frozenDinner = { ...dinner, title: "Chili congelé", storage: { mode: "congelateur" as const, keeps_days: 90, thaw_lead_h: 12 } };
    const morning = (date: string) => buildConjointCard({ plan: computeDayPlan(planInput({ date })), dinner: frozenDinner, tomorrow: {} }).thisMorning;
    expect(morning("2026-12-02")).toEqual(["Ce matin : sortir « Chili congelé » du congélateur"]);
    expect(morning("2026-12-01")).toEqual([]);
  });
});
