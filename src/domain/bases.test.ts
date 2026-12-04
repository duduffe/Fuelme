import { describe, expect, it } from "vitest";
import { baseChangeIssues, baseReferenceIssues, catalogEntry, dependentsOf } from "./bases";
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
