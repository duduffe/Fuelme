import { describe, expect, it } from "vitest";
import { eveningHeadline, eveningTasks, hardBoiledEggs } from "./eveningTasks";

const titles = new Map([["base-poulet", "Poulet rôti nature"], ["base-legumes", "Légumes vapeur"]]);
const assembly = (id: number, title: string, min = 10) => ({
  id, title, batch_cooking: false, prep_active_min: min, temps_cuisson_autonome_min: 0, kind: "plat" as const,
  ingredients: [{ name: "poulet", base: "base-poulet" }, { name: "légumes", base: "base-legumes" }, { name: "sauce tomate", base: null }],
});
const batchDish = { id: 3, title: "Chili doux", batch_cooking: true, prep_active_min: 20, temps_cuisson_autonome_min: 120, kind: "plat" as const, ingredients: [] };
const fresh = { id: 4, title: "Sauté de porc", batch_cooking: false, prep_active_min: 25, temps_cuisson_autonome_min: 0, kind: "plat" as const, ingredients: [{ name: "porc", base: null }] };

describe("tâches du soir", () => {
  it("décongeler les bases de demain, finir le dîner d'assemblage, assembler la boîte du bureau", () => {
    const r = eveningTasks({
      dinner: assembly(1, "Poulet sauce tomate"), tomorrowLunch: assembly(2, "Bowl poulet-légumes", 5), tomorrowOffice: true,
      frozenBases: [{ title: "Poulet rôti nature", grams: 450 }], baseTitles: titles,
    });
    expect(r.tasks.map((t) => t.text)).toEqual([
      "Sortir 450 g de « Poulet rôti nature » du congélateur (pour demain)",
      "Dîner : finir « Poulet sauce tomate » avec « Poulet rôti nature », « Légumes vapeur » (≈ 10 min)",
      "Assembler la boîte de demain : « Bowl poulet-légumes » avec « Poulet rôti nature », « Légumes vapeur » (≈ 5 min)",
    ]);
    // L'ordre, tel qu'il est écrit dans les consignes de la journée : sans « si », sans « environ ».
    expect(r.tasks.map((t) => t.order)).toEqual([
      "Sors 450 g de « Poulet rôti nature » du congélateur et mets-les au frigo.", undefined,
      "Assemble ta boîte de demain : « Bowl poulet-légumes » avec « Poulet rôti nature », « Légumes vapeur », 5 min.",
    ]);
    expect(r.totalMin).toBe(15);
    // Dîner et boîte ouvrent la vue « Cuisiner » de leur recette.
    expect(r.tasks.map((t) => t.recipeId)).toEqual([undefined, 1, 2]);
  });

  it("plat du batch : réchauffer (0 min), sa boîte de demain est déjà faite ; cuisson du jour : durée, et une portion à garder", () => {
    expect(eveningTasks({ dinner: batchDish, tomorrowLunch: batchDish, tomorrowOffice: true, frozenBases: [], baseTitles: titles }).tasks).toEqual([
      { kind: "diner", text: "Dîner : réchauffer « Chili doux » (plat du batch)", short: "À réchauffer (plat du batch)", min: 0, recipeId: 3 },
    ]);
    expect(eveningTasks({ dinner: fresh, tomorrowLunch: fresh, tomorrowOffice: true, frozenBases: [], baseTitles: titles }).tasks[1]).toEqual(
      { kind: "boite", text: "Boîte de demain : mettre une portion de « Sauté de porc » de côté ce soir", min: 0 });
    expect(eveningTasks({ dinner: fresh, tomorrowLunch: null, tomorrowOffice: false, frozenBases: [], baseTitles: titles })).toEqual({
      tasks: [{ kind: "diner", text: "Dîner : cuisiner « Sauté de porc » (≈ 25 min)", short: "À cuisiner ce soir (≈ 25 min)", min: 25, recipeId: 4 }], totalMin: 25,
    });
  });

  it("mini-batch : cuisson des bases ce soir (minutes actives) ; la veille, viande crue au frigo", () => {
    const r = eveningTasks({
      dinner: batchDish, tomorrowLunch: null, tomorrowOffice: false, frozenBases: [], baseTitles: titles,
      midweekTonight: [{ title: "Poulet rôti nature", grams: 900, activeMin: 10, autonomousMin: 25 }, { title: "Légumes wok", grams: 600, activeMin: 15, autonomousMin: 0 }],
    });
    expect(r.tasks.filter((t) => t.kind === "minibatch")).toEqual([
      { kind: "minibatch", text: "Mini-batch : cuire 900 g de « Poulet rôti nature » pour jeudi → dimanche (≈ 10 min, puis 25 min de cuisson seule), puis peser et mettre sous vide", order: "« Poulet rôti nature » : 900 g, 10 min de travail puis 25 min de cuisson. Pèse, puis mets sous vide pour jeudi à dimanche.", min: 10 },
      { kind: "minibatch", text: "Mini-batch : cuire 600 g de « Légumes wok » pour jeudi → dimanche (≈ 15 min), puis peser et mettre sous vide", order: "« Légumes wok » : 600 g, 15 min de travail. Pèse, puis mets sous vide pour jeudi à dimanche.", min: 15 },
    ]);
    expect(r.totalMin).toBe(25);
    expect(eveningTasks({ dinner: null, tomorrowLunch: null, tomorrowOffice: false, frozenBases: [], baseTitles: titles, midweekTomorrowProteins: ["Poulet rôti nature"] }).tasks).toEqual([
      { kind: "minibatch", text: "Mini-batch demain (« Poulet rôti nature ») : viande crue au frigo ce soir (la sortir du congélateur si tu l'as congelée)", order: "Sors la viande de « Poulet rôti nature » du congélateur et mets-la au frigo.", min: 0 },
    ]);
  });

  it("demain hors bureau : pas de boîte à assembler ce soir", () => {
    expect(eveningTasks({ dinner: null, tomorrowLunch: assembly(2, "Bowl"), tomorrowOffice: false, frozenBases: [], baseTitles: titles }).tasks).toEqual([]);
  });
});

