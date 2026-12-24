import { describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { addTestCatalog } from "../test-catalog.test-utils";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { weeklyMenus } from "../db/schema";
import { setSetting } from "../db/settings";
import { setOfficeDay, setWorkMode } from "./day";
import { chooseMeal, defaultMenuWeek, generateWeek, mealCandidates, getWeek, liveWeek, menuDays, menuHistory, recipesForDate, staleSlots, swapMeal, toggleShoppingItem } from "./menu";
import { deleteRecipe, listRecipes, saveRecipe } from "./recipes";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  addTestCatalog(h.db);
  return h.db;
};

describe("semaine cible", () => {
  it("lundi → jeudi : semaine en cours ; vendredi → dimanche : S+1", () => {
    expect(defaultMenuWeek("2026-12-03")).toBe("2026-11-30");
    expect(defaultMenuWeek("2026-12-04")).toBe("2026-12-07");
    expect(defaultMenuWeek("2026-12-06")).toBe("2026-12-07");
  });
});

describe("menu de la semaine (SQLite)", () => {
  it("génère, stocke courses + batch ; chaque plat au plus une préparation par semaine", () => {
    const db = fresh();
    const week = generateWeek(db, WEEK, NOW);
    expect(Object.keys(week.menu)).toHaveLength(7);
    const uses = new Map<number, number>();
    for (const d of Object.values(week.menu)) for (const p of Object.values(d)) if (p.recipeId !== null) uses.set(p.recipeId, (uses.get(p.recipeId) ?? 0) + 1);
    const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
    // Plats (déjeuner / dîner) : jamais plus de repas que le rendement d'une préparation, plus UNE portion
    // en plus pour une boîte bureau (plat du batch) ; petites prises : maximum hebdomadaire.
    for (const [id, n] of uses) {
      const r = byId.get(id)!;
      const main = r.slots.includes("dejeuner") || r.slots.includes("diner");
      expect(n, r.slug).toBeLessThanOrEqual(main ? Math.max(1, r.yield_athlete_meals) + (r.batch_cooking ? 1 : 0) : (r.weekly_max ?? Math.max(3, r.yield_athlete_meals)));
    }
    for (const d of Object.values(week.menu)) expect(d.dejeuner.recipeId !== null && d.dejeuner.recipeId === d.diner.recipeId).toBe(false);
    expect(getWeek(db, WEEK)?.shopping.groups.map((g) => g.store)).toContain("ferme_collonges");
    // Filet mignon : au plus 2 repas → au plus ~1,6 kg (2 repas en famille complète), jamais 8 kg.
    const filet = week.shopping.groups.flatMap((g) => g.items).find((i) => i.name.startsWith("filet mignon"));
    expect(filet?.quantity ?? 0).toBeLessThanOrEqual(1700);
    expect(week.batch.phases[0]!.tasks[0]?.label).toMatch(/^Filet mignon/);
  });

  it("seed minimal seul : la semaine n'est pas remplie de force (créneaux vides comptés)", async () => {
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
    const week = generateWeek(h.db, WEEK, NOW);
    const fm = listRecipes(h.db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    expect(Object.values(week.menu).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId === fm.id)).toHaveLength(2); // rendement 2, jamais de 3e fois dans la semaine (diversité)
    const { emptySlots } = await import("@/domain/menu");
    // Muffins au jambon (frigo) : 72 h max (cadre Riché) → lundi–mercredi seulement.
    expect(emptySlots(week.menu, menuDays(h.db, WEEK, NOW))).toMatchObject({ petit_dejeuner: 7, collation: 4 });
    const filet = week.shopping.groups.flatMap((g) => g.items).find((i) => i.name.startsWith("filet mignon"))!;
    // 3 repas (dîner en famille, boîte du mardi, déjeuner du mercredi avec les enfants) : préparation agrandie au prorata, pas doublée.
    expect(filet.quantity).toBeLessThanOrEqual(1600);
  });

  it("« Changer » cycle entre les recettes compatibles et conserve les cases cochées", () => {
    const db = fresh();
    saveRecipe(db, {
      slug: "boeuf-wok", title: "Bœuf sauté au wok", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "boeuf",
      appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0,
      ingredients: [{ name: "rumsteck", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 10 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    // Deux plats de plus que nécessaire : « Changer » a de quoi tourner sans répéter un plat de la semaine.
    for (const slug of ["poulet-citron", "dinde-paprika"])
      expect(saveRecipe(db, {
        slug, title: slug, slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: slug.startsWith("poulet") ? "poulet" : "dinde",
        appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0,
        ingredients: [{ name: "volaille", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" }],
        lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 10 },
        storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
      }), slug).toMatchObject({ ok: true });
    const week = generateWeek(db, WEEK, NOW);
    const key = week.shopping.groups[0]!.items[0]!.key;
    toggleShoppingItem(db, WEEK, key);
    const before = week.menu["2026-12-09"]!.diner.recipeId;
    const after = swapMeal(db, WEEK, "2026-12-09", "diner", NOW)!;
    expect(after.menu["2026-12-09"]!.diner.recipeId).not.toBe(before);
    expect(Object.values(after.menu["2026-12-10"]!).map((p) => p.recipeId)).toEqual(Object.values(week.menu["2026-12-10"]!).map((p) => p.recipeId));
    let again = after;
    for (let i = 0; i < 6 && again.menu["2026-12-09"]!.diner.recipeId !== before; i++) again = swapMeal(db, WEEK, "2026-12-09", "diner", NOW)!;
    expect(again.menu["2026-12-09"]!.diner.recipeId).toBe(before);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual(
      getWeek(db, WEEK)!.shopping.groups.flatMap((g) => g.items).some((i) => i.key === key) ? [key] : [],
    );
  });

  it("cocher / décocher un article", () => {
    const db = fresh();
    const key = generateWeek(db, WEEK, NOW).shopping.groups[0]!.items[0]!.key;
    toggleShoppingItem(db, WEEK, key);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual([key]);
    toggleShoppingItem(db, WEEK, key);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual([]);
  });

  it("historique 14 jours repris des semaines précédentes", () => {
    const db = fresh();
    generateWeek(db, "2026-11-30", NOW);
    generateWeek(db, "2026-11-23", NOW);
    const h = menuHistory(db, WEEK);
    expect(h.every((u) => u.date >= "2026-11-23" && u.date < WEEK)).toBe(true);
    expect(h.length).toBeGreaterThan(0);
  });

  it("créneau devenu incompatible (passage en Bureau) signalé", () => {
    const db = fresh();
    const week = generateWeek(db, WEEK, NOW);
    const recipes = listRecipes(db);
    expect(staleSlots(week.menu, menuDays(db, WEEK, NOW), recipes).size).toBe(0);
    // Samedi en Bureau : la collation et le déjeuner doivent être « boîte bureau » (filet mignon et muffins le sont) → toujours OK.
    setOfficeDay(db, "2026-12-12", true);
    expect(staleSlots(week.menu, menuDays(db, WEEK, NOW), recipes).size).toBe(0);
  });

  it("recettes du jour pour le tableau de bord", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const w = getWeek(db, WEEK)!.menu["2026-12-08"]!;
    const byId = new Map(listRecipes(db).map((r) => [r.id, r.slug]));
    expect(recipesForDate(db, "2026-12-08").diner?.slug).toBe(byId.get(w.diner.recipeId!));
    expect(recipesForDate(db, "2026-12-08").collation?.slug).toBe(byId.get(w.collation.recipeId!));
    expect(recipesForDate(db, "2026-12-08").diner).toBeDefined();
    expect(recipesForDate(db, "2026-12-20")).toEqual({});
  });

  it("courses et batch recalculés à la volée quand une journée change de couleur", async () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    // Tous les féculents Lego (plusieurs féculents possibles selon les plats de la semaine).
    const riz = (w: ReturnType<typeof liveWeek>) => w!.shopping.groups.flatMap((g) => g.items).filter((i) => i.name.includes("pour une personne")).reduce((t, i) => t + i.quantity, 0);
    const before = riz(liveWeek(db, WEEK, NOW));
    const { workouts } = await import("../db/schema");
    db.insert(workouts).values({ eventId: "big", date: "2026-12-09", startTime: "09:00", title: "Sortie longue", discipline: "ride", durationMin: 180, tssPlanned: 160 }).run();
    expect(riz(liveWeek(db, WEEK, NOW))).toBeGreaterThan(before);
  });

  it("supprimer une recette la retire des menus enregistrés", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    expect(Object.values(getWeek(db, WEEK)!.menu).some((d) => d.diner.recipeId === fm.id || d.dejeuner.recipeId === fm.id)).toBe(true);
    deleteRecipe(db, fm.id);
    expect(Object.values(getWeek(db, WEEK)!.menu).some((d) => Object.values(d).some((p) => p.recipeId === fm.id))).toBe(false);
  });

  it("régénérer la semaine en cours garde les jours déjà passés", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const monday = getWeek(db, WEEK)!.menu[WEEK]!;
    saveRecipe(db, {
      slug: "boeuf-wok", title: "Bœuf sauté au wok", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "boeuf",
      appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0,
      ingredients: [{ name: "rumsteck", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 10 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    const regen = generateWeek(db, WEEK, { date: "2026-12-09", time: "10:00" });
    expect(regen.menu[WEEK]!.diner.recipeId).toBe(monday.diner.recipeId);
    expect(Object.values(regen.menu).some((d) => d.diner.recipeId !== monday.diner.recipeId)).toBe(true);
  });

  it("choisir un plat : refus d'un plat incompatible, choix gardé à la régénération puis abandonné s'il devient incompatible", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const muffins = listRecipes(db).find((r) => r.slug === "muffins-sales-jambon-brocoli")!; // collation, « Sans conjoint »
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    expect(chooseMeal(db, WEEK, "2026-12-08", "diner", muffins.id, NOW)).toBe("incompatible");
    expect(mealCandidates(db, WEEK, "2026-12-08", "diner", NOW)!.candidates.length).toBeGreaterThan(0);
    // Filet mignon (rendement 2) : une boîte bureau peut prendre UNE portion en plus, pas deux.
    const fmUses = Object.values(getWeek(db, WEEK)!.menu).flatMap((d) => [d.dejeuner, d.diner]).filter((p) => p.recipeId === fm.id).length;
    const friday = getWeek(db, WEEK)!.menu["2026-12-11"]!;
    if (fmUses >= 3 && friday.dejeuner.recipeId !== fm.id && friday.diner.recipeId !== fm.id) expect(chooseMeal(db, WEEK, "2026-12-11", "dejeuner", fm.id, NOW)).toBe("incompatible");
    // Fraîcheur : sous vide 5 jours après le batch du dimanche → plus servi le samedi (J+6).
    expect(chooseMeal(db, WEEK, "2026-12-12", "dejeuner", fm.id, NOW)).toBe("incompatible");
    // On libère une place en retirant ses usages, puis on le choisit à la main.
    const w0 = getWeek(db, WEEK)!;
    for (const d of Object.values(w0.menu)) for (const k of ["dejeuner", "diner"] as const) if (d[k].recipeId === fm.id) d[k] = { recipeId: null, relaxed: [] };
    db.update(weeklyMenus).set({ meals: w0.menu }).run();
    const res = chooseMeal(db, WEEK, "2026-12-11", "dejeuner", fm.id, NOW);
    expect(res).not.toBe("incompatible");
    expect(getWeek(db, WEEK)!.menu["2026-12-11"]!.dejeuner).toMatchObject({ recipeId: fm.id, manual: true });
    expect(generateWeek(db, WEEK, NOW).menu["2026-12-11"]!.dejeuner).toMatchObject({ recipeId: fm.id, manual: true });
    // Quiche « Sans conjoint » au déjeuner d'un mardi au Bureau (conjoint absent) → gardée ;
    // mardi repassé en Télétravail (déjeuner partagé) → abandonnée à la régénération.
    const quiche = saveRecipe(db, {
      slug: "quiche-test", title: "Quiche lorraine", slots: ["dejeuner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "jambon",
      office_friendly: true, egg_status: "athlete_seule", appliance: "four_180", oven_temp_c: 180, prep_active_min: 15, temps_cuisson_autonome_min: 35,
      ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 12 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    expect(quiche).toMatchObject({ ok: true });
    const qid = listRecipes(db).find((r) => r.slug === "quiche-test")!.id;
    expect(chooseMeal(db, WEEK, "2026-12-08", "dejeuner", qid, NOW)).not.toBe("incompatible");
    expect(generateWeek(db, WEEK, NOW).menu["2026-12-08"]!.dejeuner).toMatchObject({ recipeId: qid, manual: true });
    setOfficeDay(db, "2026-12-08", false);
    const regen = generateWeek(db, WEEK, NOW).menu["2026-12-08"]!.dejeuner;
    expect(regen.recipeId).not.toBe(qid);
    expect(regen.manual).toBeUndefined();
  });
});

const addAssembly = (db: ReturnType<typeof fresh>, midweek = false) => {
  // Étapes 3 et 5 : sans mini-batch du mercredi (testé à part).
  setSetting(db, "midweek_batch", midweek);
  expect(saveRecipe(db, {
    slug: "base-poulet-roti-nature", title: "Poulet rôti nature (base)", kind: "base", base_type: "proteine", base_yield_g: 900,
    protein_main: "poulet", appliance: "four_180", oven_temp_c: 180, prep_active_min: 5, temps_cuisson_autonome_min: 35,
    ingredients: [{ name: "filets de poulet fermier", quantity: 1200, unit: "g", store: "ferme_collonges", scope: "famille" }],
    macros_athlete: { protein_g: 31, carbs_g: 0, fat_g: 4 }, storage: { mode: "sous_vide", keeps_days: 5 }, slots: [], allowed_colors: ["vert", "jaune", "rouge"],
  })).toMatchObject({ ok: true });
  expect(saveRecipe(db, {
    slug: "poulet-tomate-assemblage", title: "Poulet sauce tomate-basilic", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"],
    protein_main: "poulet", appliance: "poele_fonte", prep_active_min: 10, temps_cuisson_autonome_min: 0, batch_cooking: false,
    ingredients: [
      { name: "poulet rôti nature", quantity: 450, unit: "g", store: "gms", scope: "famille", base: "base-poulet-roti-nature" },
      { name: "coulis de tomate", quantity: 300, unit: "g", store: "gms", scope: "famille" },
    ],
    lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 8, fat_g: 9 },
    storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
  })).toMatchObject({ ok: true });
};

describe("bases du batch dans les courses et le batch (SQLite)", () => {
  it("un plat d'assemblage au menu : la base est cuite au batch et ses ingrédients crus partent dans les courses", () => {
    const db = fresh();
    addAssembly(db);
    const plat = listRecipes(db).find((r) => r.slug === "poulet-tomate-assemblage")!;
    const placed = () => Object.values(getWeek(db, WEEK)!.menu).some((d) => d.diner.recipeId === plat.id);
    generateWeek(db, WEEK, NOW);
    // Placé par le générateur, ou choisi à la main un soir compatible.
    for (const date of ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) if (!placed()) chooseMeal(db, WEEK, date, "diner", plat.id, NOW);
    expect(placed()).toBe(true);
    const w = getWeek(db, WEEK)!;
    const items = w.shopping.groups.flatMap((g) => g.items);
    expect(items.find((i) => i.name === "poulet rôti nature")).toBeUndefined();
    expect(items.find((i) => i.name === "filets de poulet fermier")!.sources[0]).toMatch(/^Base : Poulet rôti nature \(base\)/);
    const labels = w.batch.phases.flatMap((p) => p.tasks.map((t) => t.label));
    expect(labels.some((l) => /^Poulet rôti nature \(base\) — .* cuits pour la semaine$/.test(l))).toBe(true);
    expect(w.batch.dishes?.find((d) => d.slug === "base-poulet-roti-nature")?.base?.users).toContain("Poulet sauce tomate-basilic");
  });

  it("étape 5 : le soir du plat d'assemblage, « finir avec la base » ; la veille d'une portion congelée, « sortir N g »", async () => {
    const { baseThawFor, eveningTasksFor } = await import("../eveningTasks");
    const db = fresh();
    addAssembly(db);
    const plat = listRecipes(db).find((r) => r.slug === "poulet-tomate-assemblage")!;
    const dinnerDate = () => Object.entries(getWeek(db, WEEK)!.menu).find(([, d]) => d.diner.recipeId === plat.id)?.[0];
    generateWeek(db, WEEK, NOW);
    for (const date of ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) if (!dinnerDate()) chooseMeal(db, WEEK, date, "diner", plat.id, NOW);
    const date = dinnerDate()!;
    const { tasks } = eveningTasksFor(db, date);
    expect(tasks).toContainEqual(expect.objectContaining({ kind: "diner", text: "Dîner : finir « Poulet sauce tomate-basilic » avec « Poulet rôti nature (base) » (≈ 10 min)", min: 10 }));
    // Portions servies depuis le congélateur : annoncées la veille, au gramme près du plan de batch.
    const frozen = getWeek(db, WEEK)!.batch.dishes?.find((d) => d.slug === "base-poulet-roti-nature")?.base?.frozenByDate ?? {};
    // Base sous vide 5 j : la portion du samedi part au congélateur.
    expect(Object.keys(frozen).length).toBeGreaterThan(0);
    for (const [day, grams] of Object.entries(frozen)) {
      const eve = addDays(day, -1);
      expect(baseThawFor(db, eve).frozenBases).toContainEqual({ title: "Poulet rôti nature (base)", grams });
      expect(tasksText(eveningTasksFor(db, eve).tasks)).toContain(`du congélateur (pour demain)`);
    }
  });
});

const tasksText = (tasks: readonly { text: string }[]) => tasks.map((t) => t.text).join("\n");

describe("étape 4 bis : mini-batch du mercredi (SQLite)", () => {
  it("dîner du jeudi sur une base : poulet cuit mercredi soir, rappel mardi soir, courses annotées ; désactivable", async () => {
    const { eveningTasksFor } = await import("../eveningTasks");
    const db = fresh();
    addAssembly(db, true);
    const plat = listRecipes(db).find((r) => r.slug === "poulet-tomate-assemblage")!;
    generateWeek(db, WEEK, NOW);
    // Plat d'assemblage (un dîner par semaine) servi du jeudi au dimanche : placé par le générateur, sinon jeudi.
    const dinnerDates = () => Object.entries(getWeek(db, WEEK)!.menu).filter(([, d]) => d.diner.recipeId === plat.id).map(([date]) => date);
    if (!dinnerDates().some((d) => d > "2026-12-09")) {
      for (const date of dinnerDates()) swapMeal(db, WEEK, date, "diner", NOW);
      expect(chooseMeal(db, WEEK, "2026-12-10", "diner", plat.id, NOW)).not.toBe("incompatible");
    }
    const served = dinnerDates();
    expect(served).toHaveLength(1);
    const w = getWeek(db, WEEK)!;
    expect(w.batch.midweek).toMatchObject({ date: "2026-12-09", items: [{ slug: "base-poulet-roti-nature", dates: served, protein: true }] });
    const grams = w.batch.midweek!.items[0]!.cookedG;
    expect(grams).toBeGreaterThan(0);
    // Rien au batch du dimanche pour cette base (servie seulement jeudi).
    expect(w.batch.phases.flatMap((p) => p.tasks).some((t) => t.recipeSlug === "base-poulet-roti-nature")).toBe(false);
    expect(tasksText(eveningTasksFor(db, "2026-12-09").tasks)).toContain(`Mini-batch : cuire ${grams} g de « Poulet rôti nature (base) » pour jeudi → dimanche`);
    expect(tasksText(eveningTasksFor(db, "2026-12-08").tasks)).toContain("Mini-batch demain (« Poulet rôti nature (base) ») : viande crue au frigo ce soir");
    const items = w.shopping.groups.flatMap((g) => g.items);
    expect(items.find((i) => i.name === "filets de poulet fermier")!.sources[0]).toMatch(/dont \d+ g au mini-batch de mercredi\)$/);
    // Réglage désactivé : la base revient au batch du dimanche.
    setSetting(db, "midweek_batch", false);
    const live = liveWeek(db, WEEK, NOW)!;
    expect(live.batch.midweek).toBeUndefined();
    expect(live.batch.phases.flatMap((p) => p.tasks).some((t) => t.recipeSlug === "base-poulet-roti-nature")).toBe(true);
  });
});



describe("temps du soir dans le contexte du menu", () => {
  it("chaque jour porte son temps de cuisine du soir, celui de la veille (sauf lundi) et le Bureau du lendemain", () => {
    const db = fresh();
    const days = menuDays(db, WEEK, NOW);
    for (const d of days) expect(d.eveningMin).toBeGreaterThanOrEqual(15);
    expect(days[0]!.prevEveningMin).toBeUndefined();
    expect(days[3]!.prevEveningMin).toBe(days[2]!.eveningMin);
    expect(days[6]!.nextDayOffice).toBe(false);
    expect(days.slice(0, 6).map((d) => d.nextDayOffice)).toEqual(days.slice(1).map((d) => d.isOffice));
  });
});

describe("cadre Riché : fenêtres avant séance dure et compétition (SQLite)", () => {
  it("VO2max mercredi 18h → dîner de mardi et déjeuner de mercredi ; course dimanche 9h → depuis vendredi 9h", async () => {
    const db = fresh();
    const { workouts } = await import("../db/schema");
    db.insert(workouts).values({ eventId: "vo2", date: "2026-12-09", startTime: "18:00", title: "Vélo VO2max 5×4", discipline: "ride", durationMin: 60, tssPlanned: 70 }).run();
    db.insert(workouts).values({ eventId: "race", date: "2026-12-13", startTime: "09:00", title: "Triathlon M", discipline: "run", durationMin: 150, tssPlanned: 180, isRace: true }).run();
    const days = menuDays(db, WEEK, NOW);
    const at = (i: number) => days[i]!;
    expect(at(1).preEffort).toMatchObject({ diner: "Vélo VO2max 5×4" });
    expect(at(1).preEffort?.dejeuner).toBeUndefined();
    expect(at(2).preEffort).toMatchObject({ dejeuner: "Vélo VO2max 5×4" });
    expect(at(2).preEffort?.diner).toBeUndefined();
    expect(at(3).raceSoon ?? {}).toEqual({});
    expect(at(4).raceSoon).toMatchObject({ dejeuner: "Triathlon M", diner: "Triathlon M" });
    expect(at(5).raceSoon).toMatchObject({ petit_dejeuner: "Triathlon M", diner: "Triathlon M" });
    expect(at(5).preEffort).toMatchObject({ diner: "Triathlon M" });
    expect(at(6).raceSoon).toMatchObject({ petit_dejeuner: "Triathlon M" });
  });

  it("course B : pas d'approche de 48 h, seulement la digestion douce des 24 h avant", async () => {
    const db = fresh();
    const { workouts } = await import("../db/schema");
    db.insert(workouts).values({ eventId: "race", date: "2026-12-13", startTime: "09:00", title: "10 km B", discipline: "run", durationMin: 50, tssPlanned: 60, isRace: true, raceCategory: "B" }).run();
    const days = menuDays(db, WEEK, NOW);
    expect(days.some((d) => Object.keys(d.raceSoon ?? {}).length > 0)).toBe(false);
    expect(days[5]!.preEffort).toMatchObject({ diner: "10 km B" });
  });
});

describe("audit par scénarios : déplacement et batch réel", () => {
  it("déplacement : le soir est compté au minimum (conjoint seul), le dîner se limite à une finition", () => {
    const db = fresh();
    const before = menuDays(db, WEEK, NOW)[1]!;
    setWorkMode(db, addDays(WEEK, 1), "travel");
    const after = menuDays(db, WEEK, NOW);
    expect(before.eveningMin).toBeGreaterThan(15);
    expect(after[1]!.eveningMin).toBe(15);
    // La boîte du lendemain (assemblée ce soir-là) est contrôlée sur le même minimum.
    expect(after[2]!.prevEveningMin).toBe(15);
  });

  it("le batch réel (quantités, fournées) reste dans l'objectif : menu régénéré avec un budget réduit sinon", () => {
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    for (const goal of [120, 90]) {
      setSetting(h.db, "batch_work_max_min", goal);
      const week = generateWeek(h.db, WEEK, NOW);
      expect(Object.values(week.menu).every((d) => d.dejeuner.recipeId !== null && d.diner.recipeId !== null)).toBe(true);
      expect(Math.max(week.batch.activeMin, week.batch.launchedMin ?? 0), `objectif ${goal}`).toBeLessThanOrEqual(goal);
    }
  }, 30_000);
});
