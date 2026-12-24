import { describe, expect, it } from "vitest";
import { candidatesFor, catalogSize, dinnerReadyMin, DINNER_FINISH_MIN, choosePick, emptySlots, eveningWorkMin, generateWeekMenu, isAssembly, mealBlocked, weekBatchLoad, eveningOverflow, overRepeatedSlots, hardCandidates, isTurkey, TURKEY_WEEK_MAX, isRiceMeal, RICE_WEEK_MAX, MAIN_DISH_WEEK_MAX, weekUseCap, keptManualPicks, menuUsages, rankCandidates, swapPick, type MenuDay, type MenuRecipe } from "./menu";
import { batchFits, batchLoad } from "./batch";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

const WEEK = "2026-12-07"; // lundi
let nextId = 1;
const recipe = (p: Partial<MenuRecipe> & Pick<MenuRecipe, "slug">): MenuRecipe => ({
  id: nextId++, title: p.slug, slots: ["diner", "dejeuner"], allowed_colors: ["vert", "jaune", "rouge"],
  office_friendly: true, is_sos: false, protein_main: "poulet", egg_status: "aucun", macros_athlete: { fat_g: 10 },
  yield_athlete_meals: 1, ...p,
});
const colors = (c: DayColor, dinner: DayColor = c): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: dinner });
const week = (over: Partial<MenuDay>[] = []): MenuDay[] =>
  Array.from({ length: 7 }, (_, i) => ({ date: addDays(WEEK, i), isOffice: i < 5, colors: colors("vert"), ...over[i] }));

const titles = (menu: ReturnType<typeof generateWeekMenu>, byId: Map<number, MenuRecipe>, slot: MealSlot) =>
  Object.keys(menu).sort().map((d) => { const id = menu[d]![slot].recipeId; return id === null ? null : byId.get(id)!.slug; });

