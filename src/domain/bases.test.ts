import { describe, expect, it } from "vitest";
import { baseChangeIssues, baseNeeds, baseReferenceIssues, catalogEntry, cookingRounds, dependentsOf } from "./bases";
import { baseStorageLabel, midweekPlan, scheduleBatch } from "./batch";
import { buildShoppingList, preparationIngredients, type Preparation } from "./shopping";
import { previewRecipeImport, emptyCatalog } from "./recipeImport";
import { RecipeSchema, type RecipeInput } from "./recipe.schema";

/** Base : poulet rôti nature (1,2 kg cru → 900 g cuits), au four, sous vide 5 jours. */
export const POULET_BASE: RecipeInput = {
  slug: "base-poulet-roti-nature",
  title: "Poulet rôti nature (base)",
  kind: "base",
  base_type: "proteine",
  base_yield_g: 900,
  protein_main: "poulet",
  appliance: "four_180",
  oven_temp_c: 180,
  prep_active_min: 5,
  temps_cuisson_autonome_min: 35,
  ingredients: [{ name: "filets de poulet", quantity: 1200, unit: "g", store: "ferme_collonges", scope: "famille" }],
  macros_athlete: { protein_g: 31, carbs_g: 0, fat_g: 4 },
  storage: { mode: "sous_vide", keeps_days: 5 },
  slots: [],
  allowed_colors: ["vert", "jaune", "rouge"],
};

/** Plat d'assemblage : poulet de la base + sauce tomate-basilic, finition 10 min à la poêle. */
// Ligne base sans enseigne (sans effet, ajoutée à la lecture) : d'où la conversion de type.
export const POULET_TOMATE = {
  slug: "poulet-tomate-basilic-assemblage",
  title: "Poulet sauce tomate-basilic",
  slots: ["dejeuner", "diner"],
  allowed_colors: ["vert", "jaune", "rouge"],
  protein_main: "poulet",
  appliance: "poele_fonte",
  prep_active_min: 10,
  temps_cuisson_autonome_min: 0,
  batch_cooking: false,
  ingredients: [
    { name: "poulet rôti nature", quantity: 450, unit: "g", scope: "famille", base: "base-poulet-roti-nature" },
    { name: "coulis de tomate", quantity: 300, unit: "g", store: "gms", scope: "famille" },
  ],
  lego: { starch_options: ["riz_basmati"], instructions: "" },
  macros_athlete: { protein_g: 38, carbs_g: 8, fat_g: 9 },
} as unknown as RecipeInput;

