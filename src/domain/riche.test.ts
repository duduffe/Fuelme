import { describe, expect, it } from "vitest";
import { containsCookedMeat, hardEffortsOf, isVo2max, keepDays, mealWindows, raceIssues, richeProfile, type RicheRecipe } from "./riche";

const r = (p: Partial<RicheRecipe> & Pick<RicheRecipe, "slug">): RicheRecipe => ({ title: p.slug, protein_main: "poulet", ...p });

describe("conservation (Riché) : viande cuite 72 h au frigo, 5 j sous vide", () => {
  it("plafonne la fiche pour la viande et les produits de la mer, pas le congélateur ni le reste", () => {
    expect(keepDays({ protein_main: "jambon", storage: { mode: "frigo", keeps_days: 4, thaw_lead_h: 0 } })).toBe(3);
    expect(keepDays({ protein_main: "porc", storage: { mode: "sous_vide", keeps_days: 7, thaw_lead_h: 0 } })).toBe(5);
    expect(keepDays({ protein_main: "boeuf", storage: { mode: "congelateur", keeps_days: 60, thaw_lead_h: 12 } })).toBe(60);
    expect(keepDays({ protein_main: "crevettes", storage: { mode: "frigo", keeps_days: 2, thaw_lead_h: 0 } })).toBe(2);
    expect(keepDays({ protein_main: "skyr", storage: { mode: "frigo", keeps_days: 5, thaw_lead_h: 0 } })).toBe(5);
    expect(keepDays({ protein_main: "poulet", storage: null })).toBeNull();
  });
  it("une base protéine compte comme de la viande, une base de légumes non", () => {
    expect(containsCookedMeat({ protein_main: "mixte", kind: "base", base_type: "proteine" })).toBe(true);
    expect(containsCookedMeat({ protein_main: "mixte", kind: "base", base_type: "legume" })).toBe(false);
  });
});

describe("profil digestif d'une recette", () => {
  it("digestion douce par défaut ; standard pour crudités, wok, viande rouge, fromage à pâte dure", () => {
    expect(richeProfile(r({ slug: "dinde-vapeur", title: "Dinde et carottes vapeur fondantes" }))).toMatchObject({ digestion: "douce", reasons: [] });
    expect(richeProfile(r({ slug: "wraps", title: "Wraps poulet crudités" })).reasons).toContain("crudités");
    expect(richeProfile(r({ slug: "saute", appliance: "wok_inox" })).reasons).toEqual(["légumes croquants (wok)"]);
    expect(richeProfile(r({ slug: "bourguignon", protein_main: "boeuf" }))).toMatchObject({ digestion: "standard", redMeat: true });
    expect(richeProfile(r({ slug: "gratin", ingredients: [{ name: "Comté râpé" }] })).reasons).toEqual(["fromage à pâte dure"]);
    // Ingrédients achetés crus mais cuits dans le plat, jambon cru, huile crue : pas des crudités.
    expect(richeProfile(r({ slug: "x", ingredients: [{ name: "crevettes crues décortiquées" }, { name: "jambon cru" }, { name: "huile de colza crue" }] })).digestion).toBe("douce");
  });
  it("choix de la fiche prioritaire ; un plat d'assemblage hérite de ses bases", () => {
    expect(richeProfile(r({ slug: "saute", appliance: "wok_inox", digestion: "douce" }))).toMatchObject({ digestion: "douce", digestionSet: true, reasons: [] });
    const wok = r({ slug: "base-legumes-wok", title: "Légumes wok croquants", kind: "base", appliance: "wok_inox", protein_main: "mixte" });
    const vapeur = r({ slug: "base-legumes-vapeur", title: "Légumes vapeur fondants", kind: "base", protein_main: "mixte" });
    const bases = new Map([[wok.slug, wok], [vapeur.slug, vapeur]]);
    const plat = (b: string) => r({ slug: "assemblage", appliance: "poele_fonte", ingredients: [{ name: "légumes", base: b }] });
    expect(richeProfile(plat(wok.slug), bases)).toMatchObject({ digestion: "standard", reasons: ["base « Légumes wok croquants »"] });
    expect(richeProfile(plat(vapeur.slug), bases).digestion).toBe("douce");
    // Sauce réduite au wok : pas de légumes croquants.
    expect(richeProfile(r({ slug: "teriyaki", kind: "base", base_type: "sauce", appliance: "wok_inox", protein_main: "mixte" })).digestion).toBe("douce");
  });
  it("composition avant une compétition : gluten, caséine de vache, pommes de terre (ingrédients et féculent Lego)", () => {
    const pdj = richeProfile(r({ slug: "porridge", protein_main: "skyr", ingredients: [{ name: "flocons d'avoine" }] }));
    expect(raceIssues(pdj)).toEqual(["gluten", "caséine (lait de vache)"]);
    const lego = (s: "pates_semi_completes" | "pomme_de_terre" | "riz_basmati") => richeProfile(r({ slug: "plat", lego: { starch_options: [s], instructions: "" } }));
    expect(raceIssues(lego("pates_semi_completes"))).toEqual(["gluten"]);
    expect(raceIssues(lego("pomme_de_terre"))).toEqual(["pommes de terre"]);
    expect(raceIssues(lego("riz_basmati"))).toEqual([]);
    // Exceptions : patate douce, farine de riz, fromage de chèvre.
    expect(raceIssues(richeProfile(r({ slug: "x", ingredients: [{ name: "patate douce" }, { name: "farine de riz" }, { name: "fromage de chèvre frais" }] })))).toEqual([]);
  });
});