describe("bases du batch", () => {
  it("une base n'est jamais proposée seule sur un créneau", () => {
    const b = recipe({ slug: "base-poulet", kind: "base" });
    expect(hardCandidates([b, recipe({ slug: "plat" })], { date: WEEK, isOffice: false, colors: colors("vert") }, "diner").map((r) => r.slug)).toEqual(["plat"]);
  });
});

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
    // Assez de plats pour remplir une semaine sans répéter (une préparation par plat et par semaine).
    ...(["poulet", "boeuf", "porc", "crevettes", "dinde", "jambon", "poulet", "boeuf", "porc", "crevettes", "dinde", "jambon", "poulet", "boeuf"] as const).map((p, i) =>
      recipe({ slug: `plat-${i}`, protein_main: p })),
    ...Array.from({ length: 6 }, (_, i) => recipe({ slug: `pdj-${i}`, slots: ["petit_dejeuner"], protein_main: "skyr" })),
    ...Array.from({ length: 6 }, (_, i) => recipe({ slug: `snack-${i}`, slots: ["collation"], protein_main: "skyr" })),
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
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog.filter((r) => !r.slots.includes("petit_dejeuner")), history: [] });
    expect(Object.values(menu).every((d) => d.petit_dejeuner.recipeId === null)).toBe(true);
    expect(menuUsages(menu).some((u) => byId.get(u.recipeId)?.is_sos)).toBe(false);
  });

  it("alternance des protéines sur les repas principaux successifs", () => {
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [] });
    const ids = Object.keys(menu).sort().flatMap((d) => (["dejeuner", "diner"] as const).map((s) => menu[d]![s].recipeId!));
    const fam = (p: string) => ({ poulet: "volaille", dinde: "volaille", boeuf: "viande_rouge", porc: "porc", jambon: "porc", crevettes: "mer", moules: "mer" })[p];
    const relaxed = Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]).some((p) => p.relaxed.includes("alternance_proteines"));
    for (let i = 1; i < ids.length; i++) {
      // Reste du batch (dîner J → déjeuner J+1, même recette) : voulu, hors alternance.
      if (ids[i] === ids[i - 1]) continue;
      if (!relaxed) expect(fam(byId.get(ids[i]!)!.protein_main)).not.toBe(fam(byId.get(ids[i - 1]!)!.protein_main));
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

  it("catalogue trop petit : créneaux vides plutôt que de répéter (jamais la couleur ni le bureau relâchés)", () => {
    const tiny = [recipe({ slug: "a", protein_main: "poulet" }), recipe({ slug: "b", protein_main: "boeuf" })];
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: tiny, history: [] });
    const picks = Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]);
    expect(picks.filter((p) => p.recipeId !== null)).toHaveLength(2);
    // D'une semaine à l'autre, l'anti-répétition 14 j reste une préférence : relâchée si besoin.
    const next = generateWeekMenu({ weekStart: addDays(WEEK, 7), days: week().map((d) => ({ ...d, date: addDays(d.date, 7) })), recipes: tiny, history: menuUsages(menu) });
    const picks2 = Object.values(next).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId !== null);
    expect(picks2).toHaveLength(2);
    expect(picks2.every((p) => p.relaxed.includes("anti_repetition_14j"))).toBe(true);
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
    // Le cycle ne propose que des plats encore libres cette semaine (une préparation par plat), jamais
    // le plat du déjeuner de ce jour-là.
    const usedElsewhere = new Set(menuUsages(menu).filter((u) => !(u.date === date && u.slot === "diner")).map((u) => u.recipeId));
    const eligible = catalog.filter((r) => !r.is_sos && r.slots.includes("diner") && r.allowed_colors.includes("vert") && !usedElsewhere.has(r.id));
    expect([...seen].every((id) => id === menu[date]!.diner.recipeId || eligible.some((r) => r.id === id))).toBe(true);
    expect(seen.size).toBe(eligible.length);
  });

  it("menus fixés conservés lors d'une régénération", () => {
    const fixedId = catalog.find((r) => r.slug === "moules-mcc")!.id;
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: catalog, history: [], fixed: { [addDays(WEEK, 5)]: { diner: fixedId } } });
    expect(menu[addDays(WEEK, 5)]!.diner.recipeId).toBe(fixedId);
  });

  it("« Changer » ne propose jamais une recette déjà prévue plus tard dans la semaine (une préparation par plat)", () => {
    const small = [
      recipe({ slug: "p1", protein_main: "poulet" }), recipe({ slug: "b1", protein_main: "boeuf" }),
      recipe({ slug: "c1", protein_main: "crevettes" }), recipe({ slug: "o1", protein_main: "porc" }),
      recipe({ slug: "d1", protein_main: "dinde" }), recipe({ slug: "j1", protein_main: "jambon" }),
      recipe({ slug: "p2", protein_main: "poulet" }), recipe({ slug: "b2", protein_main: "boeuf" }),
    ];
    const days = week().slice(0, 3);
    let menu = generateWeekMenu({ weekStart: WEEK, days, recipes: small, history: [] });
    const later = menu[addDays(WEEK, 2)]!.dejeuner.recipeId;
    for (let i = 0; i < 6; i++) {
      menu = swapPick({ menu, weekStart: WEEK, days, recipes: small, history: [], date: WEEK, slot: "dejeuner" });
      expect(menu[WEEK]!.dejeuner.recipeId).not.toBe(later);
    }
  });

  it("le classement tient compte des usages postérieurs (évite une recette prévue mercredi pour lundi)", () => {
    const usages = [{ date: addDays(WEEK, 2), slot: "diner" as const, recipeId: catalog[1]!.id }];
    const ranked = rankCandidates({ recipes: catalog, day: week()[0]!, slot: "diner", usages, seed: WEEK });
    // Déjà cuisinée cette semaine (mercredi) : exclue lundi.
    expect(ranked.find((c) => c.recipe.id === catalog[1]!.id)).toBeUndefined();
    // Prévue la semaine suivante : seulement repoussée (préférence anti-répétition 14 j).
    const nextWeek = [{ date: addDays(WEEK, 9), slot: "diner" as const, recipeId: catalog[1]!.id }];
    expect(rankCandidates({ recipes: catalog, day: week()[6]!, slot: "diner", usages: nextWeek, seed: WEEK })
      .find((c) => c.recipe.id === catalog[1]!.id)?.relaxed).toContain("anti_repetition_14j");
  });

  it("verrou allergie : en présence du conjoint, jamais de recette « contient des œufs » ; sans lui, autorisée", () => {
    const omelette = recipe({ slug: "omelette", slots: ["diner", "dejeuner"], protein_main: "oeuf", egg_status: "athlete_seule" });
    const sansOeuf = recipe({ slug: "poulet", slots: ["diner"], protein_main: "poulet" });
    const day = { ...week()[0]!, partnerPresent: { diner: true, dejeuner: false } };
    expect(hardCandidates([omelette, sansOeuf], day, "diner").map((r) => r.slug)).toEqual(["poulet"]);
    expect(hardCandidates([omelette, sansOeuf], day, "dejeuner").map((r) => r.slug)).toEqual(["omelette"]);
    const menu = generateWeekMenu({ weekStart: WEEK, days: week().map((d) => ({ ...d, partnerPresent: { diner: true } })), recipes: [omelette, sansOeuf], history: [] });
    expect(Object.values(menu).every((d) => d.diner.recipeId !== omelette.id)).toBe(true);
    expect(Object.values(menu).some((d) => d.diner.recipeId === sansOeuf.id)).toBe(true);
    // « Changer » ne propose jamais l'omelette au dîner partagé.
    let m = menu;
    for (let i = 0; i < 4; i++) {
      m = swapPick({ menu: m, weekStart: WEEK, days: week().map((d) => ({ ...d, partnerPresent: { diner: true } })), recipes: [omelette, sansOeuf], history: [], date: WEEK, slot: "diner" });
      expect(m[WEEK]!.diner.recipeId).toBe(sansOeuf.id);
    }
  });

  it("quiche et clafoutis cuits au four (contiennent des œufs) : jamais sur un repas partagé, même seuls candidats", () => {
    const quiche = recipe({ slug: "quiche", slots: ["diner"], protein_main: "jambon", egg_status: "athlete_seule" });
    const clafoutis = recipe({ slug: "clafoutis", slots: ["diner"], protein_main: "mixte", egg_status: "athlete_seule" });
    const days = week().map((d) => ({ ...d, partnerPresent: { diner: true } }));
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: [quiche, clafoutis], history: [] });
    expect(Object.values(menu).every((d) => d.diner.recipeId === null)).toBe(true);
    expect(swapPick({ menu, weekStart: WEEK, days, recipes: [quiche, clafoutis], history: [], date: WEEK, slot: "diner" })[WEEK]!.diner.recipeId).toBeNull();
    const absent = week().map((d) => ({ ...d, partnerPresent: { diner: false } }));
    expect(generateWeekMenu({ weekStart: WEEK, days: absent, recipes: [quiche, clafoutis], history: [] })[WEEK]!.diner.recipeId).not.toBeNull();
  });

  it("le poisson se mange à quatre : jamais sur un repas où le conjoint est absent, même seul candidat", () => {
    const colin = recipe({ slug: "colin", slots: ["diner", "dejeuner"], protein_main: "poisson" });
    const poulet = recipe({ slug: "poulet", slots: ["diner", "dejeuner"], protein_main: "poulet" });
    const day = { ...week()[0]!, partnerPresent: { diner: true, dejeuner: false } };
    expect(hardCandidates([colin, poulet], day, "diner").map((r) => r.slug)).toEqual(["colin", "poulet"]);
    expect(hardCandidates([colin, poulet], day, "dejeuner").map((r) => r.slug)).toEqual(["poulet"]);
    const absent = week().map((d) => ({ ...d, partnerPresent: { diner: false, dejeuner: false } }));
    const menu = generateWeekMenu({ weekStart: WEEK, days: absent, recipes: [colin], history: [] });
    expect(Object.values(menu).every((d) => d.diner.recipeId === null && d.dejeuner.recipeId === null)).toBe(true);
    expect(swapPick({ menu, weekStart: WEEK, days: absent, recipes: [colin], history: [], date: WEEK, slot: "diner" })[WEEK]!.diner.recipeId).toBeNull();
  });

  it("dinde : au plus 2 repas principaux par semaine, le 3e est signalé (titre « de dinde » compris)", () => {
    const chili = recipe({ slug: "chili", title: "Chili doux de dinde aux haricots rouges", slots: ["diner", "dejeuner"], protein_main: "mixte" });
    const roti = recipe({ slug: "roti", title: "Rôti de dinde", slots: ["diner", "dejeuner"], protein_main: "dinde" });
    const poulet = recipe({ slug: "poulet", title: "Poulet rôti", slots: ["diner", "dejeuner"], protein_main: "poulet" });
    expect(isTurkey(chili) && isTurkey(roti) && !isTurkey(poulet)).toBe(true);
    const menu = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: [chili, roti], history: [] });
    const turkey = Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId !== null);
    expect(turkey.filter((p) => p.relaxed.includes("dinde_2x")).length).toBe(turkey.length - TURKEY_WEEK_MAX);
  });

  it("riz : au plus 3 repas principaux par semaine, le 4e est signalé ; un autre féculent passe devant quand il existe", () => {
    const lego = (s: "riz_basmati" | "quinoa") => ({ starch_options: [s], instructions: "" });
    const a = recipe({ slug: "poulet-riz", lego: lego("riz_basmati") });
    const b = recipe({ slug: "dinde-riz", protein_main: "dinde", lego: lego("riz_basmati") });
    const inclus = recipe({ slug: "risotto", lego: lego("riz_basmati"), starch_included: true });
    expect(isRiceMeal(a) && !isRiceMeal(inclus) && !isRiceMeal(recipe({ slug: "q", lego: lego("quinoa") }))).toBe(true);
    const more = ["porc", "boeuf", "crevettes", "poulet"].map((x, i) => recipe({ slug: `riz-${i}`, protein_main: x as MenuRecipe["protein_main"], lego: lego("riz_basmati") }));
    const only = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: [a, b, ...more], history: [] });
    const picks = Object.values(only).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId !== null);
    expect(picks.length).toBeGreaterThan(RICE_WEEK_MAX);
    expect(picks.filter((p) => p.relaxed.includes("riz_3x")).length).toBeGreaterThanOrEqual(picks.length - RICE_WEEK_MAX);
    const others = ["porc", "boeuf", "crevettes", "poulet"].map((x, i) => recipe({ slug: `quinoa-${i}`, protein_main: x as MenuRecipe["protein_main"], lego: lego("quinoa"), yield_athlete_meals: 4 }));
    const mixed = generateWeekMenu({ weekStart: WEEK, days: week(), recipes: [a, b, ...others], history: [] });
    const rice = Object.values(mixed).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId === a.id || p.recipeId === b.id);
    expect(rice.length).toBeLessThanOrEqual(RICE_WEEK_MAX);
  });

  it("créneau « lipides allégés » : uniquement des recettes ≤ 12 g de lipides", () => {
    const gras = recipe({ slug: "gras", macros_athlete: { fat_g: 13 } });
    const maigre = recipe({ slug: "maigre", macros_athlete: { fat_g: 12 } });
    const day = { ...week()[0]!, lowFat: { diner: true } };
    expect(hardCandidates([gras, maigre], day, "diner").map((r) => r.slug)).toEqual(["maigre"]);
    expect(hardCandidates([gras, maigre], day, "dejeuner").map((r) => r.slug)).toEqual(["gras", "maigre"]);
  });

  it("deux repas denses (> 14 g) le même jour évités ; badge « Surplus lipides » si inévitable", () => {
    const dense1 = recipe({ slug: "dense1", protein_main: "boeuf", macros_athlete: { fat_g: 20 } });
    const dense2 = recipe({ slug: "dense2", protein_main: "porc", macros_athlete: { fat_g: 18 } });
    const light = recipe({ slug: "light", protein_main: "poulet", macros_athlete: { fat_g: 8 } });
    const light2 = recipe({ slug: "light2", protein_main: "crevettes", macros_athlete: { fat_g: 6 } });
    const days = week().slice(0, 2);
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: [dense1, dense2, light, light2], history: [] });
    for (const d of Object.values(menu)) {
      const fats = [d.dejeuner.recipeId, d.diner.recipeId].map((id) => [dense1, dense2, light, light2].find((r) => r.id === id)!.macros_athlete.fat_g);
      expect(fats.filter((f) => f > 14).length).toBeLessThanOrEqual(1);
    }
    const onlyDense = generateWeekMenu({ weekStart: WEEK, days: days.slice(0, 1), recipes: [dense1, dense2], history: [] });
    expect(onlyDense[WEEK]!.diner.relaxed).toContain("surplus_lipides");
  });

  it("plafond 75 g / jour : un « Changer » qui le dépasse affiche le badge", () => {
    const a = recipe({ slug: "a", slots: ["petit_dejeuner"], protein_main: "skyr", macros_athlete: { fat_g: 14 } });
    const b = recipe({ slug: "b", slots: ["collation"], protein_main: "jambon", macros_athlete: { fat_g: 14 } });
    const lunch = recipe({ slug: "l", slots: ["dejeuner"], protein_main: "poulet", macros_athlete: { fat_g: 14 } });
    const d1 = recipe({ slug: "d1", slots: ["diner"], protein_main: "boeuf", macros_athlete: { fat_g: 10 } });
    const d2 = recipe({ slug: "d2", slots: ["diner"], protein_main: "porc", macros_athlete: { fat_g: 40 } });
    const days = week().slice(0, 1);
    const all = [a, b, lunch, d1, d2];
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: all, history: [] });
    expect(menu[WEEK]!.diner.recipeId).toBe(d1.id); // 52 g < 75 g
    const swapped = swapPick({ menu, weekStart: WEEK, days, recipes: all, history: [], date: WEEK, slot: "diner" });
    expect(swapped[WEEK]!.diner).toMatchObject({ recipeId: d2.id, relaxed: ["surplus_lipides"] }); // 82 g
  });

  it("sans information de présence : conjoint supposé présent au déjeuner et au dîner (verrou actif)", () => {
    const omelette = recipe({ slug: "omelette2", slots: ["diner", "dejeuner", "petit_dejeuner"], protein_main: "oeuf", egg_status: "athlete_seule" });
    const day = week()[5]!; // aucun partnerPresent fourni
    expect(hardCandidates([omelette], day, "diner")).toEqual([]);
    expect(hardCandidates([omelette], day, "dejeuner")).toEqual([]);
    expect(hardCandidates([omelette], day, "petit_dejeuner").map((r) => r.slug)).toEqual(["omelette2"]);
  });
});

describe("choisir un plat précis", () => {
  const poulet = recipe({ slug: "poulet-c", protein_main: "poulet" });
  const quiche = recipe({ slug: "quiche-c", protein_main: "jambon", egg_status: "athlete_seule" });
  const boeuf = recipe({ slug: "boeuf-c", protein_main: "boeuf" });
  const all = [poulet, quiche, boeuf];
  const days = week().map((d) => ({ ...d, partnerPresent: { dejeuner: false, diner: true } }));
  const base = generateWeekMenu({ weekStart: WEEK, days, recipes: all, history: [] });

  it("liste : jamais de recette « Sans conjoint » sur un repas partagé", () => {
    const list = candidatesFor({ menu: base, weekStart: WEEK, day: days[0]!, recipes: all, history: [], slot: "diner" }).map((c) => c.recipe.slug);
    expect(list).not.toContain("quiche-c");
    expect(candidatesFor({ menu: base, weekStart: WEEK, day: days[0]!, recipes: all, history: [], slot: "dejeuner" }).map((c) => c.recipe.slug)).toContain("quiche-c");
  });

  it("choix revalidé : une recette incompatible envoyée à la main est refusée ; sinon marquée manuelle", () => {
    expect(choosePick({ menu: base, day: days[0]!, recipes: all, history: [], slot: "diner", recipeId: quiche.id })).toBeNull();
    const m = choosePick({ menu: base, day: days[0]!, recipes: all, history: [], slot: "dejeuner", recipeId: quiche.id })!;
    expect(m[WEEK]!.dejeuner).toMatchObject({ recipeId: quiche.id, manual: true });
  });

  it("régénération : choix manuel conservé s'il reste compatible, abandonné sinon (verrou allergie)", () => {
    const m = choosePick({ menu: base, day: days[0]!, recipes: all, history: [], slot: "dejeuner", recipeId: quiche.id })!;
    expect(keptManualPicks(m, days, all)).toEqual({ [WEEK]: { dejeuner: quiche.id } });
    const nowShared = days.map((d) => ({ ...d, partnerPresent: { dejeuner: true, diner: true } }));
    expect(keptManualPicks(m, nowShared, all)).toEqual({});
  });
});