const parse = (r: RecipeInput) => RecipeSchema.parse(r);
const errors = (r: unknown) => {
  const p = RecipeSchema.safeParse(r);
  return p.success ? [] : p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("schéma : bases et plats d'assemblage", () => {
  it("une base valide (sans créneau) et un plat qui l'utilise (enseigne facultative sur la ligne base)", () => {
    expect(errors(POULET_BASE)).toEqual([]);
    expect(errors(POULET_TOMATE)).toEqual([]);
    expect(parse(POULET_TOMATE).ingredients[0]).toMatchObject({ base: "base-poulet-roti-nature", store: "gms" });
    expect(parse(POULET_TOMATE).ingredients[1]!.base).toBeNull();
  });

  it("alias français : type, type_base, rendement_cuit_g ; base de légumes sans protéine → « mixte »", () => {
    const { kind: _k, base_type: _t, base_yield_g: _y, protein_main: _p, slots: _s, allowed_colors: _c, ...rest } = POULET_BASE;
    const legumes = { ...rest, type: "base", type_base: "legume", rendement_cuit_g: 800, slug: "base-legumes-vapeur", title: "Légumes vapeur (base)" };
    const r = parse(legumes as unknown as RecipeInput);
    expect(r).toMatchObject({ kind: "base", base_type: "legume", base_yield_g: 800, protein_main: "mixte", slots: [] });
  });

  it("base : type, poids cuit, batch et conservation obligatoires ; pas de créneau ni de base imbriquée", () => {
    const e = errors({ ...POULET_BASE, base_type: null, base_yield_g: null, batch_cooking: false, storage: null, slots: ["diner"],
      ingredients: [{ name: "poulet", quantity: 100, unit: "g", scope: "famille", base: "autre-base" }] });
    expect(e).toEqual(expect.arrayContaining([
      "slots: Une base n'a pas de créneau : elle est servie dans les plats qui l'utilisent",
      "base_type: Base : type obligatoire (protéine, légume ou sauce)",
      "base_yield_g: Base : poids cuit obtenu obligatoire (g)",
      "batch_cooking: Une base se prépare au batch",
      "storage: Base : conservation obligatoire",
      "ingredients.0.base: Une base ne peut pas utiliser une autre base",
    ]));
  });

  it("plat : au moins un créneau, pas de champs de base, ligne base en grammes", () => {
    const e = errors({ ...POULET_TOMATE, slots: [], base_type: "proteine", base_yield_g: 500,
      ingredients: [{ name: "poulet", quantity: 2, unit: "piece", scope: "famille", base: "base-poulet-roti-nature" }] });
    expect(e).toEqual(expect.arrayContaining([
      "slots: Au moins un créneau",
      "base_type: Type de base réservé aux bases",
      "base_yield_g: Poids cuit réservé aux bases",
      "ingredients.0.unit: Base : quantité en grammes cuits",
    ]));
  });

  it("les exclusions et la détection des œufs s'appliquent aussi aux bases", () => {
    expect(errors({ ...POULET_BASE, title: "Saumon nature (base)" })).toContain("title: Aliment exclu : « saumon »");
    expect(errors({ ...POULET_BASE, ingredients: [...POULET_BASE.ingredients, { name: "mayonnaise", quantity: 50, unit: "g", store: "gms", scope: "famille" }] })[0])
      .toMatch(/^egg_status: Contient des œufs/);
  });
});

describe("références entre plats et bases", () => {
  const base = parse(POULET_BASE);
  const plat = parse(POULET_TOMATE);
  const catalog = (...rs: ReturnType<typeof parse>[]) => new Map(rs.map((r) => [r.slug, catalogEntry(r)]));

  it("base introuvable, ou recette qui n'est pas une base", () => {
    expect(baseReferenceIssues(plat, catalog())).toEqual([{ path: ["ingredients", 0, "base"], message: "Base « base-poulet-roti-nature » introuvable : crée-la ou importe-la d'abord" }]);
    const notBase = parse({ ...POULET_TOMATE, slug: "base-poulet-roti-nature", title: "Faux", ingredients: [POULET_TOMATE.ingredients[1]!] });
    expect(baseReferenceIssues(plat, catalog(notBase))[0]!.message).toBe("« Faux » n'est pas une base");
    expect(baseReferenceIssues(plat, catalog(base))).toEqual([]);
  });

  it("allergie : une base « Sans conjoint » rend le plat « Sans conjoint »", () => {
    const eggBase = { ...catalogEntry(base), egg_status: "athlete_seule" as const };
    expect(baseReferenceIssues(plat, new Map([[base.slug, eggBase]]))).toEqual([
      { path: ["egg_status"], message: "Utilise la base « Poulet rôti nature (base) », qui contient des œufs : statut « Sans conjoint (autres plats avec œufs) » obligatoire (allergie conjoint)" },
    ]);
    expect(baseReferenceIssues({ ...plat, egg_status: "athlete_seule" }, new Map([[base.slug, eggBase]]))).toEqual([]);
  });

  it("base utilisée : reste une base, garde son identifiant, ne passe pas « Sans conjoint » sous un plat partageable", () => {
    const deps = dependentsOf(base.slug, catalog(base, plat).values());
    expect(deps.map((d) => d.slug)).toEqual([plat.slug]);
    const issues = baseChangeIssues(catalogEntry(base), { slug: "base-poulet-2", kind: "plat", egg_status: "athlete_seule" }, deps);
    expect(issues.map((i) => i.path[0])).toEqual(["kind", "slug", "egg_status"]);
    expect(baseChangeIssues(catalogEntry(base), base, deps)).toEqual([]);
    expect(baseChangeIssues(catalogEntry(base), { ...base, egg_status: "athlete_seule" }, [])).toEqual([]);
  });
});

describe("aperçu d'import avec des bases", () => {
  it("base et plat dans le même fichier : acceptés", () => {
    const p = previewRecipeImport([POULET_TOMATE, POULET_BASE], new Set(), false, emptyCatalog());
    expect(p.counts).toMatchObject({ nouvelle: 2, erreur: 0 });
    // La base ne compte dans aucun créneau du catalogue.
    expect(p.catalogAfter).toEqual({ petit_dejeuner: 0, dejeuner: 1, collation: 0, diner: 1 });
  });

  it("plat seul : base déjà en base → accepté ; base absente → erreur", () => {
    const existing = new Map([[POULET_BASE.slug, catalogEntry(parse(POULET_BASE))]]);
    expect(previewRecipeImport([POULET_TOMATE], new Set([POULET_BASE.slug]), false, emptyCatalog(), existing).counts.nouvelle).toBe(1);
    const ko = previewRecipeImport([POULET_TOMATE], new Set(), false, emptyCatalog());
    expect(ko.items[0]).toMatchObject({ status: "erreur", errors: ["ingrédients › n°1 › base : Base « base-poulet-roti-nature » introuvable : crée-la ou importe-la d'abord"] });
  });

  it("base du fichier refusée → le plat qui l'utilise est refusé aussi", () => {
    const p = previewRecipeImport([{ ...POULET_BASE, storage: null }, POULET_TOMATE], new Set(), false, emptyCatalog());
    expect(p.items.map((i) => i.status)).toEqual(["erreur", "erreur"]);
    expect(p.valid).toEqual([]);
  });

  it("remplacement d'une base en « Sans conjoint » sous un plat partageable déjà en base : refusé", () => {
    const b = parse(POULET_BASE);
    const existing = new Map([[b.slug, catalogEntry(b)], [POULET_TOMATE.slug, catalogEntry(parse(POULET_TOMATE))]]);
    const withEggs = { ...POULET_BASE, egg_status: "athlete_seule" };
    const p = previewRecipeImport([withEggs], new Set(existing.keys()), true, emptyCatalog(), existing);
    expect(p.items[0]!.status).toBe("erreur");
    expect(p.items[0]!.errors[0]).toMatch(/passe-les d'abord en « Sans conjoint »/);
    // Le même fichier qui passe aussi le plat en « Sans conjoint » : accepté.
    const both = previewRecipeImport([withEggs, { ...POULET_TOMATE, egg_status: "athlete_seule" }], new Set(existing.keys()), true, emptyCatalog(), existing);
    expect(both.counts).toMatchObject({ remplacee: 2, erreur: 0 });
  });
});

describe("étape 3 : bases dans la liste de courses et le batch", () => {
  const base = { ...parse(POULET_BASE), id: 1 };
  const plat = { ...parse(POULET_TOMATE), id: 2 };
  const WEEK = "2026-12-07"; // lundi ; batch le dimanche 6
  // Deux dîners (mardi, samedi) : 450 g de poulet cuit par repas.
  const prep: Preparation = {
    recipe: plat, occurrences: 2, preparations: 2, familyFactor: 2,
    meals: [{ date: "2026-12-08", slot: "diner", weight: 1 }, { date: "2026-12-12", slot: "diner", weight: 1 }],
  };

  it("grammes cuits de la semaine : frigo dans la conservation (5 j depuis le batch), congélateur au-delà", () => {
    const [n] = baseNeeds([prep], [base, plat], WEEK);
    expect(n).toMatchObject({ cookedG: 900, fridgeG: 450, freezerG: 450, frozenDates: ["2026-12-12"], users: ["Poulet sauce tomate-basilic"], factor: 1 });
    expect(n!.base.slug).toBe("base-poulet-roti-nature");
  });

  it("répartition au prorata des présents ; base « congélateur » : tout au congélateur", () => {
    const weighted: Preparation = { ...prep, meals: [{ date: "2026-12-08", slot: "diner", weight: 3 }, { date: "2026-12-09", slot: "diner", weight: 1 }] };
    expect(baseNeeds([weighted], [base, plat], WEEK)[0]).toMatchObject({ fridgeG: 900, freezerG: 0, frozenDates: [] });
    const frozen = { ...base, storage: { mode: "congelateur" as const, keeps_days: 90, thaw_lead_h: 12 } };
    expect(baseNeeds([weighted], [frozen, plat], WEEK)[0]).toMatchObject({ fridgeG: 0, freezerG: 900, frozenDates: ["2026-12-08", "2026-12-09"] });
  });

  it("deux plats sur la même base : une seule cuisson, quantités cumulées", () => {
    const autre = { ...plat, id: 3, slug: "poulet-autre", title: "Poulet aux poivrons" };
    const p2: Preparation = { recipe: autre, occurrences: 1, preparations: 1, familyFactor: 1, meals: [{ date: "2026-12-09", slot: "diner", weight: 1 }] };
    const needs = baseNeeds([prep, p2], [base, plat, autre], WEEK);
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ cookedG: 1350, users: ["Poulet aux poivrons", "Poulet sauce tomate-basilic"], factor: 1.5 });
  });

  it("liste de courses : ingrédients crus de la base, pas la ligne « poulet rôti nature »", () => {
    const needs = baseNeeds([prep], [base, plat], WEEK);
    const items = buildShoppingList({ preparations: [prep], starchCookedG: new Map(), bases: needs }).flatMap((g) => g.items);
    expect(items.find((i) => i.name === "poulet rôti nature")).toBeUndefined();
    expect(items.find((i) => i.name === "filets de poulet")).toMatchObject({ quantity: 1200, sources: ["Base : Poulet rôti nature (base) (900 g cuits)"] });
    expect(items.find((i) => i.name === "coulis de tomate")!.quantity).toBe(600);
  });

  it("batch : la base est cuite une fois pour la semaine, puis pesée frigo / congélateur ; le plat d'assemblage reste hors batch", () => {
    const needs = baseNeeds([prep], [base, plat], WEEK);
    const plan = scheduleBatch({ preparations: [prep], starchCookedG: new Map(), bases: needs });
    const labels = plan.phases.flatMap((ph) => ph.tasks.map((t) => t.label));
    expect(labels).toContain("Poulet rôti nature (base) — 900 g cuits pour la semaine");
    expect(labels).toContain("Peser et mettre sous vide — Poulet rôti nature (base) : 450 g sous vide au frigo, 450 g au congélateur (à sortir la veille : sam.)");
    expect(labels.some((l) => l.startsWith("Poulet sauce tomate-basilic"))).toBe(false);
    const dish = plan.dishes!.find((d) => d.slug === "base-poulet-roti-nature")!;
    expect(dish).toMatchObject({ batch: true, base: { cookedG: 900, fridgeG: 450, freezerG: 450, vacuum: true } });
    expect(dish.ingredients).toEqual([{ name: "filets de poulet", unit: "g", scope: "famille", quantity: 1200 }]);
    expect(plan.dishes!.find((d) => d.slug === plat.slug)).toMatchObject({ batch: false, assembly: true, cookMin: 10 });
    expect(preparationIngredients(prep)[0]).toMatchObject({ name: "poulet rôti nature (base cuite)", quantity: 900 });
  });

  it("libellé de mise en boîte : frigo seul, sans sous vide", () => {
    const boite = { ...base, storage: { mode: "frigo" as const, keeps_days: 4, thaw_lead_h: 0 } };
    expect(baseStorageLabel({ base: boite, fridgeG: 1200, freezerG: 0, frozenDates: [] })).toBe("Peser et mettre en boîtes — Poulet rôti nature (base) : 1,2 kg au frigo");
  });
});

