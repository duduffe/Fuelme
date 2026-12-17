import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COOKED_STARCH_CARB_RATIO, DAILY_PLATE_CARBS, STARCH_PER_MEAL } from "./constants";
import { generateWeekMenu, menuUsages, slotCarbTargets, type MenuDay } from "./menu";
import { allocateStock, basesBySlug, cutOfName, pantryIdeas, recipeCuts, cutById, SOS_IDEA_MAX_MIN, defaultMeatPlates, mealMeatG, recipeCut, stockByCut, subtractStock } from "./purchases";
import { RecipeFileSchema } from "./recipe.schema";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const byId = new Map(catalog.map((r) => [r.id, r]));
const bases = basesBySlug(catalog);
const WEEK = "2026-12-07";
const colors = (c: DayColor): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: c });
const days: MenuDay[] = (["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"] as DayColor[]).map((c, i) => ({
  date: addDays(WEEK, i), isOffice: i < 5, colors: colors(c), partnerPresent: { dejeuner: i >= 5, diner: true },
  carbs: slotCarbTargets(DAILY_PLATE_CARBS[c], { dejeuner: STARCH_PER_MEAL[c].value, diner: STARCH_PER_MEAL[c].value }, COOKED_STARCH_CARB_RATIO),
}));
const plates = (date: string, slot: MealSlot) => defaultMeatPlates(slot, days.find((d) => d.date === date)?.partnerPresent?.[slot] ?? true);
const cutsOf = (menu: ReturnType<typeof generateWeekMenu>) =>
  menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner").map((u) => recipeCut(byId.get(u.recipeId), bases)?.id ?? null);

const cutsAll = (menu: ReturnType<typeof generateWeekMenu>) =>
  menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner").flatMap((u) => recipeCuts(byId.get(u.recipeId), bases).map((c) => c.id));

describe("J'ai acheté : morceaux reconnus", () => {
  it("les achats de l'exemple et les morceaux des fiches", () => {
    const id = (n: string) => cutOfName(n)?.id ?? null;
    expect(id("Cuisses de poulet")).toBe("cuisses_poulet");
    expect(id("hauts de cuisse de poulet sans peau")).toBe("cuisses_poulet");
    expect(id("Rôti de volaille farci")).toBe("roti_volaille_farci");
    expect(id("rôti de bœuf")).toBe("roti_boeuf");
    expect(id("Rôti de porc")).toBe("roti_porc");
    expect(id("saucisses de Toulouse")).toBe("saucisses");
    expect(id("filets de poulet Bleu-Blanc-Cœur")).toBe("poulet");
    expect(id("rôti de filet de dinde")).toBe("roti_dinde");
    expect(id("sauté de dinde en cubes")).toBe("dinde");
    expect(id("filet mignon de porc en médaillons")).toBe("filet_mignon");
    expect(id("bœuf à braiser maigre en cubes")).toBe("boeuf_braiser");
    expect(id("steak haché 5 %")).toBe("boeuf_hache");
    // Charcuterie en tranches et produits de la mer : pas des achats du boucher suivis ici.
    expect(id("blanc de dinde en tranches")).toBeNull();
    expect(id("crevettes décortiquées")).toBeNull();
  });

  it("chaque achat de l'exemple a au moins une recette au catalogue ; rôti farci partageable (étiquette vérifiée)", () => {
    const have = new Set(catalog.filter((r) => !r.is_sos).map((r) => recipeCut(r)?.id));
    for (const c of ["cuisses_poulet", "roti_volaille_farci", "roti_boeuf", "roti_porc", "saucisses"]) expect(have.has(c), c).toBe(true);
    expect(catalog.find((r) => r.slug === "roti-volaille-farci-legumes-rotis")?.egg_status).toBe("aucun");
  });

  it("plat d'assemblage : le morceau de sa base protéine", () => {
    const bowl = catalog.find((r) => r.kind !== "base" && r.ingredients.some((i) => i.base && recipeCut(bases.get(i.base))?.id === "poulet"))!;
    expect(bowl).toBeDefined();
    expect(recipeCut(bowl)).toBeNull();
    expect(recipeCut(bowl, bases)?.id).toBe("poulet");
    expect(mealMeatG(bowl, 2, bases)).toBeGreaterThan(0);
  });

  it("viande d'un repas : assiette de la fiche × portions de viande des présents + supplément Athlète", () => {
    const roti = catalog.find((r) => r.slug === "roti-porc-four-carottes-moutarde")!;
    const fam = roti.ingredients.find((i) => i.scope === "famille" && recipeCut({ ingredients: [i] }))!.quantity;
    const ath = roti.ingredients.find((i) => i.scope === "athlete" && recipeCut({ ingredients: [i] }))!.quantity;
    const plate = fam / (roti.servings_famille + roti.yield_athlete_meals - 1);
    expect(mealMeatG(roti, 3)).toBeCloseTo(plate * 3 + ath / roti.yield_athlete_meals);
    // Athlète seule (boîte bureau) : une assiette.
    expect(mealMeatG(roti, 1)).toBeLessThan(mealMeatG(roti, 3));
    expect(defaultMeatPlates("diner", true)).toBe(3);
    expect(defaultMeatPlates("dejeuner", false)).toBe(1);
    expect(defaultMeatPlates("collation", true)).toBe(1);
  });
});