describe("mode Déplacement dans le menu", () => {
  it("seul le dîner familial est planifié, verrou allergie actif", () => {
    const poulet = recipe({ slug: "poulet-t", slots: ["petit_dejeuner", "dejeuner", "collation", "diner"] });
    const quiche = recipe({ slug: "quiche-t", egg_status: "athlete_seule" });
    const day = { ...week()[0]!, travel: true, partnerPresent: { diner: true } };
    for (const slot of ["petit_dejeuner", "dejeuner", "collation"] as const) expect(hardCandidates([poulet, quiche], day, slot)).toEqual([]);
    expect(hardCandidates([poulet, quiche], day, "diner").map((r) => r.slug)).toEqual(["poulet-t"]);
    // Présence inconnue → conjoint présent : verrou toujours actif.
    expect(hardCandidates([quiche], { ...week()[0]!, travel: true }, "diner")).toEqual([]);
  });
});

describe("Déplacement : déjeuner familial", () => {
  it("déjeuner planifiable seulement si les enfants déjeunent à la maison ; verrou allergie actif", () => {
    const poulet = recipe({ slug: "poulet-fl" });
    const quiche = recipe({ slug: "quiche-fl", egg_status: "athlete_seule" });
    const wed = { ...week()[2]!, travel: true, familyLunch: true, partnerPresent: { dejeuner: true, diner: true } };
    expect(hardCandidates([poulet, quiche], wed, "dejeuner").map((r) => r.slug)).toEqual(["poulet-fl"]);
    expect(hardCandidates([poulet], { ...wed, familyLunch: false }, "dejeuner")).toEqual([]);
  });
});

describe("plats complets : 2 créneaux max par semaine", () => {
  const pizza = recipe({ slug: "pizza", protein_main: "jambon", starch_included: true });
  const wraps = recipe({ slug: "wraps", protein_main: "poulet", starch_included: true });
  const burritos = recipe({ slug: "burritos", protein_main: "boeuf", starch_included: true });
  const riz = recipe({ slug: "riz-poulet", protein_main: "dinde" });
  const all = [pizza, wraps, burritos, riz];
  const days = week().map((d) => ({ ...d, isOffice: false }));
  const ids = new Set([pizza.id, wraps.id, burritos.id]);
  const count = (m: ReturnType<typeof generateWeekMenu>) =>
    Object.values(m).flatMap((d) => Object.values(d)).filter((p) => p.recipeId !== null && ids.has(p.recipeId)).length;

  it("génération : jamais plus de 2, même si le catalogue en propose plus", () => {
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: all, history: [] });
    expect(count(m)).toBe(2);
  });
  it("« Changer » et « Choisir » respectent le plafond ; un créneau imposé (jour passé) compte", () => {
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: all, history: [] });
    const plain = MEAL_SLOTS_DD.flatMap((slot) => Object.keys(m).map((date) => ({ date, slot }))).find(({ date, slot }) => m[date]![slot].recipeId === riz.id)!;
    const day = days.find((d) => d.date === plain.date)!;
    expect(candidatesFor({ menu: m, weekStart: WEEK, day, recipes: all, history: [], slot: plain.slot }).map((c) => c.recipe.slug)).toEqual(["riz-poulet"]);
    expect(choosePick({ menu: m, day, recipes: all, history: [], slot: plain.slot, recipeId: burritos.id })).toBeNull();
    const swapped = swapPick({ menu: m, weekStart: WEEK, days, recipes: all, history: [], date: plain.date, slot: plain.slot });
    expect(count(swapped)).toBe(2);
    const fixed = generateWeekMenu({ weekStart: WEEK, days, recipes: all, history: [], fixed: { [addDays(WEEK, 6)]: { diner: pizza.id, dejeuner: wraps.id } } });
    expect(count(fixed)).toBe(2);
  });
  it("régénération : un 3e choix manuel « plat complet » est abandonné", () => {
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [riz], history: [] });
    for (const [i, r] of [pizza, wraps, burritos].entries()) m[addDays(WEEK, i)]!.diner = { recipeId: r.id, relaxed: [], manual: true };
    expect(Object.keys(keptManualPicks(m, days, all))).toHaveLength(2);
  });
});
const MEAL_SLOTS_DD = ["dejeuner", "diner"] as const;

describe("relecture : plafond des plats complets sur déjeuner / dîner seulement", () => {
  it("un petit-déjeuner marqué « plat complet » ne consomme pas le plafond", () => {
    const bf = recipe({ slug: "bf-complet", slots: ["petit_dejeuner"], protein_main: "skyr", starch_included: true, yield_athlete_meals: 7 });
    const pizza = recipe({ slug: "pizza-r", protein_main: "jambon", starch_included: true, yield_athlete_meals: 2 });
    const riz = recipe({ slug: "riz-r", protein_main: "dinde" });
    const days = week().map((d) => ({ ...d, isOffice: false }));
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [bf, pizza, riz], history: [] });
    expect(Object.values(m).every((d) => d.petit_dejeuner.recipeId === bf.id)).toBe(true);
    expect(Object.values(m).filter((d) => d.dejeuner.recipeId === pizza.id || d.diner.recipeId === pizza.id).length).toBe(2);
  });
});

describe("répétitions : une préparation par semaine au plus, jamais deux fois le même jour", () => {
  const filet = recipe({ slug: "filet-r", protein_main: "porc", yield_athlete_meals: 2 });
  const muffins = recipe({ slug: "muffins-r", slots: ["collation"], protein_main: "jambon", yield_athlete_meals: 4 });
  const days = week().map((d) => ({ ...d, isOffice: false }));

  it("catalogue minimal : le filet mignon 2 fois (dîner + reste), les muffins 4 fois ; le reste vide et compté", () => {
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [filet, muffins], history: [] });
    const uses = (id: number) => Object.values(m).flatMap((d) => Object.values(d)).filter((p) => p.recipeId === id).length;
    expect(uses(filet.id)).toBe(2);
    expect(uses(muffins.id)).toBe(4);
    // Même fournée : pas de badge « Déjà servi < 14 j » entre les collations de la semaine.
    expect(Object.values(m).every((d) => !d.collation.relaxed.includes("anti_repetition_14j"))).toBe(true);
    expect(Object.values(m).every((d) => d.dejeuner.recipeId === null || d.diner.recipeId === null)).toBe(true);
    const empty = emptySlots(m, days);
    expect(empty).toMatchObject({ petit_dejeuner: 7, collation: 3 });
    expect(empty.dejeuner + empty.diner).toBe(12);
    expect(catalogSize([filet, muffins])).toEqual({ petit_dejeuner: 0, dejeuner: 1, collation: 1, diner: 1 });
  });

  it("le plafond est par semaine (lundi → dimanche) ; « Changer » et « Choisir » le respectent", () => {
    const poulet = recipe({ slug: "poulet-r", protein_main: "poulet", yield_athlete_meals: 1 });
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [filet, poulet], history: [] });
    const day = days.find((d) => m[d.date]!.diner.recipeId === null || m[d.date]!.dejeuner.recipeId === null)!;
    const slot = m[day.date]!.diner.recipeId === null ? "diner" : "dejeuner";
    expect(candidatesFor({ menu: m, weekStart: WEEK, day, recipes: [filet, poulet], history: [], slot })).toEqual([]);
    expect(choosePick({ menu: m, day, recipes: [filet, poulet], history: [], slot, recipeId: filet.id })).toBeNull();
    // La semaine suivante, le plafond repart de zéro (l'anti-répétition 14 j reste une préférence).
    const next = generateWeekMenu({ weekStart: addDays(WEEK, 7), days: days.map((d) => ({ ...d, date: addDays(d.date, 7) })), recipes: [filet, poulet], history: menuUsages(m) });
    expect(Object.values(next).flatMap((d) => Object.values(d)).filter((p) => p.recipeId === filet.id)).toHaveLength(2);
  });

  it("jamais le même plat au déjeuner et au dîner du même jour", () => {
    const big = recipe({ slug: "big-r", yield_athlete_meals: 14 });
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [big], history: [] });
    for (const d of Object.values(m)) expect(d.dejeuner.recipeId === big.id && d.diner.recipeId === big.id).toBe(false);
  });
});