describe("étape 4 bis : mini-batch du mercredi", () => {
  const base = { ...parse(POULET_BASE), id: 1 };
  const plat = { ...parse(POULET_TOMATE), id: 2 };
  const WEEK = "2026-12-07"; // lundi ; mercredi 9
  const prep: Preparation = {
    recipe: plat, occurrences: 3, preparations: 3, familyFactor: 3,
    meals: [{ date: "2026-12-08", slot: "diner", weight: 1 }, { date: "2026-12-10", slot: "diner", weight: 1 }, { date: "2026-12-12", slot: "diner", weight: 1 }],
  };
  const legumes = { ...base, id: 3, slug: "base-legumes", title: "Légumes vapeur (base)", base_type: "legume" as const, protein_main: "mixte" as const, prep_active_min: 10 };
  const sauce = { ...base, id: 4, slug: "base-sauce", title: "Sauce tomate (base)", base_type: "sauce" as const, protein_main: "mixte" as const, prep_active_min: 5 };
  const triple = {
    ...plat, id: 5, slug: "triple", title: "Assiette complète",
    ingredients: [
      { ...plat.ingredients[0]!, base: base.slug },
      { ...plat.ingredients[0]!, name: "légumes vapeur", base: legumes.slug },
      { ...plat.ingredients[0]!, name: "sauce tomate", base: sauce.slug },
    ],
  };
  const prepTriple: Preparation = { ...prep, recipe: triple };
  const all = [base, legumes, sauce, plat, triple];

  it("temps libre suffisant : portions du jeudi au dimanche cuites mercredi, le reste au batch", () => {
    const [n] = baseNeeds([prep], [base, plat], WEEK, { availableMin: 15 });
    expect(n).toMatchObject({ cookedG: 1350, fridgeG: 450, freezerG: 0, frozenDates: [], midweekG: 900, midweekDates: ["2026-12-10", "2026-12-12"], factor: 1.5 });
    // Sans temps (ou sans mini-batch) : comme avant, samedi au congélateur.
    expect(baseNeeds([prep], [base, plat], WEEK, { availableMin: 4 })[0]).toMatchObject({ fridgeG: 900, freezerG: 450, midweekG: 0, midweekDates: [] });
    expect(baseNeeds([prep], [base, plat], WEEK)[0]).toMatchObject({ fridgeG: 900, freezerG: 450, midweekG: 0 });
  });

  it("glouton dans le temps libre : protéines d'abord, puis légumes ; jamais les sauces", () => {
    const mid = (min: number) => baseNeeds([prepTriple], all, WEEK, { availableMin: min }).filter((n) => n.midweekG > 0).map((n) => n.base.slug);
    expect(mid(5)).toEqual(["base-poulet-roti-nature"]);
    expect(mid(14)).toEqual(["base-poulet-roti-nature"]);
    expect(mid(15)).toEqual(["base-legumes", "base-poulet-roti-nature"]);
    expect(mid(60)).toEqual(["base-legumes", "base-poulet-roti-nature"]);
  });

  it("décidé aux courses : le partage ne dépend plus du temps libre, et une base ajoutée depuis se cuit le dimanche", () => {
    const mid = (decided: string[], availableMin = 0) => baseNeeds([prepTriple], all, WEEK, { availableMin, decided }).filter((n) => n.midweekG > 0).map((n) => n.base.slug);
    expect(mid([base.slug])).toEqual([base.slug]);
    expect(mid([], 60)).toEqual([]);
    // Un plat retiré du menu : sa base n'y est plus.
    expect(baseNeeds([{ ...prep, recipe: { ...plat, ingredients: plat.ingredients.filter((i) => !i.base) } }], [base, plat], WEEK, { availableMin: 0, decided: [base.slug] })).toEqual([]);
  });

  it("seules les portions qui se gardent depuis mercredi ; cuisson longue ou base congélateur : jamais", () => {
    const court = { ...base, storage: { mode: "frigo" as const, keeps_days: 2, thaw_lead_h: 0 } };
    const late: Preparation = { ...prep, meals: [{ date: "2026-12-10", slot: "diner", weight: 1 }, { date: "2026-12-13", slot: "diner", weight: 1 }] };
    // Frigo 2 j : jeudi au mini-batch ; dimanche (mercredi + 4) reste au congélateur du batch.
    expect(baseNeeds([late], [court, plat], WEEK, { availableMin: 30 })[0]).toMatchObject({ midweekDates: ["2026-12-10"], frozenDates: ["2026-12-13"] });
    const long = { ...base, temps_cuisson_autonome_min: 180 };
    expect(baseNeeds([prep], [long, plat], WEEK, { availableMin: 60 })[0]!.midweekG).toBe(0);
    const gel = { ...base, storage: { mode: "congelateur" as const, keeps_days: 90, thaw_lead_h: 12 } };
    expect(baseNeeds([prep], [gel, plat], WEEK, { availableMin: 60 })[0]!.midweekG).toBe(0);
  });

  it("boîte bureau d'un plat d'assemblage : la base sert la veille au soir (jour d'utilisation)", () => {
    // Boîtes du jeudi et du samedi, assemblées mercredi et vendredi soir.
    const boxes: Preparation = {
      ...prep, occurrences: 2, preparations: 1, familyFactor: 2,
      meals: [{ date: "2026-12-10", slot: "dejeuner", weight: 1, useDate: "2026-12-09" }, { date: "2026-12-12", slot: "dejeuner", weight: 1, useDate: "2026-12-11" }],
    };
    // Mini-batch : la boîte du jeudi s'assemble mercredi soir → elle reste au batch du dimanche ; celle du samedi (vendredi) y passe.
    expect(baseNeeds([boxes], [base, plat], WEEK, { availableMin: 15 })[0]).toMatchObject({ fridgeG: 450, freezerG: 0, midweekG: 450, midweekDates: ["2026-12-11"] });
    // Sans mini-batch : vendredi = J+5 du batch, encore au frigo sous vide (samedi serait au congélateur).
    expect(baseNeeds([boxes], [base, plat], WEEK)[0]).toMatchObject({ fridgeG: 900, freezerG: 0 });
    // Frigo 3 j : la portion utilisée vendredi sort du congélateur jeudi soir (clé = jour d'utilisation).
    const court = { ...base, storage: { mode: "frigo" as const, keeps_days: 3, thaw_lead_h: 0 } };
    expect(baseNeeds([boxes], [court, plat], WEEK)[0]).toMatchObject({ fridgeG: 450, freezerG: 450, frozenByDate: { "2026-12-11": 450 } });
    // Boîte du lundi assemblée dimanche pendant le batch : jamais congelée, même pour une base « congélateur ».
    const monday: Preparation = { ...prep, occurrences: 1, preparations: 1, familyFactor: 1, meals: [{ date: "2026-12-07", slot: "dejeuner", weight: 1, useDate: "2026-12-06" }] };
    const gel = { ...base, storage: { mode: "congelateur" as const, keeps_days: 90, thaw_lead_h: 12 } };
    expect(baseNeeds([monday], [gel, plat], WEEK)[0]).toMatchObject({ fridgeG: 450, freezerG: 0, frozenDates: [] });
  });

  it("batch et courses : dimanche la part lundi–mercredi, mercredi le reste ; courses pour la semaine entière", () => {
    const needs = baseNeeds([prep], [base, plat], WEEK, { availableMin: 15 });
    const plan = scheduleBatch({ preparations: [prep], starchCookedG: new Map(), bases: needs, midweekDate: "2026-12-09" });
    const labels = plan.phases.flatMap((ph) => ph.tasks.map((t) => t.label));
    expect(labels).toContain("Poulet rôti nature (base) — 450 g cuits jusqu'à mercredi (la suite au mini-batch)");
    const dish = plan.dishes!.find((d) => d.slug === "base-poulet-roti-nature")!;
    expect(dish).toMatchObject({ base: { cookedG: 450, fridgeG: 450, freezerG: 0, midweekG: 900, midweekDates: ["2026-12-10", "2026-12-12"] } });
    expect(dish.ingredients).toEqual([{ name: "filets de poulet", unit: "g", scope: "famille", quantity: 600 }]);
    expect(plan.midweek).toEqual({
      date: "2026-12-09", activeMin: 5,
      items: [{
        slug: "base-poulet-roti-nature", title: "Poulet rôti nature (base)", cookedG: 900, dates: ["2026-12-10", "2026-12-12"], byDate: { "2026-12-10": 450, "2026-12-12": 450 },
        activeMin: 5, autonomousMin: 35,
        appliance: "four_180", protein: true, vacuum: true, ingredients: [{ name: "filets de poulet", unit: "g", scope: "famille", quantity: 1200 }],
      }],
    });
    const items = buildShoppingList({ preparations: [prep], starchCookedG: new Map(), bases: needs }).flatMap((g) => g.items);
    expect(items.find((i) => i.name === "filets de poulet")).toMatchObject({ quantity: 1800, sources: ["Base : Poulet rôti nature (base) (1,35 kg cuits, dont 900 g au mini-batch de mercredi)"] });
    // Base entièrement au mini-batch : rien dimanche.
    const thuOnly: Preparation = { ...prep, occurrences: 1, preparations: 1, familyFactor: 1, meals: [{ date: "2026-12-10", slot: "diner", weight: 1 }] };
    const p2 = scheduleBatch({ preparations: [thuOnly], starchCookedG: new Map(), bases: baseNeeds([thuOnly], [base, plat], WEEK, { availableMin: 15 }), midweekDate: "2026-12-09" });
    expect(p2.phases.flatMap((ph) => ph.tasks).some((t) => t.recipeSlug === "base-poulet-roti-nature")).toBe(false);
    expect(p2.midweek?.items.map((i) => i.cookedG)).toEqual([450]);
  });

  it("le mercredi se déroule comme un batch : ses cuissons, puis un sachet par jour", () => {
    const { midweek } = scheduleBatch({ preparations: [prep], starchCookedG: new Map(), bases: baseNeeds([prep], [base, plat], WEEK, { availableMin: 15 }), midweekDate: "2026-12-09" });
    const plan = midweekPlan(midweek!, new Map([[base.slug, base]]));
    const tasks = plan.phases.flatMap((ph) => ph.tasks);
    expect(tasks.map((t) => [t.kind, t.recipeSlug])).toEqual([["cuisson", base.slug], ["assemblage", base.slug]]);
    expect(plan.dishes!.map((d) => d.ingredients)).toEqual([[{ name: "filets de poulet", unit: "g", scope: "famille", quantity: 1200 }]]);
    expect(plan.dishes![0]!.boxes).toEqual([{ label: "Pour jeudi", amount: "450 g", day: "jeudi", freezer: false }, { label: "Pour samedi", amount: "le reste", day: "samedi", freezer: false }]);
    // Fiche supprimée depuis : rien à cuire, rien ne casse.
    expect(midweekPlan(midweek!, new Map()).phases.flatMap((ph) => ph.tasks)).toEqual([]);
  });

  it("fournées : une base au-delà d'une fournée (+25 % tolérés) demande une cuisson de plus, au batch comme au mini-batch", () => {
    expect([900, 1125, 1126, 2250, 2251].map((g) => cookingRounds(base, g))).toEqual([1, 1, 2, 2, 3]);
    expect(cookingRounds({ base_yield_g: null }, 5000)).toBe(1);
    // Batch : 1350 g de poulet pour une plaque de 900 g → une 2e cuisson planifiée (même travail, même durée).
    const plan = scheduleBatch({ preparations: [prep], starchCookedG: new Map(), bases: baseNeeds([prep], [base, plat], WEEK) });
    const tasks = plan.phases.flatMap((ph) => ph.tasks).filter((t) => t.recipeSlug === base.slug);
    expect(tasks.map((t) => t.label).filter((l) => /cuisson \(quantité au-delà d'une fournée\)/.test(l))).toHaveLength(1);
    // Mini-batch : 1800 g = 2 fournées → 2 × 5 min de travail, 2 × 35 min de cuisson ; refusé si le soir ne suffit pas.
    const four: Preparation = { ...prep, occurrences: 4, preparations: 4, familyFactor: 4, meals: ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"].map((date) => ({ date, slot: "diner" as const, weight: 1 })) };
    expect(baseNeeds([four], [base, plat], WEEK, { availableMin: 9 })[0]!.midweekG).toBeLessThan(1800);
    const needs = baseNeeds([four], [base, plat], WEEK, { availableMin: 10 });
    expect(needs[0]).toMatchObject({ midweekG: 1800 });
    expect(scheduleBatch({ preparations: [four], starchCookedG: new Map(), bases: needs, midweekDate: "2026-12-09" }).midweek).toMatchObject({
      activeMin: 10, items: [{ cookedG: 1800, activeMin: 10, autonomousMin: 70, rounds: 2 }],
    });
  });
});