describe("J'ai acheté : le menu utilise les achats", () => {
  const base = { weekStart: WEEK, days, recipes: catalog, history: [] };

  it("rôti de porc acheté : au menu de la semaine ; sans achat, le générateur reste libre", () => {
    const stock = new Map([["roti_porc", 1500]]);
    const withStock = generateWeekMenu({ ...base, stock });
    expect(cutsOf(withStock)).toContain("roti_porc");
    // Un plat sert au plus 2 repas par semaine (diversité) : un dîner de famille au moins vient de l'achat.
    const alloc = allocateStock({ stock, menu: withStock, recipes: catalog, plates });
    const roti = catalog.find((r) => r.slug === "roti-porc-four-carottes-moutarde")!;
    expect(alloc[0]!.used).toBeGreaterThanOrEqual(Math.round(mealMeatG(roti, 1)));
    expect(alloc[0]!.used).toBeLessThanOrEqual(1500);
  });

  it("saucisses : jamais proposées sans achat, au menu quand on en a", () => {
    expect(cutsOf(generateWeekMenu(base))).not.toContain("saucisses");
    const withStock = generateWeekMenu({ ...base, stock: new Map([["saucisses", 800]]) });
    expect(cutsOf(withStock)).toContain("saucisses");
  });

  it("plusieurs achats (exemple de Florence) : chacun utilisé au moins une fois, aucun repas principal vide", () => {
    const stock = new Map([["cuisses_poulet", 1200], ["roti_boeuf", 1000], ["roti_porc", 1000], ["saucisses", 600]]);
    const menu = generateWeekMenu({ ...base, stock });
    const cuts = cutsOf(menu);
    for (const c of stock.keys()) expect(cuts, c).toContain(c);
    for (const d of days) for (const s of ["dejeuner", "diner"] as const) expect(menu[d.date]![s].recipeId, `${d.date} ${s}`).not.toBeNull();
  });

  it("achat du jeudi : les repas d'avant ne le consomment pas", () => {
    const stock = new Map([["roti_porc", 1500]]);
    const from = new Map([["roti_porc", addDays(WEEK, 3)]]);
    const menu = generateWeekMenu({ ...base, stock, stockFrom: from });
    const alloc = allocateStock({ stock, from, menu, recipes: catalog, plates });
    expect(alloc[0]!.meals.length).toBeGreaterThan(0);
    for (const m of alloc[0]!.meals) expect(m.date >= addDays(WEEK, 3), m.date).toBe(true);
    const early = Object.entries(menu).filter(([d]) => d < addDays(WEEK, 3)).flatMap(([, s]) => [s.dejeuner, s.diner]);
    expect(early.map((p) => recipeCut(byId.get(p.recipeId ?? -1), bases)?.id)).not.toContain("roti_porc");
  });

  it("stock épuisé : les repas suivants ne passent plus devant", () => {
    // 300 g de rôti de bœuf : moins qu'un dîner de famille → un seul repas au plus prend sur l'achat.
    const stock = new Map([["roti_boeuf", 300]]);
    const alloc = allocateStock({ stock, menu: generateWeekMenu({ ...base, stock }), recipes: catalog, plates });
    expect(alloc[0]!.used).toBeLessThanOrEqual(300);
    expect(alloc[0]!.meals.length).toBeLessThanOrEqual(2);
  });
});