describe("relecture : remplissage le plus contraint d'abord, restes du batch, menus trop répétés", () => {
  it("2 recettes « boîte bureau » sur 14 : les déjeuners de Bureau sont servis en priorité", () => {
    const office = [recipe({ slug: "box-a", protein_main: "poulet", yield_athlete_meals: 1 }), recipe({ slug: "box-b", protein_main: "boeuf", yield_athlete_meals: 1 })];
    const others = ["porc", "dinde", "crevettes", "jambon", "moules", "poulet", "boeuf", "porc", "dinde", "crevettes", "jambon", "moules"].map((p, i) =>
      recipe({ slug: `home-${i}`, protein_main: p as MenuRecipe["protein_main"], office_friendly: false, yield_athlete_meals: 1 }));
    const days = week().map((d, i) => ({ ...d, isOffice: i === 3 || i === 4 }));
    const m = generateWeekMenu({ weekStart: WEEK, days, recipes: [...office, ...others], history: [] });
    expect([m[addDays(WEEK, 3)]!.dejeuner.recipeId, m[addDays(WEEK, 4)]!.dejeuner.recipeId].every((id) => id !== null)).toBe(true);
    expect(emptySlots(m, days).dejeuner + emptySlots(m, days).diner).toBe(0);
  });

  it("rendement 2 : dîner J puis déjeuner J+1 (une préparation), sans badge de répétition", () => {
    const filet = recipe({ slug: "filet-l", protein_main: "porc", yield_athlete_meals: 2 });
    const others = ["poulet", "moules", "dinde", "crevettes", "jambon", "moules", "poulet", "bulots", "dinde", "crevettes", "jambon"].map((p, i) =>
      recipe({ slug: `one-${i}`, protein_main: p as MenuRecipe["protein_main"], yield_athlete_meals: 1 }));
    const m = generateWeekMenu({ weekStart: WEEK, days: week().map((d) => ({ ...d, isOffice: false })), recipes: [filet, ...others], history: [] });
    const slots = Object.entries(m).flatMap(([d, s]) => (["dejeuner", "diner"] as const).filter((k) => s[k].recipeId === filet.id).map((k) => ({ d, k, relaxed: s[k].relaxed })));
    expect(slots).toHaveLength(2);
    const dinner = slots.find((x) => x.k === "diner")!;
    const lunch = slots.find((x) => x.k === "dejeuner")!;
    expect(lunch.d).toBe(addDays(dinner.d, 1));
    expect([...dinner.relaxed, ...lunch.relaxed]).not.toContain("anti_repetition_14j");
  });

  it("menu enregistré avant les règles (14 fois le même plat) : créneaux en trop signalés", () => {
    const filet = recipe({ slug: "filet-old", yield_athlete_meals: 2 });
    const menu = Object.fromEntries(week().map((d) => [d.date, { petit_dejeuner: { recipeId: null, relaxed: [] }, dejeuner: { recipeId: filet.id, relaxed: [] }, collation: { recipeId: null, relaxed: [] }, diner: { recipeId: filet.id, relaxed: [] } }]));
    expect(overRepeatedSlots(menu, [filet]).size).toBe(14);
  });
});