describe("séances dures et fenêtres", () => {
  it("VO2max d'après le titre ou la description, négations neutralisées", () => {
    expect(isVo2max({ title: "Vélo — 5×4 min VO2max" })).toBe(true);
    expect(isVo2max({ title: "Course", description: "Fractionné VMA 10×400" })).toBe(true);
    expect(isVo2max({ title: "Endurance sans VO2" })).toBe(false);
    expect(isVo2max({ title: "Sortie longue Z2" })).toBe(false);
  });
  it("24 h avant une séance dure → digestion douce ; 48 h avant une compétition → sans gluten / caséine / pommes de terre", () => {
    const meals = [
      { date: "2026-12-08", slot: "dejeuner" as const, time: "12:30" as const },
      { date: "2026-12-08", slot: "diner" as const, time: "20:00" as const },
      { date: "2026-12-09", slot: "dejeuner" as const, time: "12:30" as const },
      { date: "2026-12-09", slot: "diner" as const, time: "20:00" as const },
    ];
    const w = mealWindows(meals, [{ date: "2026-12-09", start: "18:00", title: "VO2max vélo", kind: "dure" }]);
    expect(w.get("2026-12-08#dejeuner")).toBeUndefined(); // 29 h 30 avant
    expect(w.get("2026-12-08#diner")).toEqual({ preEffort: "VO2max vélo" });
    expect(w.get("2026-12-09#dejeuner")).toEqual({ preEffort: "VO2max vélo" });
    expect(w.get("2026-12-09#diner")).toBeUndefined(); // après la séance
    const race = mealWindows(meals, [{ date: "2026-12-10", start: "09:00", title: "Triathlon", kind: "course" }]);
    expect(race.get("2026-12-08#dejeuner")).toEqual({ raceSoon: "Triathlon" });
    expect(race.get("2026-12-09#dejeuner")).toEqual({ preEffort: "Triathlon", raceSoon: "Triathlon" });
  });
});

describe("fiche recette : conservation plafonnée signalée", () => {
  it("frigo 4 j avec du jambon → avertissement « ≤ 72 h »", async () => {
    const { lintRecipe } = await import("./recipe.lint");
    const { RecipeSchema } = await import("./recipe.schema");
    const r = RecipeSchema.parse({
      slug: "bouchees-test", title: "Bouchées jambon", slots: ["collation"], allowed_colors: ["vert"], protein_main: "jambon", appliance: "four_180",
      oven_temp_c: 180, prep_active_min: 10, temps_cuisson_autonome_min: 20, batch_cooking: true,
      ingredients: [{ name: "jambon", quantity: 100, unit: "g", store: "gms", scope: "famille" }],
      macros_athlete: { protein_g: 20, carbs_g: 10, fat_g: 5 }, storage: { mode: "frigo", keeps_days: 4, thaw_lead_h: 0 },
    });
    expect(lintRecipe(r).map((w) => w.message)).toContain("Cadre Riché : viande cuite ≤ 72 h au frigo → servie jusqu'à J+3 après le batch, au-delà congélateur");
  });
});

describe("efforts durs d'un jour", () => {
  it("compétition, VO2max, grosse séance du Jour Rouge ; ni musculation ni séance zappée", () => {
    const s = (title: string, start: "07:00" | "12:00" | "18:00", category = "cardio", isRace = false) => ({ category, start, workout: { title, isRace } });
    const efforts = hardEffortsOf("2026-12-09", [s("Muscu", "07:00", "strength"), s("VO2 5x4", "12:00"), s("VO2 zappée", "18:00", "skipped")], { start: "18:00", title: "Sortie longue" });
    expect(efforts.map((e) => [e.start, e.kind])).toEqual([["12:00", "dure"], ["18:00", "dure"]]);
    expect(hardEffortsOf("2026-12-13", [s("Triathlon M", "07:00", "cardio", true)], { start: "07:00", title: "Triathlon M" })).toEqual([
      { date: "2026-12-13", start: "07:00", title: "Triathlon M", kind: "course" },
    ]);
  });
  it("approche de compétition (48 h) pour les courses A seulement ; B et C = séance dure ; priorité inconnue = A", () => {
    const race = (raceCategory: "A" | "B" | "C" | null) => [{ category: "cardio", start: "09:00" as const, workout: { title: "10 km", isRace: true, raceCategory } }];
    expect(hardEffortsOf("2026-12-13", race("A"), null)[0]!.kind).toBe("course");
    expect(hardEffortsOf("2026-12-13", race("B"), null)[0]!.kind).toBe("dure");
    expect(hardEffortsOf("2026-12-13", race("C"), null)[0]!.kind).toBe("dure");
    expect(hardEffortsOf("2026-12-13", race(null), null)[0]!.kind).toBe("course");
  });
});
