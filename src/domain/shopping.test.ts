import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WeekMenu } from "./menu";
import { RecipeFileSchema } from "./recipe.schema";
import { buildShoppingList, isProteinLine, familyFactor, itemLine, leftToBuy, occurrenceWeight, preparationIngredients, shoppingExport, shoppingKey, starchNeeds, toFreeze, weekPreparations, type Preparation } from "./shopping";
import type { MealSlot } from "./types";

const seed = RecipeFileSchema.parse(JSON.parse(readFileSync("src/test-fixtures/seed-minimal.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const id = (slug: string) => seed.find((r) => r.slug === slug)!.id;
const pick = (recipeId: number | null) => ({ recipeId, relaxed: [] });
const day = (p: Partial<Record<MealSlot, number | null>>) => ({
  petit_dejeuner: pick(p.petit_dejeuner ?? null), dejeuner: pick(p.dejeuner ?? null), collation: pick(p.collation ?? null), diner: pick(p.diner ?? null),
});

describe("préparations de la semaine", () => {
  it("une préparation couvre yield_athlete_meals repas (filet mignon : 2, muffins : 4)", () => {
    const menu: WeekMenu = {
      "2026-12-07": day({ diner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
      "2026-12-08": day({ dejeuner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
      "2026-12-09": day({ diner: id("filet-mignon-basse-temp-moutarde") }),
    };
    expect(weekPreparations(menu, seed).map((p) => [p.recipe.slug, p.occurrences, p.preparations])).toEqual([
      ["filet-mignon-basse-temp-moutarde", 3, 2],
      ["muffins-sales-jambon-brocoli", 2, 1],
    ]);
  });
});

describe("liste de courses", () => {
  const menu: WeekMenu = {
    "2026-12-07": day({ diner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
    "2026-12-08": day({ dejeuner: id("sos-batch-express-35min") }),
  };
  const groups = buildShoppingList({
    preparations: weekPreparations(menu, seed),
    starchCookedG: starchNeeds([
      { starch: "riz_basmati", cookedG: 160 },
      { starch: "riz_basmati", cookedG: 90 },
      { starch: "patate_douce", cookedG: 220 },
      { starch: null, cookedG: 90 },
    ]),
  });
  const item = (name: string) => groups.flatMap((g) => g.items).find((i) => i.name.startsWith(name));

  it("groupée par enseigne dans l'ordre du parcours", () => {
    expect(groups.map((g) => g.store)).toEqual(["ferme_collonges", "grand_frais", "picard", "gms"]);
    expect(groups[0]!.label).toBe("Ferme de Collonges / Boucherie André");
  });

  it("additionne part famille + part athlète d'un même ingrédient", () => {
    expect(item("filet mignon de porc")).toMatchObject({ quantity: 1020, unit: "g", store: "ferme_collonges" });
    expect(item("filets de poulet")).toMatchObject({ quantity: 1050 });
  });

  it("agrège un même ingrédient entre recettes, sous sa forme d'achat unique (brocoli : muffins 400 g + batch express 600 g, surgelé)", () => {
    expect(item("brocolis en fleurettes surgelés")).toMatchObject({ quantity: 1000, store: "picard", sources: ["Muffins salés jambon-brocoli", "SOS Batch express 35 min : poulet Air Fry, brocoli vapeur & riz"] });
  });

  it("féculents Lego : grammes crus = cuits / rendement, arrondis à 10 g au-dessus", () => {
    expect(item("Riz basmati (pour une personne)")).toMatchObject({ quantity: 100, store: "gms" }); // 250 g cuits / 2,5
    expect(item("Patate douce")).toMatchObject({ quantity: 220, store: "grand_frais" });
  });

  it("fonds de placard en fin de groupe", () => {
    const gms = groups.find((g) => g.store === "gms")!.items;
    const firstPantry = gms.findIndex((i) => i.pantry);
    expect(firstPantry).toBeGreaterThan(0);
    expect(gms.slice(firstPantry).every((i) => i.pantry)).toBe(true);
  });

  it("pièces arrondies à l'unité supérieure", () => {
    expect(item("œufs")).toMatchObject({ quantity: 8, unit: "piece" });
  });
});

describe("quantités selon les présents (foyer)", () => {
  const H = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
  it("poids des occurrences : dîner, déjeuner selon les jours enfants, petit-déjeuner seule", () => {
    expect(occurrenceWeight(H, "2026-12-01", "diner", true)).toBeCloseTo(3.6);
    expect(occurrenceWeight(H, "2026-12-01", "diner", false)).toBeCloseTo(2.6);
    expect(occurrenceWeight(H, "2026-12-01", "dejeuner", false)).toBe(1); // mardi, bureau
    expect(occurrenceWeight(H, "2026-12-02", "dejeuner", false)).toBeCloseTo(2.6); // mercredi : enfants à la maison
    expect(occurrenceWeight(H, "2026-12-05", "dejeuner", true)).toBeCloseTo(3.6);
    expect(occurrenceWeight(H, "2026-12-05", "petit_dejeuner", true)).toBe(1);
  });
  it("famille complète + boîte bureau (yield 2) → facteur 1 (identique à l'historique)", () => {
    expect(familyFactor([{ slot: "diner", weight: 3.6 }, { slot: "dejeuner", weight: 1 }], H, 2)).toBeCloseTo(1);
    expect(familyFactor([{ slot: "diner", weight: 3.6 }], H, 1)).toBeCloseTo(1);
  });
  it("conjoint absent → baisse ; boîte bureau seule → environ 0,28", () => {
    expect(familyFactor([{ slot: "diner", weight: 2.6 }, { slot: "dejeuner", weight: 1 }], H, 2)).toBeCloseTo(3.6 / 4.6);
    expect(familyFactor([{ slot: "dejeuner", weight: 1 }], H, 1)).toBeCloseTo(1 / 3.6);
  });
  it("petit-déjeuner / collation : 1 / yield par occurrence (muffins : 4 collations = 1 fournée)", () => {
    expect(familyFactor(Array.from({ length: 4 }, () => ({ slot: "collation" as const, weight: 1 })), H, 4)).toBeCloseTo(1);
    expect(familyFactor([{ slot: "petit_dejeuner", weight: 1 }], H, 1)).toBeCloseTo(1);
  });
  it("boîte bureau d'un plat d'assemblage : ses bases sont utilisées la veille au soir (jour d'utilisation)", () => {
    const fm = seed.find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    const asm = { ...fm, batch_cooking: false, ingredients: fm.ingredients.map((i, k) => (k === 0 ? { ...i, base: "base-porc" } : i)) };
    const menu: WeekMenu = { "2026-12-02": day({ diner: asm.id }), "2026-12-03": day({ dejeuner: asm.id }) };
    const opts = { household: H, partnerPresent: () => true, officeDay: (date: string) => date === "2026-12-03" };
    expect(weekPreparations(menu, [asm], opts)[0]!.meals!.map((m) => [m.date, m.slot, m.useDate])).toEqual([
      ["2026-12-02", "diner", undefined],
      ["2026-12-03", "dejeuner", "2026-12-02"],
    ]);
    // Télétravail (assemblé le jour même) ou plat du batch (déjà en boîte) : pas de décalage.
    expect(weekPreparations(menu, [asm], { ...opts, officeDay: () => false })[0]!.meals!.every((m) => m.useDate === undefined)).toBe(true);
    expect(weekPreparations(menu, [{ ...asm, batch_cooking: true }], opts)[0]!.meals!.every((m) => m.useDate === undefined)).toBe(true);
  });
  it("portion en plus (boîte bureau au-delà du rendement) : préparation agrandie au prorata, pas doublée", () => {
    const fm = { ...seed.find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!, batch_cooking: true }; // rendement 2
    const menu: WeekMenu = { "2026-11-30": day({ diner: fm.id }), "2026-12-01": day({ dejeuner: fm.id }), "2026-12-03": day({ dejeuner: fm.id }) };
    const alone = (date: string, slot: string) => slot === "diner";
    const [p] = weekPreparations(menu, [fm], { household: H, partnerPresent: alone });
    // 3 repas Athlète pour un rendement de 2 : supplément × 1,5 (et non × 2), une seule préparation à lancer.
    expect(p).toMatchObject({ occurrences: 3, athletePreparations: 1.5, preparations: 2 });
    expect(p!.familyFactor).toBeCloseTo((3.6 + 1 + 1) / 4.6);
    // Deux portions en plus : ce n'est plus un agrandissement, on revient à l'arrondi par préparation.
    const five: WeekMenu = { ...menu, "2026-12-04": day({ dejeuner: fm.id }) };
    expect(weekPreparations(five, [fm], { household: H, partnerPresent: alone })[0]).toMatchObject({ athletePreparations: 2 });
  });
  it("liste : part famille × facteur, supplément athlète × préparations, arrondi d'achat conservé", () => {
    const fm = id("filet-mignon-basse-temp-moutarde"); // 900 g famille + 120 g athlète, yield 2
    const menu: WeekMenu = { "2026-12-01": day({ diner: fm }), "2026-12-02": day({ dejeuner: fm }) };
    const full = weekPreparations(menu, seed, { household: H, partnerPresent: () => true });
    // Mercredi midi en famille complète : 1,57 part famille → 2 préparations à cuire (1 seule côté Athlète).
    expect(full[0]).toMatchObject({ preparations: 2, athletePreparations: 1 });
    expect(full[0]!.familyFactor).toBeCloseTo((3.6 + 3.6) / 4.6); // mercredi midi : conjoint + enfants
    const away = weekPreparations(menu, seed, { household: H, partnerPresent: () => false });
    const filet = (p: typeof away) =>
      buildShoppingList({ preparations: p, starchCookedG: new Map() }).flatMap((g) => g.items).find((i) => i.name.startsWith("filet mignon"))!.quantity;
    // Viande (conjoint absent) : (1 + 2 × 0,5) × 2 repas ÷ (4 assiettes + 1 reste) × 900 + 120 = 840 g
    expect(filet(away)).toBe(840);
    expect(filet(weekPreparations(menu, seed))).toBe(1020);
    // Dîner en famille + boîte bureau seule (jeudi) : viande (3 + 1) ÷ 5 × 900 + 120 = 840 g.
    const office = (date: string, slot: string) => !(date === "2026-12-03" && slot === "dejeuner");
    expect(filet(weekPreparations({ "2026-12-01": day({ diner: fm }), "2026-12-03": day({ dejeuner: fm }) }, seed, { household: H, partnerPresent: office }))).toBe(840);
  });
});

describe("courses en mode Déplacement", () => {
  const H = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
  it("dîner familial pendant un déplacement : part famille selon les présents, supplément athlète retiré", () => {
    const fm = id("filet-mignon-basse-temp-moutarde"); // 900 g famille + 120 g athlète, yield 2
    const menu: WeekMenu = { "2026-12-01": day({ diner: fm }) };
    const away = weekPreparations(menu, seed, { household: H, partnerPresent: () => true, athleteAway: () => true });
    expect(away[0]).toMatchObject({ preparations: 1, athletePreparations: 0 });
    expect(away[0]!.familyFactor).toBeCloseTo(2.6 / 4.6);
    const filet = buildShoppingList({ preparations: away, starchCookedG: new Map() }).flatMap((g) => g.items).find((i) => i.name.startsWith("filet mignon"))!;
    expect(filet.quantity).toBe(360); // viande : 900 × (1 + 2 × 0,5) ÷ 5 = 360, sans les 120 g athlète
  });
  it("petit-déjeuner / collation hors maison : rien n'est acheté", () => {
    const muffins = id("muffins-sales-jambon-brocoli");
    const menu: WeekMenu = { "2026-12-01": day({ collation: muffins }) };
    expect(weekPreparations(menu, seed, { household: H, partnerPresent: () => true, athleteAway: () => true })).toEqual([]);
  });
});

describe("batch : quantités à cuire = liste de courses", () => {
  it("facteur foyer appliqué à chaque plat", async () => {
    const { scheduleBatch } = await import("./batch");
    const H = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
    const fm = id("filet-mignon-basse-temp-moutarde");
    const menu: WeekMenu = { "2026-12-01": day({ diner: fm }), "2026-12-02": day({ dejeuner: fm }) };
    const preps = weekPreparations(menu, seed, { household: H, partnerPresent: () => false });
    const batch = scheduleBatch({ preparations: preps, starchCookedG: new Map() });
    const dish = batch.dishes!.find((d) => d.slug === "filet-mignon-basse-temp-moutarde")!;
    const fam = dish.ingredients.find((i) => i.name.startsWith("filet mignon") && i.scope === "famille")!;
    const ath = dish.ingredients.find((i) => i.name.startsWith("filet mignon") && i.scope === "athlete")!;
    expect(fam.quantity).toBe(720); // viande : (2 + 2) ÷ 5 × 900 = 720
    expect(ath.quantity).toBe(120);
    const shop = buildShoppingList({ preparations: preps, starchCookedG: new Map() }).flatMap((g) => g.items).find((i) => i.name.startsWith("filet mignon"))!;
    expect(shop.quantity).toBe(840);
  });
});

describe("relecture : batch en déplacement", () => {
  it("3 dîners (yield 2), Athlète absente à 2 : préparations ≥ part famille arrondie ; déjeuner hors maison ignoré", () => {
    const H = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
    const fm = id("filet-mignon-basse-temp-moutarde");
    const menu: WeekMenu = { "2026-12-01": day({ diner: fm }), "2026-12-02": day({ diner: fm }), "2026-12-03": day({ diner: fm, dejeuner: fm }) };
    const away = (date: string) => date !== "2026-12-01";
    const p = weekPreparations(menu, seed, { household: H, partnerPresent: () => true, athleteAway: away })[0]!;
    expect(p.occurrences).toBe(3); // le déjeuner hors maison n'est pas compté
    expect(p.familyFactor).toBeCloseTo((3.6 + 2.6 + 2.6) / 4.6);
    expect(p).toMatchObject({ athletePreparations: 1, preparations: 2 });
  });
});

describe("Déplacement le mercredi : déjeuner des enfants", () => {
  it("compté pour la famille (conjoint + enfants), sans part Athlète ; jeudi hors maison ignoré", () => {
    const H = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
    const fm = id("filet-mignon-basse-temp-moutarde");
    const menu: WeekMenu = { "2026-12-02": day({ dejeuner: fm }), "2026-12-03": day({ dejeuner: fm }) };
    const p = weekPreparations(menu, seed, { household: H, partnerPresent: () => true, athleteAway: () => true })[0]!;
    expect(p.occurrences).toBe(1);
    expect(p.familyFactor).toBeCloseTo(2.6 / 4.6);
    expect(p.athletePreparations).toBe(0);
  });
});

describe("export de la liste de courses", () => {
  const groups = [
    { store: "grand_frais" as const, label: "Grand Frais", items: [
      { key: "a|g", name: "haricots verts", quantity: 600, unit: "g" as const, store: "grand_frais" as const, pantry: false, sources: [] },
      { key: "b|g", name: "brocoli", quantity: 1140, unit: "g" as const, store: "grand_frais" as const, pantry: false, sources: [] },
    ] },
    { store: "gms" as const, label: "GMS", items: [
      { key: "c|ml", name: "huile d'olive", quantity: 20, unit: "ml" as const, store: "gms" as const, pantry: true, sources: [] },
      { key: "d|piece", name: "œufs", quantity: 6, unit: "piece" as const, store: "gms" as const, pantry: false, sources: [] },
      { key: "e|g", name: "skyr", quantity: 300, unit: "g" as const, store: "gms" as const, pantry: false, sources: [] },
    ] },
  ];
  it("seulement ce qui reste à acheter : hors placard, hors « Déjà à la maison », hors chariot ; préfixe enseigne", () => {
    expect(shoppingExport(groups, { checked: ["e|g"], home: ["a|g"] })).toEqual(["[Grand Frais] brocoli — 1,14 kg", "[GMS] œufs — 6 pc"]);
    expect(shoppingExport(groups, { checked: [] })).toHaveLength(4);
  });
  it("magasin par magasin : ce qui reste, sans « pas trouvé » ni magasin vide ; une ligne se lit d'un coup", () => {
    const left = leftToBuy(groups, { checked: ["a|g"], missing: ["b|g"], home: [] });
    expect(left.map((g) => [g.label, g.items.map(itemLine)])).toEqual([["GMS", ["œufs : 6", "skyr : 300 g"]]]);
    expect(leftToBuy(groups, { checked: ["a|g", "b|g", "d|piece", "e|g"] })).toEqual([]);
  });
});

describe("à congeler en rentrant des courses", () => {
  const meat = (id: number, over: object = {}) => ({
    ...seed[0]!, id, slug: `m${id}`, title: `M${id}`, yield_athlete_meals: 1, batch_cooking: false,
    ingredients: [
      { name: "filets de poulet", quantity: 404, unit: "g", store: "ferme_collonges", scope: "famille", pantry: false, base: null },
      { name: "brocoli", quantity: 600, unit: "g", store: "grand_frais", scope: "famille", pantry: false, base: null },
    ], ...over,
  }) as (typeof seed)[number];
  const freeze = (menu: WeekMenu, recipes: ReturnType<typeof meat>[], more: Partial<Parameters<typeof buildShoppingList>[0]> = {}) =>
    toFreeze(buildShoppingList({ preparations: weekPreparations(menu, recipes), starchCookedG: new Map(), ...more }));

  it("la viande cuite le jour même à partir du mercredi, un sachet par jour ; ni les légumes, ni le début de semaine", () => {
    const menu: WeekMenu = { "2026-12-07": day({ diner: 901 }), "2026-12-10": day({ diner: 902 }), "2026-12-13": day({ diner: 903 }) };
    const recipes = [meat(901), meat(902), meat(903)];
    expect(freeze(menu, recipes)).toEqual([
      "410 g de filets de poulet (jeudi)", "410 g de filets de poulet (dimanche 13)",
    ]);
  });
  it("un plat du batch reste au frigo : il est cuit le dimanche", () => {
    expect(freeze({ "2026-12-10": day({ diner: 901 }) }, [meat(901, { batch_cooking: true })])).toEqual([]);
  });
  it("déjà en partie acheté : jamais plus à congeler que ce qui reste à acheter", () => {
    expect(freeze({ "2026-12-10": day({ diner: 901 }) }, [meat(901)], { stock: new Map([["poulet", 300]]) as never })).toEqual(["110 g de filets de poulet (jeudi)"]);
  });
  it("base du mini-batch : seulement ce qui se cuit le mercredi", () => {
    const base = { base: { title: "Base poulet", ingredients: [{ name: "filets de poulet", quantity: 1000, unit: "g", store: "ferme_collonges", scope: "famille", pantry: false }] as never }, factor: 1, cookedG: 700, midweekG: 350 };
    expect(freeze({}, [], { bases: [base] })).toEqual(["500 g de filets de poulet (mercredi)"]);
    expect(freeze({}, [], { bases: [{ ...base, midweekG: 0 }] })).toEqual([]);
  });
});

describe("jamais le même produit sous deux formes", () => {
  const r = (id: number, slug: string, ingredients: { name: string; quantity: number; unit: "g" | "piece"; store: "grand_frais" | "picard" | "gms" }[]) => ({
    ...seed[0]!, id, slug, title: slug, yield_athlete_meals: 1,
    ingredients: ingredients.map((i) => ({ ...i, scope: "famille" as const, pantry: false, base: null })),
  });
  const a = r(901, "a", [{ name: "haricots verts", quantity: 600, unit: "g", store: "grand_frais" }, { name: "oignons rouges", quantity: 150, unit: "g", store: "grand_frais" }, { name: "whey vanille", quantity: 25, unit: "g", store: "gms" }]);
  const b = r(902, "b", [{ name: "haricots verts extra-fins surgelés", quantity: 400, unit: "g", store: "picard" }, { name: "oignons émincés surgelés", quantity: 100, unit: "g", store: "picard" }]);
  const menu: WeekMenu = { "2026-12-07": day({ diner: 901 }), "2026-12-08": day({ diner: 902 }) };
  const items = buildShoppingList({ preparations: weekPreparations(menu, [a, b]), starchCookedG: new Map() }).flatMap((g) => g.items.map((i) => [g.store, i.name, i.quantity]));
  it("haricots verts et oignons : une seule ligne, surgelée, chez Picard ; whey nature hors grande surface", () => {
    expect(items).toEqual([
      ["picard", "haricots verts extra-fins surgelés", 1000],
      ["picard", "oignons émincés surgelés", 250],
      ["en_ligne", "whey nature", 30],
    ]);
  });
  it("courses d'un autre jour que le samedi : tout au supermarché, sauf ce qui se commande", () => {
    const one = buildShoppingList({ preparations: weekPreparations(menu, [a, b]), starchCookedG: new Map(), oneStore: true });
    expect(one.map((g) => [g.store, g.items.length])).toEqual([["gms", 2], ["en_ligne", 1]]);
  });
});

describe("ail et échalotes : surgelés, en grammes", () => {
  it("les gousses de plusieurs recettes s'additionnent en grammes chez Picard, et « Pas trouvé » garde la même clé", () => {
    const mk = (id: number, n: number) => ({ recipe: { id, slug: `r${id}`, title: `R${id}`, yield_athlete_meals: 1, ingredients: [{ name: "ail", quantity: n, unit: "piece", store: "grand_frais", pantry: false, scope: "famille" }] }, occurrences: 1, preparations: 1 }) as unknown as Preparation;
    const groups = buildShoppingList({ preparations: [mk(1, 3), mk(2, 2)], starchCookedG: new Map() });
    expect(groups.map((g) => g.store)).toEqual(["picard"]);
    expect(groups[0]!.items).toMatchObject([{ name: "ail coupé surgelé", quantity: 30, unit: "g", key: shoppingKey("ail", "piece") }]);
    // À peser en cuisine : les petites quantités au gramme, pas à la dizaine de la liste de courses.
    expect(preparationIngredients(mk(1, 3))).toMatchObject([{ name: "ail coupé surgelé", quantity: 15, unit: "g" }]);
  });
});

describe("viande : portion de chacun, pas quatre assiettes Athlète", () => {
  const H2 = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };
  const recipe = {
    id: 1, slug: "boeuf", title: "Bœuf", yield_athlete_meals: 3, servings_famille: 4, batch_cooking: true,
    ingredients: [
      { name: "bœuf à braiser", quantity: 870, unit: "g", store: "ferme_collonges", pantry: false, scope: "famille" },
      { name: "bœuf à braiser", quantity: 75, unit: "g", store: "ferme_collonges", pantry: false, scope: "athlete" },
      { name: "carottes râpées", quantity: 1000, unit: "g", store: "grand_frais", pantry: false, scope: "famille" },
    ],
  } as never;
  const menu = { "2026-12-14": { diner: { recipeId: 1 } }, "2026-12-15": { dejeuner: { recipeId: 1 } }, "2026-12-17": { dejeuner: { recipeId: 1 } } } as unknown as WeekMenu;
  const list = (h: typeof H2 & { adultMeatPortion?: number; childMeatPortion?: number }) =>
    buildShoppingList({ preparations: weekPreparations(menu, [recipe], { household: h, partnerPresent: (_d, slot) => slot === "diner" }), starchCookedG: new Map() }).flatMap((g) => g.items);

  it("dîner à 4 + 2 boîtes bureau : 145 g par assiette, la même pour le conjoint, 0,5 par enfant", () => {
    // Assiette de la fiche : 870 ÷ (4 + 2) = 145 g. Dîner : 1 + 1 + 2 × 0,5 = 3 assiettes ; + 2 boîtes = 5 → 725 + 75 = 800 g.
    expect(list(H2).find((i) => i.name === "bœuf à braiser")!.quantity).toBe(800);
    // Les légumes gardent la part famille entière (fiche écrite pour le foyer complet).
    expect(list(H2).find((i) => i.name === "carottes râpées")!.quantity).toBe(1000);
  });
  it("réglable : conjoint à 0,7 et enfants à 0,4", () => {
    expect(list({ ...H2, adultMeatPortion: 0.7, childMeatPortion: 0.4 }).find((i) => i.name === "bœuf à braiser")!.quantity).toBe(730); // 4,5 × 145 + 75 = 727,5
  });
  it("réglable : tout le monde à 1 = les 4 assiettes de la fiche", () => {
    expect(list({ ...H2, adultMeatPortion: 1, childMeatPortion: 1 }).find((i) => i.name === "bœuf à braiser")!.quantity).toBe(950); // 870 + 75 = 945 → 950
  });
  it("ligne viande : boucher, ou jumelle d'un supplément Athlète ; jamais les légumes", () => {
    const r = { ingredients: [
      { name: "crevettes", scope: "famille", store: "picard" }, { name: "Crevettes", scope: "athlete", store: "picard" },
      { name: "courgettes", scope: "famille", store: "grand_frais" }, { name: "dinde", scope: "famille", store: "ferme_collonges" },
    ] } as never as Parameters<typeof isProteinLine>[0];
    expect(r.ingredients.map((i) => isProteinLine(r, i))).toEqual([true, false, false, true]);
  });
});