describe("batch-cooking : le menu tient dans l'objectif de travail (2 h par défaut)", () => {
  const batchDish = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, slots: ["diner", "dejeuner"], batch_cooking: true, appliance: "four_180", oven_temp_c: 180, prep_active_min: 25, temps_cuisson_autonome_min: 20,
      extra_tasks: [], storage: { mode: "congelateur", keeps_days: 60, thaw_lead_h: 12 }, lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 3, ...p,
    });
  const fresh = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, slots: ["diner", "dejeuner"], batch_cooking: false, appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0, extra_tasks: [],
      storage: null, lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 2, ...p,
    });
  const days = (over: Partial<MenuDay>[] = []): MenuDay[] =>
    Array.from({ length: 7 }, (_, i) => ({ date: addDays(WEEK, i), isOffice: i < 5, colors: colors("vert"), batchAgeDays: i + 1, cookFresh: i >= 5, ...over[i] }));
  const proteins = ["poulet", "boeuf", "porc", "dinde", "jambon", "crevettes"] as const;
  const catalog = [
    ...Array.from({ length: 8 }, (_, i) => batchDish(`batch-${i}`, { protein_main: proteins[i % 6]! })),
    ...Array.from({ length: 6 }, (_, i) => fresh(`minute-${i}`, { protein_main: proteins[(i + 3) % 6]! })),
  ];
  const byId = new Map(catalog.map((r) => [r.id, r]));
  const slug = (menu: ReturnType<typeof generateWeekMenu>, d: number, slot: MealSlot) => byId.get(menu[addDays(WEEK, d)]![slot].recipeId ?? -1)?.slug ?? null;

  it("fraîcheur : un plat du batch n'est plus servi au-delà de sa conservation (frigo 3 j → jusqu'au mercredi)", () => {
    const frigo = batchDish("frigo-3j", { storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 } });
    const sansInfo = batchDish("sans-info", { storage: null });
    const all = days();
    expect(hardCandidates([frigo], all[2]!, "diner")).toHaveLength(1);
    expect(hardCandidates([frigo], all[3]!, "diner")).toHaveLength(0);
    // Congélateur : toute la semaine ; cuisson du jour : jamais concernée ; conservation inconnue : pas de contrôle.
    expect(hardCandidates([catalog[0]!, catalog[8]!, sansInfo], all[6]!, "diner")).toHaveLength(3);
    // Sans âge du batch (appel historique) : pas de contrôle.
    expect(hardCandidates([frigo], { ...all[5]!, batchAgeDays: undefined }, "diner")).toHaveLength(1);
  });
  it("semaine sans batch (retour de vacances) : que des plats du jour, et rien à décongeler le jour du retour", () => {
    const colin = fresh("colin", { storage: { mode: "congelateur", keeps_days: null, thaw_lead_h: 24 } } as never);
    const assemblage = fresh("assemblage", { ingredients: [{ name: "poulet cuit", quantity: 300, unit: "g", store: "gms", scope: "famille", pantry: false, base: "base-poulet" }] } as never);
    const all = [catalog[0]!, assemblage, colin, catalog[8]!];
    const slugs = (more: Partial<MenuDay>) => hardCandidates(all, { ...days()[2]!, ...more }, "diner").map((r) => r.slug);
    expect(slugs({})).toEqual(["batch-0", "assemblage", "colin", "minute-0"]);
    expect(slugs({ noBatch: true })).toEqual(["colin", "minute-0"]);
    expect(slugs({ noBatch: true, justBack: true })).toEqual(["minute-0"]);
    // Un plat du batch resté au menu y laisse sa place ; un plat de placard non.
    const blocked = (r: MenuRecipe) => mealBlocked(r, { ...days()[2]!, noBatch: true }, "diner", []);
    expect([blocked(catalog[0]!), blocked(assemblage), blocked(colin), blocked({ ...catalog[0]!, is_sos: true })]).toEqual(["batch", "batch", null, null]);
  });

  it("le batch ne dépasse pas l'objectif : plats du batch en semaine, cuisson du jour quand le temps est épuisé et le week-end", () => {
    // 25 min + 5 min de boîte par plat, 10 min pour le riz : 4 plats = 130 min. Un plat sert 2 repas au plus : il en faut 4 pour les boîtes bureau,
    // qui passent avant l'objectif (10 min de dépassement ici, jamais de cuisson du jour dans une boîte).
    const menu = generateWeekMenu({ weekStart: WEEK, days: days(), recipes: catalog, history: [], batch: { maxWorkMin: 120 } });
    const mains = menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner");
    const cooked = [...new Set(mains.map((u) => byId.get(u.recipeId)!))].filter((r) => r.batch_cooking);
    expect(cooked).toHaveLength(4);
    expect(batchFits(batchLoad(cooked as never, ["riz_basmati"]), 130)).toBe(true);
    expect(batchFits(batchLoad(cooked as never, ["riz_basmati"]), 120)).toBe(false);
    expect(emptySlots(menu, days())).toMatchObject({ dejeuner: 0, diner: 0 });
    // Week-end : cuisson du jour au dîner ; les boîtes de la semaine reprennent les plats du batch.
    expect(slug(menu, 5, "diner")).toMatch(/^minute-/);
    expect(slug(menu, 6, "diner")).toMatch(/^minute-/);
    expect([0, 1, 2, 3, 4].filter((d) => slug(menu, d, "diner")?.startsWith("batch-"))).toHaveLength(3);
    expect([0, 1, 2, 3, 4].filter((d) => slug(menu, d, "dejeuner")?.startsWith("batch-")).length).toBeGreaterThanOrEqual(4);
    // Chaque plat du batch : un seul dîner, au plus 2 repas (diversité), jamais deux fois le même jour.
    for (const r of cooked) {
      const uses = mains.filter((u) => u.recipeId === r.id);
      expect(uses.filter((u) => u.slot === "diner").length, r.slug).toBeLessThanOrEqual(1);
      expect(uses.length, r.slug).toBeLessThanOrEqual(2);
      expect(new Set(uses.map((u) => u.date)).size, r.slug).toBe(uses.length);
    }
  });

  it("objectif plus serré ou plus large → moins ou plus de plats du batch", () => {
    // Assez de cuissons du jour pour ne jamais être obligé de dépasser l'objectif.
    const wide = [...catalog, ...Array.from({ length: 6 }, (_, i) => fresh(`minute-bis-${i}`, { protein_main: proteins[i % 6]! }))];
    const ids = new Map(wide.map((r) => [r.id, r]));
    const count = (maxWorkMin?: number) => {
      const menu = generateWeekMenu({ weekStart: WEEK, days: days(), recipes: wide, history: [], ...(maxWorkMin ? { batch: { maxWorkMin } } : {}) });
      return new Set(menuUsages(menu).map((u) => ids.get(u.recipeId)!).filter((r) => r.batch_cooking).map((r) => r.id)).size;
    };
    // 60 min : un seul plat tiendrait, mais les boîtes bureau passent avant l'objectif (jamais de cuisson du jour au bureau).
    expect(count(60)).toBe(2);
    expect(count(120)).toBe(4);
    expect(count(180)).toBe(6);
  });

  it("un plat du batch sert un dîner et des boîtes n'importe quel autre jour ; une cuisson du jour seulement le lendemain", () => {
    const b = batchDish("gros-batch");
    const f = fresh("saute-minute");
    const all = days();
    const usages = [{ date: addDays(WEEK, 2), slot: "diner" as const, recipeId: b.id }, { date: addDays(WEEK, 2), slot: "dejeuner" as const, recipeId: f.id }];
    const ok = (r: MenuRecipe, d: number, slot: MealSlot) => rankCandidates({ recipes: [b, f], day: all[d]!, slot, usages, seed: WEEK }).some((c) => c.recipe.id === r.id);
    // Plat du batch (dîner mercredi) : boîte possible lundi comme vendredi, jamais un second dîner ni le même jour.
    expect(ok(b, 0, "dejeuner")).toBe(true);
    expect(ok(b, 4, "dejeuner")).toBe(true);
    expect(ok(b, 4, "diner")).toBe(false);
    expect(ok(b, 2, "dejeuner")).toBe(false);
    // Cuisson du jour : une série de déjeuners reste possible, mais son dîner ne peut pas suivre un déjeuner déjà servi.
    expect(ok(f, 3, "diner")).toBe(false);
  });

  it("à critères égaux, le plat qui ajoute le moins de travail au batch passe devant (féculent déjà prévu, lancement court)", () => {
    const long = batchDish("long-a-lancer", { prep_active_min: 30 });
    const court = batchDish("court-a-lancer", { prep_active_min: 10 });
    const autreFeculent = batchDish("autre-feculent", { prep_active_min: 10, lego: { starch_options: ["quinoa"], instructions: "" } });
    const dejaLa = batchDish("deja-la", { protein_main: "boeuf" });
    const usages = [{ date: addDays(WEEK, 0), slot: "diner" as const, recipeId: dejaLa.id }];
    const ranked = rankCandidates({ recipes: [long, autreFeculent, court, dejaLa], day: days()[2]!, slot: "diner", usages, seed: WEEK, batch: { maxWorkMin: 120 } });
    expect(ranked.map((c) => c.recipe.slug)).toEqual(["court-a-lancer", "autre-feculent", "long-a-lancer"]);
  });

  /** Boîte prête : plat du batch, ou cuisson du jour reprise du dîner de la veille. */
  const boxReady = (menu: ReturnType<typeof generateWeekMenu>, all: readonly MenuDay[], ids: Map<number, MenuRecipe>) =>
    all.filter((d) => d.isOffice).every((d) => {
      const id = menu[d.date]!.dejeuner.recipeId;
      if (id === null) return true;
      return ids.get(id)!.batch_cooking === true || menu[addDays(d.date, -1)]?.diner.recipeId === id;
    });

  it("boîte bureau : jamais une cuisson du jour (plat du batch ou reste du dîner de la veille), quel que soit l'objectif", () => {
    for (const maxWorkMin of [60, 120, 180]) {
      const menu = generateWeekMenu({ weekStart: WEEK, days: days(), recipes: catalog, history: [], batch: { maxWorkMin } });
      expect(emptySlots(menu, days()).dejeuner, `${maxWorkMin} min`).toBe(0);
      expect(boxReady(menu, days(), byId), `${maxWorkMin} min`).toBe(true);
    }
    // « Changer » sur une boîte bureau ne propose que des boîtes prêtes.
    let menu = generateWeekMenu({ weekStart: WEEK, days: days(), recipes: catalog, history: [], batch: { maxWorkMin: 120 } });
    for (let i = 0; i < 12; i++) {
      menu = swapPick({ menu, weekStart: WEEK, days: days(), recipes: catalog, history: [], date: addDays(WEEK, 3), slot: "dejeuner", batch: { maxWorkMin: 120 } });
      expect(boxReady(menu, days(), byId)).toBe(true);
    }
  });

  it("boîte bureau : une cuisson du jour n'est acceptée que si elle a été servie au dîner la veille (choix manuel compris)", () => {
    const b = batchDish("plat-batch");
    const f = fresh("saute-minute");
    const all = days();
    const veille = [{ date: addDays(WEEK, 1), slot: "diner" as const, recipeId: f.id }];
    const ok = (d: number, usages: typeof veille) => rankCandidates({ recipes: [b, f], day: all[d]!, slot: "dejeuner", usages, seed: WEEK }).some((c) => c.recipe.id === f.id);
    expect(ok(2, [])).toBe(false); // mercredi au bureau, rien la veille
    expect(ok(2, veille)).toBe(true); // reste du dîner du mardi
    expect(ok(3, veille)).toBe(false); // jeudi : ce n'est plus « la veille »
    expect(ok(5, [])).toBe(true); // samedi à la maison : cuisson du jour
    // Choix manuel : mêmes règles.
    const empty = generateWeekMenu({ weekStart: WEEK, days: all, recipes: [], history: [] });
    expect(choosePick({ menu: empty, day: all[2]!, recipes: [b, f], history: [], slot: "dejeuner", recipeId: f.id })).toBeNull();
    expect(choosePick({ menu: empty, day: all[2]!, recipes: [b, f], history: veille, slot: "dejeuner", recipeId: f.id })).not.toBeNull();
    expect(choosePick({ menu: empty, day: all[2]!, recipes: [b, f], history: [], slot: "dejeuner", recipeId: b.id })).not.toBeNull();
    // Choix manuel devenu invalide (le dîner de la veille n'est plus là) : abandonné à la régénération.
    const manual = { ...empty, [all[2]!.date]: { ...empty[all[2]!.date]!, dejeuner: { recipeId: f.id, relaxed: [], manual: true } } };
    expect(keptManualPicks(manual, all, [b, f])).toEqual({});
  });

  it("diversité : un plat sert au plus 2 déjeuners / dîners par semaine, même avec un rendement de 3, même pour une boîte bureau", () => {
    const b = batchDish("plat-batch"); // rendement 3
    const all = days();
    const two: { date: string; slot: MealSlot; recipeId: number }[] = [
      { date: addDays(WEEK, 0), slot: "diner", recipeId: b.id },
      { date: addDays(WEEK, 1), slot: "dejeuner", recipeId: b.id },
    ];
    const ok = (d: number, slot: MealSlot, usages: typeof two) => rankCandidates({ recipes: [b], day: all[d]!, slot, usages, seed: WEEK }).length === 1;
    expect(ok(1, "dejeuner", two.slice(0, 1))).toBe(true); // 2e repas : la boîte du lendemain
    expect(ok(3, "dejeuner", two)).toBe(false); // jeudi au bureau : pas de 3e fois
    expect(ok(5, "dejeuner", two)).toBe(false); // samedi à la maison non plus
    expect(weekUseCap(b, "diner")).toBe(MAIN_DISH_WEEK_MAX);
  });

  it("boîtes épuisées : UNE portion en plus d'un plat du batch à une portion pour une boîte bureau, jamais ailleurs, jamais deux", () => {
    const b = batchDish("plat-batch", { yield_athlete_meals: 1 });
    const all = days();
    const one: { date: string; slot: MealSlot; recipeId: number }[] = [{ date: addDays(WEEK, 0), slot: "diner", recipeId: b.id }];
    const ok = (d: number, slot: MealSlot, usages: typeof one) => rankCandidates({ recipes: [b], day: all[d]!, slot, usages, seed: WEEK }).length === 1;
    expect(ok(3, "dejeuner", one)).toBe(true); // jeudi au bureau : portion en plus
    expect(ok(5, "dejeuner", one)).toBe(false); // samedi à la maison : rendement atteint
    expect(ok(3, "dejeuner", [...one, { date: addDays(WEEK, 4), slot: "dejeuner" as const, recipeId: b.id }])).toBe(false); // pas deux
    // Un menu avec cette portion en plus n'est pas signalé « trop répété ».
    const empty = generateWeekMenu({ weekStart: WEEK, days: all, recipes: [], history: [] });
    const menu = { ...empty };
    for (const u of [...one, { date: addDays(WEEK, 3), slot: "dejeuner" as const, recipeId: b.id }]) menu[u.date] = { ...menu[u.date]!, [u.slot]: { recipeId: b.id, relaxed: [] } };
    expect(overRepeatedSlots(menu, [b], all).size).toBe(0);
    expect(overRepeatedSlots(menu, [b], all.map((d) => ({ ...d, isOffice: false }))).size).toBe(2);
  });

  it("boîte bureau sans boîte : nouveau plat du batch s'il tient dans l'objectif, sinon portion en plus, sinon plat en plus", () => {
    const servi = batchDish("deja-servi", { yield_athlete_meals: 1 }); // une portion, déjà servie
    const nouveau = batchDish("nouveau-plat", { protein_main: "boeuf" });
    const usages = [
      { date: addDays(WEEK, 0), slot: "diner" as const, recipeId: servi.id },
      { date: addDays(WEEK, 0), slot: "dejeuner" as const, recipeId: -1 },
    ];
    const first = (maxWorkMin: number) => rankCandidates({ recipes: [servi, nouveau], day: days()[3]!, slot: "dejeuner", usages, seed: WEEK, batch: { maxWorkMin } })[0]!.recipe.slug;
    expect(first(120)).toBe("nouveau-plat"); // 40 + 30 min : tient dans l'objectif → un autre plat, plus de variété
    expect(first(45)).toBe("deja-servi"); // dépasserait l'objectif → portion en plus du plat déjà cuit
    // Portion en plus déjà prise : il ne reste que le plat en plus, même au-delà de l'objectif (jamais de cuisson du jour).
    const taken = [...usages, { date: addDays(WEEK, 3), slot: "dejeuner" as const, recipeId: servi.id }];
    const f = fresh("saute-minute");
    const last = rankCandidates({ recipes: [servi, nouveau, f], day: days()[4]!, slot: "dejeuner", usages: taken, seed: WEEK, batch: { maxWorkMin: 45 } });
    expect(last.map((c) => c.recipe.slug)).toEqual(["nouveau-plat"]);
  });
});

