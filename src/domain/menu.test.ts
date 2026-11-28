import { describe, expect, it } from "vitest";
import { generateWeekMenu, menuUsages, rankCandidates, swapPick, type MenuDay, type MenuRecipe } from "./menu";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

const WEEK = "2026-12-07"; // lundi
let nextId = 1;
const recipe = (p: Partial<MenuRecipe> & Pick<MenuRecipe, "slug">): MenuRecipe => ({
  id: nextId++, title: p.slug, slots: ["diner", "dejeuner"], allowed_colors: ["vert", "jaune", "rouge"],
  office_friendly: true, is_sos: false, protein_main: "poulet", ...p,
});
const colors = (c: DayColor, dinner: DayColor = c): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: dinner });
const week = (over: Partial<MenuDay>[] = []): MenuDay[] =>
  Array.from({ length: 7 }, (_, i) => ({ date: addDays(WEEK, i), isOffice: i < 5, colors: colors("vert"), ...over[i] }));

const titles = (menu: ReturnType<typeof generateWeekMenu>, byId: Map<number, MenuRecipe>, slot: MealSlot) =>
  Object.keys(menu).sort().map((d) => { const id = menu[d]![slot].recipeId; return id === null ? null : byId.get(id)!.slug; });

describe("générateur de menu hebdomadaire", () => {
  const catalog = [
    recipe({ slug: "boeuf-wok", protein_main: "boeuf" }),
    recipe({ slug: "poulet-airfry", protein_main: "poulet" }),
    recipe({ slug: "porc-basse-temp", protein_main: "porc" }),
    recipe({ slug: "crevettes-wok", protein_main: "crevettes" }),
    recipe({ slug: "dinde-papillote", protein_main: "dinde" }),
    recipe({ slug: "moules-mcc", protein_main: "moules", office_friendly: false }),
    recipe({ slug: "jambon-bowl", protein_main: "jambon" }),
    recipe({ slug: "boeuf-doufeu", protein_main: "boeuf", allowed_colors: ["rouge"], office_friendly: false }),
    recipe({ slug: "skyr-bowl", slots: ["petit_dejeuner"], protein_main: "skyr" }),
    recipe({ slug: "muffins", slots: ["collation"], protein_main: "jambon" }),
    recipe({ slug: "sos", is_sos: true }),
  ];
  const byId = new Map(catalog.map((r) => [r.id, r]));

  it("déterministe : même entrée → même menu", () => {
    const a = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [] });
    const b = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [] });
    expect(a).toEqual(b);
  });

  it("respecte la couleur du jour (la recette « rouge seulement » n'apparaît qu'un jour Rouge)", () => {
    const days = week([{}, {}, { colors: colors("vert", "rouge") }]);
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: catalog, history: [] });
    const diners = titles(menu, byId, "diner");
    diners.forEach((slug, i) => { if (slug === "boeuf-doufeu") expect(i).toBe(2); });
    expect(titles(menu, byId, "dejeuner")).not.toContain("boeuf-doufeu");
  });

  it("jour de Bureau : boîte bureau obligatoire pour petit-déj, déjeuner, collation", () => {
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [] });
    const lunches = titles(menu, byId, "dejeuner");
    for (let i = 0; i < 5; i++) expect(byId.get(catalog.find((r) => r.slug === lunches[i])!.id)!.office_friendly).toBe(true);
  });

  it("jamais de fiche SOS, et créneau vide si aucune recette compatible", () => {
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog.filter((r) => r.slug !== "skyr-bowl"), history: [] });
    expect(Object.values(menu).every((d) => d.petit_dejeuner.recipeId === null)).toBe(true);
    expect(menuUsages(menu).some((u) => byId.get(u.recipeId)?.is_sos)).toBe(false);
  });

  it("alternance des protéines sur les repas principaux successifs", () => {
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [] });
    const families = Object.keys(menu).sort().flatMap((d) => (["dejeuner", "diner"] as const).map((s) => byId.get(menu[d]![s].recipeId!)!.protein_main));
    const fam = (p: string) => ({ poulet: "volaille", dinde: "volaille", boeuf: "viande_rouge", porc: "porc", jambon: "porc", crevettes: "mer", moules: "mer" })[p];
    for (let i = 1; i < families.length; i++) {
      const relaxed = Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]).some((p) => p.relaxed.includes("alternance_proteines"));
      if (!relaxed) expect(fam(families[i]!)).not.toBe(fam(families[i - 1]!));
    }
  });

  it("anti-répétition 14 jours : une recette servie la semaine dernière passe après les autres", () => {
    const history = [{ date: addDays(WEEK, -3), slot: "diner" as const, recipeId: catalog[0]!.id }];
    const ranked = rankCandidates({ recipes: catalog, day: week()[0]!, slot: "diner", usages: history, seed: WEEK });
    expect(ranked.at(-1)?.recipe.slug).toBe("boeuf-wok");
    expect(ranked.at(-1)?.relaxed).toContain("anti_repetition_14j");
    // Servie il y a 14 jours ou plus : plus de pénalité.
    const old = [{ date: addDays(WEEK, -14), slot: "diner" as const, recipeId: catalog[0]!.id }];
    expect(rankCandidates({ recipes: catalog, day: week()[0]!, slot: "diner", usages: old, seed: WEEK })
      .find((c) => c.recipe.slug === "boeuf-wok")?.relaxed).not.toContain("anti_repetition_14j");
  });

  it("catalogue trop petit : relâche d'abord l'anti-répétition, puis l'alternance (jamais la couleur)", () => {
    const tiny = [recipe({ slug: "a", protein_main: "poulet" }), recipe({ slug: "b", protein_main: "boeuf" })];
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: tiny, history: [] });
    const picks = Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]);
    expect(picks.every((p) => p.recipeId !== null)).toBe(true);
    expect(picks.some((p) => p.relaxed.includes("anti_repetition_14j"))).toBe(true);
    // Deux familles qui alternent : l'alternance reste respectée.
    expect(picks.some((p) => p.relaxed.includes("alternance_proteines"))).toBe(false);
  });

  it("« Changer » : passe au candidat suivant, circulairement, sans toucher au reste", () => {
    const days = week();
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: catalog, history: [] });
    const date = addDays(WEEK, 2);
    const seen = new Set<number | null>();
    let m = menu;
    for (let i = 0; i < 20; i++) {
      m = swapPick({ menu: m, weekStart: WEEK, days, recipes: catalog, history: [], date, slot: "diner" });
      seen.add(m[date]!.diner.recipeId);
      for (const s of ["petit_dejeuner", "dejeuner", "collation", "diner"] as const)
        expect(m[addDays(WEEK, 3)]![s].recipeId).toBe(menu[addDays(WEEK, 3)]![s].recipeId);
    }
    const eligible = catalog.filter((r) => !r.is_sos && r.slots.includes("diner") && r.allowed_colors.includes("vert"));
    expect(seen.size).toBe(eligible.length);
  });

  it("menus fixés conservés lors d'une régénération", () => {
    const fixedId = catalog.find((r) => r.slug === "moules-mcc")!.id;
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [], fixed: { [addDays(WEEK, 5)]: { diner: fixedId } } });
    expect(menu[addDays(WEEK, 5)]!.diner.recipeId).toBe(fixedId);
  });

  it("« Changer » vers une recette déjà prévue plus tard dans la semaine : badges recalculés des deux côtés", () => {
    const small = [
      recipe({ slug: "p1", protein_main: "poulet" }), recipe({ slug: "b1", protein_main: "boeuf" }),
      recipe({ slug: "c1", protein_main: "crevettes" }), recipe({ slug: "o1", protein_main: "porc" }),
    ];
    const days = week().slice(0, 3);
    let menu = generateWeekMenu({ weekStart: WEEK, days, recipes: small, history: [] });
    const target = menu[addDays(WEEK, 2)]!.dejeuner.recipeId;
    for (let i = 0; i < 4 && menu[WEEK]!.dejeuner.recipeId !== target; i++)
      menu = swapPick({ menu, weekStart: WEEK, days, recipes: small, history: [], date: WEEK, slot: "dejeuner" });
    expect(menu[WEEK]!.dejeuner.recipeId).toBe(target);
    expect(menu[WEEK]!.dejeuner.relaxed).toContain("anti_repetition_14j");
    expect(menu[addDays(WEEK, 2)]!.dejeuner.relaxed).toContain("anti_repetition_14j");
  });

  it("le classement tient compte des usages postérieurs (évite une recette prévue mercredi pour lundi)", () => {
    const usages = [{ date: addDays(WEEK, 2), slot: "diner" as const, recipeId: catalog[1]!.id }];
    const ranked = rankCandidates({ recipes: catalog, day: week()[0]!, slot: "diner", usages, seed: WEEK });
    expect(ranked.find((c) => c.recipe.id === catalog[1]!.id)?.relaxed).toContain("anti_repetition_14j");
  });
});