describe("J'ai acheté : stock, répartition, courses", () => {
  it("stock d'une semaine : achats additionnés par morceau, autres semaines ignorées", () => {
    const s = stockByCut([
      { cut: "roti_porc", grams: 800, weekStart: WEEK },
      { cut: "roti_porc", grams: 400, weekStart: WEEK },
      { cut: "saucisses", grams: 600, weekStart: addDays(WEEK, 7) },
    ], WEEK);
    expect([...s]).toEqual([["roti_porc", 1200]]);
  });

  it("répartition chronologique, jamais au-delà de l'achat", () => {
    const roti = catalog.find((r) => r.slug === "roti-porc-four-carottes-moutarde")!;
    const menu = {
      [addDays(WEEK, 1)]: { dejeuner: { recipeId: roti.id } },
      [WEEK]: { diner: { recipeId: roti.id } },
    };
    const [a] = allocateStock({ stock: new Map([["roti_porc", 600]]), menu, recipes: catalog, plates });
    expect(a!.meals.map((m) => `${m.date}#${m.slot}`)).toEqual([`${WEEK}#diner`, `${addDays(WEEK, 1)}#dejeuner`]);
    expect(a!.used).toBe(600);
    expect(a!.meals[0]!.grams).toBe(Math.round(mealMeatG(roti, 3)));
  });

  it("courses : la viande déjà achetée est retirée de l'article du même morceau", () => {
    const res = subtractStock(
      [
        { name: "rôti de porc", quantity: 1300, unit: "g" },
        { name: "carottes en rondelles surgelées", quantity: 1000, unit: "g" },
        { name: "saucisses de Toulouse", quantity: 500, unit: "g" },
      ],
      new Map([["roti_porc", 1000], ["saucisses", 800]]),
    );
    expect(res.map((r) => [r.item.quantity, r.covered])).toEqual([[300, 1000], [1000, 0], [0, 500]]);
  });
});

describe("J'ai acheté : achats du conjoint (gnocchi, escalopes, jambon, quenelles, andouillettes)", () => {
  const id = (n: string) => cutOfName(n)?.id ?? null;
  const base = { weekStart: WEEK, days, recipes: catalog, history: [] };

  it("produits reconnus ; chacun a au moins une recette, partageable avec le conjoint", () => {
    expect(id("gnocchi à poêler")).toBe("gnocchi");
    expect(id("escalopes de poulet")).toBe("poulet");
    expect(id("jambon blanc supérieur dégraissé")).toBe("jambon");
    expect(id("quenelles de volaille")).toBe("quenelles");
    expect(id("andouillettes")).toBe("andouillettes");
    for (const c of ["gnocchi", "poulet", "jambon", "quenelles", "andouillettes"]) {
      const using = catalog.filter((r) => !r.is_sos && r.kind !== "base" && r.slots.includes("diner") && recipeCuts(r, bases).some((x) => x.id === c));
      expect(using.length, c).toBeGreaterThan(0);
      expect(using.some((r) => r.egg_status === "aucun"), c).toBe(true);
    }
  });

  it("une recette peut utiliser deux achats : gnocchi + escalopes, quenelles + jambon", () => {
    const g = catalog.find((r) => r.slug === "gnocchi-poeles-poulet-courgettes-tomates")!;
    expect(recipeCuts(g).map((c) => c.id).sort()).toEqual(["gnocchi", "poulet"]);
    // 600 g de gnocchi pour 4 assiettes : 150 g par assiette, selon les présents.
    expect(mealMeatG(g, 3, bases, "gnocchi")).toBeCloseTo(450);
    const q = catalog.find((r) => r.slug === "gratin-quenelles-jambon-brocoli")!;
    expect(recipeCuts(q).map((c) => c.id).sort()).toEqual(["jambon", "quenelles"]);
    const menu = { [WEEK]: { diner: { recipeId: q.id } } };
    const alloc = allocateStock({ stock: new Map([["quenelles", 400], ["jambon", 300]]), menu, recipes: catalog, plates });
    expect(alloc.map((a) => [a.cut.id, a.meals.length])).toEqual([["quenelles", 1], ["jambon", 1]]);
  });

  it("andouillettes : jamais sans achat ; gnocchi et quenelles achetés : au menu", () => {
    expect(cutById("andouillettes")?.onlyWhenBought).toBe(true);
    expect(cutsAll(generateWeekMenu(base))).not.toContain("andouillettes");
    // Chaque achat seul arrive au menu (ensemble, les plats complets sont plafonnés à 2 par semaine).
    for (const [c, g] of [["andouillettes", 600], ["gnocchi", 500], ["quenelles", 400]] as const)
      expect(cutsAll(generateWeekMenu({ ...base, stock: new Map([[c, g]]) })), c).toContain(c);
  });

  it("garde-manger SOS : reste d'un achat → recettes rapides qui l'utilisent, les plus courtes d'abord", () => {
    const ideas = pantryIdeas([{ cut: cutById("gnocchi")!, left: 500 }, { cut: cutById("jambon")!, left: 60 }, { cut: cutById("roti_boeuf")!, left: 800 }], catalog);
    expect(ideas.map((i) => i.cut.id)).toEqual(["gnocchi", "roti_boeuf"]); // 60 g de jambon : trop peu
    expect(ideas[0]!.recipes.map((r) => r.slug)).toContain("gnocchi-poeles-poulet-courgettes-tomates");
    for (const i of ideas) for (const r of i.recipes) expect(r.prep_active_min + r.temps_cuisson_autonome_min).toBeLessThanOrEqual(SOS_IDEA_MAX_MIN);
    expect(ideas[1]!.recipes).toEqual([]); // un rôti ne se cuit pas en 35 min
  });
});