describe("étape 4 : temps du soir, plats d'assemblage, bases dans le batch", () => {
  const batchDish = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, slots: ["diner", "dejeuner"], batch_cooking: true, appliance: "four_180", oven_temp_c: 180, prep_active_min: 25, temps_cuisson_autonome_min: 20,
      extra_tasks: [], storage: { mode: "congelateur", keeps_days: 60, thaw_lead_h: 12 }, lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 3, ...p,
    });
  const fresh = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, slots: ["diner", "dejeuner"], batch_cooking: false, appliance: "wok_inox", prep_active_min: 25, temps_cuisson_autonome_min: 0, extra_tasks: [],
      storage: null, lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 2, ...p,
    });
  const base = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    batchDish(slug, { kind: "base", slots: [], prep_active_min: 10, temps_cuisson_autonome_min: 30, storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 }, ...p });
  const assembly = (slug: string, baseSlug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    fresh(slug, { prep_active_min: 10, ingredients: [{ base: baseSlug }, { base: null }], ...p });
  const day = (i: number, p: Partial<MenuDay> = {}): MenuDay => ({
    date: addDays(WEEK, i), isOffice: i < 5, colors: colors("vert"), batchAgeDays: i + 1, cookFresh: i >= 5, ...p,
  });
  const rank = (recipes: MenuRecipe[], d: MenuDay, slot: MealSlot, usages: { date: string; slot: MealSlot; recipeId: number }[] = [], maxWorkMin = 120) =>
    rankCandidates({ recipes, day: d, slot, usages, seed: WEEK, batch: { maxWorkMin } }).map((c) => c.recipe.slug);

  const poulet = base("base-poulet");
  const legumes = base("base-legumes", { prep_active_min: 15, temps_cuisson_autonome_min: 10 });

  it("plat d'assemblage : boîte bureau possible (assemblée la veille au soir) ; cuisson du jour : non", () => {
    const a = assembly("poulet-tomate", "base-poulet");
    const f = fresh("saute");
    expect(isAssembly(a)).toBe(true);
    expect(isAssembly(f)).toBe(false);
    expect(rank([poulet, a, f], day(1), "dejeuner")).toEqual(["poulet-tomate"]);
    expect(eveningWorkMin(a)).toBe(10);
    expect(eveningWorkMin(batchDish("x"))).toBe(0);
    // Des lentilles de 5 + 30 min à côté d'une omelette de 20 min : 35 min.
    const lentils = { label: "Lentilles", appliance: "monsieur_cuisine" as const, prep_active_min: 5, temps_cuisson_autonome_min: 30, oven_temp_c: null };
    expect(eveningWorkMin(fresh("omelette", { prep_active_min: 15, temps_cuisson_autonome_min: 5, extra_tasks: [lentils] }))).toBe(35);
  });

  it("soir chargé (15 min) : un plat d'assemblage ou du batch passe avant une cuisson du jour de 25 min", () => {
    const a = assembly("poulet-tomate", "base-poulet", { protein_main: "boeuf" });
    const f = fresh("saute", { protein_main: "boeuf" });
    expect(rank([poulet, f, a], day(2, { eveningMin: 15 }), "diner")).toEqual(["poulet-tomate", "saute"]);
    // Soir libre (60 min) : la cuisson du jour reste après le plat d'assemblage (prêt plus vite), mais sans être reléguée.
    const both = rankCandidates({ recipes: [poulet, f, a], day: day(2, { eveningMin: 60 }), slot: "diner", usages: [], seed: WEEK, batch: { maxWorkMin: 120 } });
    expect(both.map((c) => c.recipe.slug)).toEqual(["poulet-tomate", "saute"]);
  });

  it("la boîte du lendemain s'assemble ce soir : dîner + boîte ne dépassent pas le temps du soir", () => {
    const boite = assembly("boite-poulet", "base-poulet", { prep_active_min: 10, protein_main: "dinde" });
    const f = fresh("saute-15", { prep_active_min: 15, protein_main: "porc" });
    const b = batchDish("plat-batch", { protein_main: "porc" });
    // Mardi au bureau, boîte d'assemblage déjà prévue : lundi soir (15 min) → plat du batch plutôt qu'une cuisson de 15 min.
    const usages = [{ date: addDays(WEEK, 1), slot: "dejeuner" as const, recipeId: boite.id }];
    // (Le même plat d'assemblage au dîner, assemblé en double pour la boîte, passe devant : un reste.)
    expect(rank([poulet, boite, f, b], day(0, { eveningMin: 15, nextDayOffice: true }), "diner", usages)).toEqual(["boite-poulet", "plat-batch", "saute-15"]);
    // Soir de 30 min : les deux tiennent ; le plat du batch reste devant (en semaine).
    expect(rank([poulet, boite, f, b], day(0, { eveningMin: 30, nextDayOffice: true }), "diner", usages)).toEqual(["boite-poulet", "plat-batch", "saute-15"]);
    expect(rank([poulet, f], day(0, { eveningMin: 15, nextDayOffice: true }), "diner", usages, 120)).toEqual(["saute-15"]);
    // Côté boîte : dîner de la veille déjà prévu (cuisson de 15 min), veille à 15 min → la boîte d'assemblage passe après un plat du batch.
    const soir = fresh("saute-soir", { slots: ["diner"], prep_active_min: 15, protein_main: "porc" });
    const dinner = [{ date: addDays(WEEK, 0), slot: "diner" as const, recipeId: soir.id }];
    expect(rank([poulet, boite, b, soir], day(1, { prevEveningMin: 15 }), "dejeuner", dinner)).toEqual(["plat-batch", "boite-poulet"]);
    expect(rank([poulet, boite, b, soir], day(1, { prevEveningMin: 30 }), "dejeuner", dinner)).toEqual(["boite-poulet", "plat-batch"]);
  });

  it("une base n'est cuite qu'une fois : le 2e plat sur la même base n'ajoute rien au batch", () => {
    const a1 = assembly("poulet-tomate", "base-poulet", { protein_main: "boeuf" });
    const a2 = assembly("poulet-poivrons", "base-poulet", { protein_main: "dinde" });
    const a3 = assembly("legumes-sauce", "base-legumes", { protein_main: "dinde" });
    const usages = [{ date: addDays(WEEK, 0), slot: "diner" as const, recipeId: a1.id }];
    // a2 réutilise la base déjà au batch ; a3 en ajoute une nouvelle (25 min de travail).
    expect(rank([poulet, legumes, a2, a3], day(2), "diner", usages)).toEqual(["poulet-poivrons", "legumes-sauce"]);
    // Objectif serré (atteint par la base du poulet + riz) : la nouvelle base passe en dernier recours, même seule.
    const tight = batchLoad([poulet as never], ["riz_basmati"]).activeMin;
    expect(rank([poulet, legumes, a3, fresh("saute", { protein_main: "dinde", prep_active_min: 10 })], day(2), "diner", usages, tight)).toEqual(["saute", "legumes-sauce"]);
  });

  it("étape 6 : le travail d'une base partagée est réparti entre les plats qui l'utilisent (classement)", () => {
    // Base lourde (40 min de travail) : seul, le premier plat d'assemblage paierait tout et passerait après un plat du batch de 25 min.
    const lourde = base("base-lourde", { prep_active_min: 40, temps_cuisson_autonome_min: 0 });
    const plat = batchDish("plat-batch", { protein_main: "porc", prep_active_min: 25 });
    const users = (n: number) => Array.from({ length: n }, (_, i) => assembly(`assemblage-${i}`, "base-lourde", { protein_main: "dinde" }));
    // Une seule recette sur la base : rien à partager, le plat du batch (moins de travail) passe devant.
    expect(rank([lourde, plat, ...users(1)], day(2), "diner")).toEqual(["plat-batch", "assemblage-0"]);
    // Trois plats sur la base : son travail compte pour un tiers dans le classement, l'assemblage passe devant.
    expect(rank([lourde, plat, ...users(3)], day(2), "diner")[0]).toMatch(/^assemblage-/);
    // L'objectif du batch, lui, compte tout : base trop lourde pour l'objectif → dernier recours.
    const ranked = rankCandidates({ recipes: [lourde, plat, ...users(3)], day: day(2), slot: "diner", usages: [], seed: WEEK, batch: { maxWorkMin: 45 } });
    expect(ranked[0]!.recipe.slug).toBe("plat-batch");
  });

  it("étape 6 : boîte d'un plat d'assemblage n'importe quel jour de la semaine (un seul dîner)", () => {
    const a = assembly("poulet-tomate", "base-poulet", { yield_athlete_meals: 3 });
    const lundi = [{ date: addDays(WEEK, 0), slot: "diner" as const, recipeId: a.id }];
    // Jeudi : boîte assemblée mercredi soir à partir des bases (pas un reste du lundi).
    expect(rank([poulet, a], day(3), "dejeuner", lundi)).toEqual(["poulet-tomate"]);
    // Pas un deuxième dîner la même semaine.
    expect(rank([poulet, a], day(3), "diner", lundi)).toEqual([]);
  });

  it("semaine au bureau, soirs de 15 min : aucune cuisson du jour de 25 min en semaine", () => {
    const catalog = [
      poulet, legumes,
      ...(["poulet", "dinde", "porc"] as const).map((p, i) => batchDish(`batch-${i}`, { protein_main: p })),
      ...(["boeuf", "jambon", "poulet", "dinde"] as const).map((p, i) => assembly(`assemblage-${i}`, i % 2 ? "base-legumes" : "base-poulet", { protein_main: p })),
      ...(["porc", "boeuf", "jambon", "crevettes", "dinde", "poulet"] as const).map((p, i) => fresh(`minute-${i}`, { protein_main: p })),
    ];
    const ids = new Map(catalog.map((r) => [r.id, r]));
    const days = Array.from({ length: 7 }, (_, i) => day(i, { eveningMin: i < 5 ? 15 : 60, ...(i > 0 ? { prevEveningMin: i <= 5 ? 15 : 60 } : {}), nextDayOffice: i < 4 || i === 6 }));
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: catalog, history: [], batch: { maxWorkMin: 150 } });
    for (let i = 0; i < 5; i++) {
      const r = ids.get(menu[addDays(WEEK, i)]!.diner.recipeId ?? -1);
      expect(r?.slug.startsWith("minute-") ?? false, `dîner ${i}`).toBe(false);
    }
    expect(emptySlots(menu, days)).toMatchObject({ dejeuner: 0, diner: 0 });
  });
});