describe("carte « Ce soir » : temps prévu en titre, temps disponible en sous-titre", () => {
  it("plat d'assemblage un soir libre : 8 min en titre, pas les 60 min disponibles", () => {
    expect(eveningHeadline(8, 60, "cuisine")).toEqual({ title: "Ce soir en cuisine : 8 min", available: "Temps disponible : 60 min (cuisson du jour possible)" });
  });
  it("plat du batch à réchauffer : rien à cuisiner", () => {
    expect(eveningHeadline(0, 60, "cuisine").title).toBe("Ce soir : rien à cuisiner");
    expect(eveningHeadline(0, 15, "assemblage").available).toBe("Temps disponible : 15 min");
  });
});

describe("œufs durs à cuire la veille", () => {
  const snack = { title: "Œufs durs, dinde et galettes de riz", batch_cooking: false, ingredients: [{ name: "œufs", quantity: 2 }, { name: "dinde", quantity: 60 }] };
  const base = { dinner: null, tomorrowLunch: null, tomorrowOffice: true, frozenBases: [], baseTitles: new Map<string, string>() };
  it("collation aux œufs durs demain : tâche ce soir, avec le nombre d'œufs", () => {
    const t = eveningTasks({ ...base, tomorrowMeals: [snack] }).tasks;
    expect(t).toEqual([{ kind: "oeufs", text: "Cuire 2 œufs durs pour demain (« Œufs durs, dinde et galettes de riz ») : 10 min à l'eau bouillante", order: "Cuis 2 œufs durs : 10 min à l'eau bouillante.", min: 0 }]);
  });
  it("deux repas aux œufs durs : œufs additionnés", () => {
    expect(hardBoiledEggs([snack, { ...snack, title: "Boîte œufs durs, dinde, pain complet et pomme" }])?.count).toBe(4);
  });
  it("plat du batch aux œufs durs (déjà cuits dimanche) ou repas sans œufs durs : rien", () => {
    expect(hardBoiledEggs([{ title: "Gratin d'œufs durs au brocoli", batch_cooking: true, ingredients: [{ name: "œufs", quantity: 15 }] }])).toBeNull();
    expect(hardBoiledEggs([{ title: "Wrap omelette et dinde", batch_cooking: false, ingredients: [{ name: "œufs", quantity: 2 }] }])).toBeNull();
    expect(eveningTasks({ ...base, tomorrowMeals: [] }).tasks).toEqual([]);
  });
});