describe("moules fraîches, achetées le samedi", () => {
  const moules = recipe({ slug: "moules", slots: ["diner"], protein_main: "moules" });
  const day = (batchAgeDays?: number): MenuDay => ({ date: WEEK, isOffice: false, colors: colors("vert"), ...(batchAgeDays === undefined ? {} : { batchAgeDays }) });
  it("le lundi au plus tard ; un menu déjà fait se répare", () => {
    expect([1, 2, 7, undefined].map((d) => hardCandidates([moules], day(d), "diner").length)).toEqual([1, 0, 0, 1]);
    expect([1, 2, undefined].map((d) => mealBlocked(moules, day(d), "diner", []))).toEqual([null, "trop_tard", null]);
  });
});

describe("cadre Riché dans le menu", () => {
  const plat = (slug: string, p: Partial<MenuRecipe> = {}) => recipe({ slug, ...p });
  const day = (p: Partial<MenuDay> = {}): MenuDay => ({ date: addDays(WEEK, 2), isOffice: false, colors: colors("vert"), ...p });

  it("24 h avant une séance dure : digestion douce d'abord, sinon badge (jamais de créneau vide)", () => {
    const wok = plat("saute-wok", { appliance: "wok_inox", protein_main: "porc" });
    const vapeur = plat("dinde-vapeur", { title: "Dinde et carottes vapeur", protein_main: "dinde" });
    const d = day({ preEffort: { diner: "VO2max vélo" } });
    const ranked = rankCandidates({ recipes: [wok, vapeur], day: d, slot: "diner", usages: [], seed: WEEK });
    expect(ranked.map((c) => [c.recipe.slug, c.relaxed])).toEqual([["dinde-vapeur", []], ["saute-wok", ["digestion_avant_effort"]]]);
    // Sans séance dure : pas de contrainte.
    expect(rankCandidates({ recipes: [wok], day: day(), slot: "diner", usages: [], seed: WEEK })[0]!.relaxed).toEqual([]);
    // Choix de la fiche : un sauté marqué « digestion douce » passe.
    const doux = plat("saute-doux", { appliance: "wok_inox", digestion: "douce" });
    expect(rankCandidates({ recipes: [doux], day: d, slot: "diner", usages: [], seed: WEEK })[0]!.relaxed).toEqual([]);
  });

  it("48 h avant une compétition : sans gluten, caséine de vache ni pommes de terre", () => {
    const pates = plat("poulet-pates", { lego: { starch_options: ["pates_semi_completes"], instructions: "" }, protein_main: "dinde" });
    const riz = plat("poulet-riz", { lego: { starch_options: ["riz_basmati"], instructions: "" } });
    const d = day({ raceSoon: { dejeuner: "Triathlon M" } });
    expect(rankCandidates({ recipes: [pates, riz], day: d, slot: "dejeuner", usages: [], seed: WEEK }).map((c) => [c.recipe.slug, c.relaxed])).toEqual([
      ["poulet-riz", []], ["poulet-pates", ["approche_course"]],
    ]);
  });

  it("dîner de réparation : viande rouge plutôt le midi (préférence)", () => {
    const boeuf = plat("boeuf-mijote", { protein_main: "boeuf" });
    const dinde = plat("dinde-mijotee", { protein_main: "dinde" });
    expect(rankCandidates({ recipes: [boeuf, dinde], day: day(), slot: "diner", usages: [], seed: WEEK }).map((c) => c.recipe.slug)).toEqual(["dinde-mijotee", "boeuf-mijote"]);
  });

  it("le badge Riché suit le jour : recalculé quand le jour est connu, conservé sinon", () => {
    const wok = plat("saute-wok", { appliance: "wok_inox" });
    const d = day({ preEffort: { diner: "VO2max" } });
    const autre = plat("autre", { protein_main: "porc" });
    const menu = generateWeekMenu({ weekStart: WEEK, days: [d], recipes: [wok], history: [] });
    expect(menu[d.date]!.diner).toMatchObject({ recipeId: wok.id, relaxed: ["digestion_avant_effort"] });
    const swapped = choosePick({ menu, day: { ...d, date: addDays(WEEK, 3) }, recipes: [wok, autre], history: [], slot: "dejeuner", recipeId: autre.id });
    expect(swapped?.[d.date]!.diner.relaxed).toEqual(["digestion_avant_effort"]);
  });
});

describe("audit par scénarios : variété, dîner prêt à l'heure, batch réel", () => {
  const fresh = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, batch_cooking: false, appliance: "wok_inox", prep_active_min: 25, temps_cuisson_autonome_min: 0, extra_tasks: [],
      storage: null, lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 2, ...p,
    });
  const base = (slug: string): MenuRecipe =>
    recipe({
      slug, kind: "base", slots: [], batch_cooking: true, appliance: "four_180", oven_temp_c: 180, prep_active_min: 10, temps_cuisson_autonome_min: 30,
      extra_tasks: [], storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 }, lego: { starch_options: [], instructions: "" },
    });
  const assembly = (slug: string, baseSlug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    fresh(slug, { prep_active_min: 10, ingredients: [{ base: baseSlug }, { base: null }], ...p });
  const day = (i: number, p: Partial<MenuDay> = {}): MenuDay => ({ date: addDays(WEEK, i), isOffice: false, colors: colors("vert"), batchAgeDays: i + 1, cookFresh: false, ...p });
  const use = (r: MenuRecipe, i: number, slot: MealSlot) => ({ date: addDays(WEEK, i), slot, recipeId: r.id });
  const rank = (recipes: MenuRecipe[], d: MenuDay, slot: MealSlot, usages: { date: string; slot: MealSlot; recipeId: number }[] = []) =>
    rankCandidates({ recipes, day: d, slot, usages, seed: WEEK, batch: { maxWorkMin: 120 } });

  it("dîner prêt à l'heure : personne de libre avant le dîner → une finition de 10 min passe avant un plat de 15 min", () => {
    const f10 = fresh("saute-10", { prep_active_min: 10, protein_main: "boeuf" });
    const f15 = fresh("saute-15", { prep_active_min: 15, protein_main: "boeuf" });
    expect(rank([f15, f10], day(1, { eveningMin: 15, eveningFreeMin: 0 }), "diner").map((c) => c.recipe.slug)).toEqual(["saute-10", "saute-15"]);
    // Temps libre suffisant avant le dîner : aucun des deux n'est relégué (jamais de créneau vide dans les deux cas).
    expect(rank([f15, f10], day(1, { eveningMin: 15, eveningFreeMin: 0 }), "diner")).toHaveLength(2);
  });

  it("soir d'activités (jeudi, vendredi) : dîner à réchauffer, une finition de 10 min passe en dernier recours", () => {
    const f10 = fresh("saute-10", { prep_active_min: 10, protein_main: "boeuf" });
    const mijote = fresh("mijote", {
      batch_cooking: true, appliance: "four_180", oven_temp_c: 180, prep_active_min: 10, temps_cuisson_autonome_min: 60,
      storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 }, protein_main: "boeuf",
    });
    const d = day(3, { eveningMin: 15, eveningFreeMin: 0, reheatOnly: true });
    const ranked = rank([f10, mijote], d, "diner");
    expect(ranked.map((c) => c.recipe.slug)).toEqual(["mijote", "saute-10"]); // jamais de créneau vide
    expect(dinnerReadyMin(d)).toBe(0);
    expect(dinnerReadyMin({ eveningFreeMin: 0 })).toBe(DINNER_FINISH_MIN);
    expect(dinnerReadyMin({})).toBe(Infinity);
    expect(eveningOverflow({ [d.date]: { diner: { recipeId: f10.id } } } as never, [d], [f10])).toBe(10);
  });

  it("alternance des protéines : un reste ne dispense plus de l'alternance avec un AUTRE plat voisin", () => {
    const b = fresh("poulet-b");
    const c = fresh("poulet-c");
    const bo = fresh("boeuf", { protein_main: "boeuf" });
    const usages = [use(b, 1, "diner"), use(c, 2, "diner")];
    const ranked = rank([b, c, bo], day(2), "dejeuner", usages);
    expect(ranked.find((x) => x.recipe.slug === "poulet-b")?.relaxed).toContain("alternance_proteines");
    expect(ranked.find((x) => x.recipe.slug === "boeuf")?.relaxed).not.toContain("alternance_proteines");
    // Le reste du même plat (dîner → déjeuner du lendemain) seul voisin : pas de badge.
    expect(rank([b, bo], day(2), "dejeuner", [use(b, 1, "diner")]).find((x) => x.recipe.slug === "poulet-b")?.relaxed).not.toContain("alternance_proteines");
  });

  it("plat d'assemblage resservi dans la semaine (même base du batch) : pas de badge anti-répétition", () => {
    const poulet = base("base-poulet");
    const a = assembly("poulet-tomate", "base-poulet");
    const ranked = rank([poulet, a], day(3, { isOffice: true }), "dejeuner", [use(a, 0, "diner")]);
    expect(ranked.find((x) => x.recipe.slug === "poulet-tomate")?.relaxed).not.toContain("anti_repetition_14j");
  });

  it("équilibre des familles : au-delà de 3 plats de la même famille dans la semaine, une autre famille passe devant", () => {
    const [v1, v2, v3, v4] = ["v1", "v2", "v3", "v4"].map((s, i) => fresh(s, { protein_main: i % 2 ? "dinde" : "poulet" }));
    const porc = fresh("porc", { protein_main: "porc" });
    const usages = [use(v1!, 0, "diner"), use(v2!, 2, "diner"), use(v3!, 4, "diner")];
    const order = rank([v1!, v2!, v3!, v4!, porc], day(6), "diner", usages).map((c) => c.recipe.slug);
    expect(order.indexOf("porc")).toBeLessThan(order.indexOf("v4"));
  });

  it("rotation sur 8 semaines : le plat servi il y a le plus longtemps (ou jamais) passe devant", () => {
    const [x, y, z] = ["x", "y", "z"].map((s) => fresh(s, { protein_main: "boeuf" }));
    const at = addDays(WEEK, 1);
    const usages = [{ date: addDays(at, -21), slot: "diner" as const, recipeId: x!.id }, { date: addDays(at, -49), slot: "diner" as const, recipeId: y!.id }];
    expect(rank([x!, y!, z!], day(1), "diner", usages).map((c) => c.recipe.slug)).toEqual(["z", "y", "x"]);
  });

  it("charge réelle du batch d'un menu : une base partagée n'est comptée qu'une fois", () => {
    const poulet = base("base-poulet");
    const a = assembly("poulet-tomate", "base-poulet");
    const b = assembly("poulet-pesto", "base-poulet");
    const menu = generateWeekMenu({ weekStart: WEEK, days: week().map((d, i) => ({ ...d, batchAgeDays: i + 1 })), recipes: [poulet, a, b], history: [], batch: { maxWorkMin: 120 } });
    expect(weekBatchLoad(menu, [poulet, a, b])).toEqual(batchLoad([poulet as never], ["riz_basmati"]));
  });
});

describe("quantités de bases vues par le générateur (cuissons supplémentaires)", () => {
  const base = (slug: string, p: Partial<MenuRecipe> = {}): MenuRecipe =>
    recipe({
      slug, kind: "base", base_type: "proteine", base_yield_g: 1000, slots: [], batch_cooking: true, appliance: "cocotte_doufeu", prep_active_min: 10,
      temps_cuisson_autonome_min: 180, extra_tasks: [], storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 }, lego: { starch_options: [], instructions: "" }, ...p,
    });
  const assembly = (slug: string, baseSlug: string, grams: number): MenuRecipe =>
    recipe({
      slug, batch_cooking: false, appliance: "poele_fonte", prep_active_min: 8, temps_cuisson_autonome_min: 0, extra_tasks: [], storage: null,
      lego: { starch_options: ["riz_basmati"], instructions: "" }, yield_athlete_meals: 3, ingredients: [{ base: baseSlug, quantity: grams }],
    });
  const pick = (id: number) => ({ recipeId: id, relaxed: [] });
  const none = { recipeId: null, relaxed: [] };
  const menuOf = (dinners: (MenuRecipe | null)[]) =>
    Object.fromEntries(dinners.map((r, i) => [addDays(WEEK, i), { petit_dejeuner: none, dejeuner: none, collation: none, diner: r ? pick(r.id) : none }]));

  it("une fiche couvre un dîner de famille et ses boîtes : au-delà d'une fournée (+25 %), une cuisson de plus est comptée", () => {
    const porc = base("base-porc");
    const [a, b, c] = ["a", "b", "c"].map((s) => assembly(s, "base-porc", 600));
    const all = [porc, a!, b!, c!];
    // 2 plats × 600 g × marge 1,1 = 1320 g > 1250 g : 2 cuissons de 3 h à la Doufeu (dernier lancement après 180 min).
    const one = weekBatchLoad(menuOf([a!]), all);
    const two = weekBatchLoad(menuOf([a!, b!]), all);
    expect(one.launchedMin).toBeLessThan(60);
    expect(two.activeMin).toBe(one.activeMin + 10);
    expect(two.launchedMin).toBeGreaterThanOrEqual(180);
    // Le générateur le voit : le 2e plat sur la même base ne tient plus dans l'objectif, il passe après un plat sans base.
    const sans = recipe({ slug: "sans-base", batch_cooking: false, appliance: "wok_inox", prep_active_min: 10, temps_cuisson_autonome_min: 0, extra_tasks: [], storage: null, lego: { starch_options: ["riz_basmati"], instructions: "" } });
    const ranked = rankCandidates({
      recipes: [...all, sans], day: { date: addDays(WEEK, 2), isOffice: false, colors: colors("vert"), batchAgeDays: 3, cookFresh: true }, slot: "diner",
      usages: [{ date: WEEK, slot: "diner", recipeId: a!.id }], seed: WEEK, batch: { maxWorkMin: 120 },
    }).map((x) => x.recipe.slug);
    expect(ranked.indexOf("sans-base")).toBeLessThan(ranked.indexOf("b"));
  });

  it("mini-batch possible : une base à cuisson courte ne compte au batch que les repas jusqu'au mercredi", () => {
    const poulet = base("base-poulet", { appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 25 });
    const [a, b] = ["a", "b"].map((s) => assembly(s, "base-poulet", 700));
    const all = [poulet, a!, b!];
    // Lundi + vendredi : 2 cuissons sans mini-batch ; avec, la part du vendredi se cuit mercredi.
    const menu = menuOf([a!, null, null, null, b!]);
    expect(weekBatchLoad(menu, all).activeMin).toBe(weekBatchLoad(menuOf([a!]), all).activeMin + 10);
    expect(weekBatchLoad(menu, all, true).activeMin).toBe(weekBatchLoad(menuOf([a!]), all).activeMin);
    // Une sauce ou une cuisson longue ne passe jamais au mini-batch.
    const long = [base("base-poulet", { id: poulet.id }), a!, b!];
    expect(weekBatchLoad(menu, long, true).activeMin).toBe(weekBatchLoad(menu, long).activeMin);
  });

  it("soirs en trop d'un menu : dîner + boîte du lendemain au-delà du temps du soir, dîner plus long que le temps libre", () => {
    const f20 = recipe({ slug: "saute-20", batch_cooking: false, appliance: "wok_inox", prep_active_min: 20, temps_cuisson_autonome_min: 0 });
    const days = week().map((d, i) => ({ ...d, eveningMin: i === 0 ? 15 : 60, eveningFreeMin: i === 1 ? 0 : 150 }));
    expect(eveningOverflow(menuOf([f20]), days, [f20])).toBe(5);
    expect(eveningOverflow(menuOf([null, f20]), days, [f20])).toBe(10);
    expect(eveningOverflow(menuOf([null, null, f20]), days, [f20])).toBe(0);
  });
});

describe("viande rouge : 3 repas par semaine au maximum", () => {
  it("catalogue complet, 4 semaines : viande rouge ≤ 3 repas, charcuterie ≤ 1, le reste en volaille, fruits de mer et légumineuses", async () => {
    const { readFileSync } = await import("node:fs");
    const { RecipeFileSchema } = await import("./recipe.schema");
    const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 })) as unknown as MenuRecipe[];
    const byId = new Map(catalog.map((r) => [r.id, r]));
    let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
    for (let w = 0; w < 4; w++) {
      const start = addDays(WEEK, 7 * w);
      const days = week().map((d, i) => ({ ...d, date: addDays(start, i) }));
      const menu = generateWeekMenu({ weekStart: start, days, recipes: catalog, history });
      const uses = menuUsages(menu);
      const mainsOf = (ps: string[]) => uses.filter((u) => (u.slot === "dejeuner" || u.slot === "diner") && ps.includes(byId.get(u.recipeId)!.protein_main));
      // OMS : viande rouge (bœuf et porc) 2 repas au plus, charcuterie (jambon) 1 au plus, volaille / mer / légumineuses majoritaires.
      expect(mainsOf(["boeuf", "porc"]).length, `semaine ${start} : viande rouge`).toBeLessThanOrEqual(3);
      expect(mainsOf(["jambon"]).length, `semaine ${start} : charcuterie`).toBeLessThanOrEqual(1);
      expect(mainsOf(["poulet", "dinde", "crevettes", "moules", "mixte", "oeuf", "poisson"]).length, `semaine ${start} : volaille, mer, œufs, légumineuses, colin`).toBeGreaterThanOrEqual(9);
      expect(Object.values(menu).flatMap((d) => [d.dejeuner, d.diner]).every((p) => p.recipeId !== null && !p.relaxed.includes("viande_rouge_2x") && !p.relaxed.includes("charcuterie_1x"))).toBe(true);
      history = [...history, ...uses];
    }
  });
  it("4e repas de bœuf choisi à la main : signalé sur le menu", () => {
    const b1 = recipe({ slug: "boeuf-1", protein_main: "boeuf" }), b2 = recipe({ slug: "boeuf-2", protein_main: "boeuf" }), b3 = recipe({ slug: "boeuf-3", protein_main: "boeuf" });
    const p = recipe({ slug: "poulet-1", protein_main: "poulet" });
    const all = [b1, b2, b3, p];
    const days = week();
    const ranked = (usages: { date: string; slot: MealSlot; recipeId: number }[]) => rankCandidates({ recipes: all, day: days[4]!, slot: "diner", usages, seed: WEEK });
    const two = [{ date: WEEK, slot: "diner" as const, recipeId: b1.id }, { date: addDays(WEEK, 1), slot: "diner" as const, recipeId: b1.id }, { date: addDays(WEEK, 2), slot: "diner" as const, recipeId: b2.id }];
    const r = ranked(two);
    expect(r[0]!.recipe.slug).toBe("poulet-1");
    expect(r.find((c) => c.recipe.slug === "boeuf-3")!.relaxed).toContain("viande_rouge_2x");
    // Le porc compte comme viande rouge (OMS).
    const porc = recipe({ slug: "porc-1", protein_main: "porc" });
    expect(rankCandidates({ recipes: [...all, porc], day: days[4]!, slot: "diner", usages: two, seed: WEEK }).find((c) => c.recipe.slug === "porc-1")!.relaxed).toContain("viande_rouge_2x");
    // Deux repas de bœuf déjà prévus : le 3e n'est pas signalé.
    expect(ranked(two.slice(0, 2)).find((c) => c.recipe.slug === "boeuf-3")!.relaxed).not.toContain("viande_rouge_2x");
  });
});
