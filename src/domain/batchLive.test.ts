import { describe, expect, it } from "vitest";
import { scheduleBatch } from "./batch";
import { batchLive, batchOrders, batchSpan, shortNames, spanText, type BatchRun } from "./batchLive";
import { RecipeSchema, type RecipeInput } from "./recipe.schema";
import type { Preparation } from "./shopping";

const WEEK = "2027-01-04";
const T0 = Date.UTC(2027, 0, 3, 13, 30);
const min = (m: number) => T0 + m * 60_000;

let id = 0;
const dish = (slug: string, over: Partial<RecipeInput>, meals: Preparation["meals"] = [{ date: "2027-01-05", slot: "dejeuner", weight: 1 }]): Preparation => {
  const recipe = RecipeSchema.parse({
    slug, title: slug, slots: ["diner"], allowed_colors: ["vert"], protein_main: "dinde", appliance: "monsieur_cuisine", prep_active_min: 10, temps_cuisson_autonome_min: 25,
    ingredients: [{ name: "dinde hachée", quantity: 500, unit: "g", store: "ferme_collonges", scope: "famille" }],
    lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 0, fat_g: 8 }, storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 }, ...over,
  });
  return { recipe: { ...recipe, id: ++id }, occurrences: 1, preparations: 1, meals };
};
const CHILI = dish("chili", {
  title: "Chili doux de dinde, haricots rouges et poivrons", kids_task: "Rincer les haricots rouges",
  steps_md: "Oignons 3 min dans le bol, puis la dinde 5 min.\nTomates, épices : 25 min à 100 °C.\nHaricots rouges rincés 5 min avant la fin.\nCrème en fin de cuisson.",
});
const SOUPE = dish("soupe", { title: "Soupe de courge", kids_task: "Ciseler le persil", steps_md: "Courge, bouillon : 20 min à 100 °C.\nMixer 1 min vitesse 8.\nPersil ciselé avant de fermer.", temps_cuisson_autonome_min: 20 });
const ROTI = dish("roti", { title: "Poulet rôti nature", appliance: "four_180", oven_temp_c: 180, prep_active_min: 5, temps_cuisson_autonome_min: 40, steps_md: "Filets sur une plaque, huile, sel.\nFour 180 °C, 40 min." });

function kitchen(dishes: readonly Preparation[], done: BatchRun["done"] = []) {
  const plan = scheduleBatch({ preparations: dishes, starchCookedG: new Map() });
  const orders = batchOrders(plan, new Map(dishes.map((d) => [d.recipe.slug, d.recipe])));
  const tapped = [...done];
  return {
    plan, orders,
    /** « C'est lancé », « C'est fait » : tant de minutes après le début. */
    tap(step: string, m: number) { tapped.push({ id: step, at: min(m) }); return this; },
    at: (m: number) => batchLive(plan, orders, { week: WEEK, startedAt: T0, done: tapped }, min(m)),
  };
}
const ids = (events: readonly { id: string }[]) => events.map((e) => e.id);

describe("une étape à la fois", () => {
  it("la première étape reste à l'écran tant qu'elle n'est pas faite, même en retard ; l'heure de fin recule", () => {
    const k = kitchen([CHILI, ROTI]);
    const first = k.at(0);
    expect(first).toMatchObject({ n: 1, total: 4, waitUntil: null, finished: false, step: { id: "roti#0", title: "Poulet rôti nature", activeMin: 5, cooksFor: 40 } });
    expect(first.step!.lines[0]!.text).toBe("Règle le four sur 180 °C.");
    const late = k.at(60);
    expect(late.step!.id).toBe("roti#0");
    expect(late.endsAt).toBeGreaterThan(first.endsAt);
  });

  it("« C'est lancé » : la suite s'affiche, le rappel compte à partir de cette heure-là", () => {
    const live = kitchen([CHILI, ROTI]).tap("roti#0", 12).at(12);
    expect(live).toMatchObject({ n: 2, step: { id: "chili#0", title: "Chili doux de dinde" } });
    expect(live.coming).toEqual([{ id: "roti#0!fin", at: min(52), title: "C'est cuit : poulet rôti nature", lines: ["Sors du four : poulet rôti nature.", "Éteins le four."], end: true }]);
    expect(live.step!.ingredients).toEqual(["500 g de dinde hachée"]);
  });

  it("ajout en cours de cuisson, puis fin : chacun à son heure, avec ses gestes", () => {
    const k = kitchen([CHILI, SOUPE]).tap("soupe#0", 10).tap("chili#0", 45);
    expect(k.at(45).coming.map((e) => [e.id, (e.at - T0) / 60_000])).toEqual([["chili#0!0", 65], ["chili#0!fin", 70]]);
    const late = k.at(66);
    expect(late.due).toEqual([{ id: "chili#0!0", at: min(65), title: "Chili doux de dinde", lines: ["Ajoute : haricots rouges rincés, 5 min de plus."] }]);
    expect(ids(k.tap("chili#0!0", 66).at(66).due)).toEqual([]);
  });

  it("rien à faire : l'heure de reprise ; « Déjà cuit » reprend tout de suite, « 5 min de plus » la repousse", () => {
    const k = () => kitchen([ROTI]).tap("roti#0", 5);
    expect(k().at(10)).toMatchObject({ waitUntil: min(45), step: { id: "roti#assemblage" } });
    expect(k().tap("roti#0!fin", 30).at(30)).toMatchObject({ waitUntil: null, due: [], step: { id: "roti#assemblage" } });
    expect(k().tap("roti#0!plus", 46).at(47)).toMatchObject({ waitUntil: min(51), due: [] });
  });

  it("deux plats, un seul bol : le second attend la vraie fin du premier", () => {
    const k = kitchen([CHILI, SOUPE]);
    const first = k.at(0).step!.id;
    const second = first === "chili#0" ? "soupe#0" : "chili#0";
    const end = (k.tap(first, 30).at(30).coming.find((e) => e.id === `${first}!fin`)!.at - T0) / 60_000;
    expect(end).toBeGreaterThan(45);
    const live = k.at(31);
    expect(live.step!.id).toBe(second);
    expect(live.waitUntil).toBe(min(end));
  });
});

describe("mettre en boîtes et ranger", () => {
  it("sortir le plat et le mettre en boîtes : une seule carte, les boîtes nommées", () => {
    const live = kitchen([CHILI]).tap("chili#0", 10).tap("chili#0!0", 30).at(35);
    expect(live.due).toEqual([]);
    expect(live.step).toMatchObject({ title: "Mets en boîtes : chili doux de dinde", cooksFor: null });
    expect(live.step!.lines.map((l) => l.text)).toEqual(["Ajoute : crème.", "Ta boîte de mardi midi : tout le plat, au frigo.", "Écris le jour sur chaque boîte."]);
  });
  it("les boîtes tiédissent 30 min : la mise en boîtes suivante les range, sinon un rappel", () => {
    const k = kitchen([CHILI, ROTI]).tap("roti#0", 5).tap("chili#0", 15).tap("chili#0!0", 35).tap("chili#assemblage", 42);
    expect(k.at(46).step!.lines.at(-1)!.text).toBe("Range « Chili doux de dinde » : au frigo.");
    const end = k.tap("roti#assemblage", 50).at(50);
    expect(end).toMatchObject({ finished: true, step: null });
    expect(end.coming).toEqual([{ id: "roti#assemblage!ranger", at: min(80), title: "Range les boîtes", lines: ["« Poulet rôti nature » : au frigo."] }]);
    expect(k.tap("roti#assemblage!ranger", 80).at(80)).toMatchObject({ due: [], coming: [] });
  });
  it("l'atelier des enfants vient à l'étape où il se fait", () => {
    const k = kitchen([SOUPE]);
    expect(k.at(0).step!.kids).toBeNull();
    expect(k.tap("soupe#0", 10).at(40).step!.kids).toBe("Ciseler le persil");
    expect(kitchen([CHILI]).at(0).step!.kids).toBeNull(); // « Rincer les haricots » : ils s'ajoutent 5 min avant la fin
  });
  it("contient des œufs : c'est dit à la cuisson et sur les boîtes", () => {
    const eggs = dish("lentilles", { title: "Salade de lentilles", egg_status: "athlete_seule", ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "athlete" }, { name: "lentilles vertes", quantity: 200, unit: "g", store: "gms", scope: "famille" }], steps_md: "Lentilles : 25 min à 100 °C." });
    const k = kitchen([eggs]);
    const warned = (m: number) => k.at(m).step!.lines.some((l) => l.text === "Contient des œufs : rien pour ton conjoint.");
    expect(warned(0)).toBe(true);
    k.tap("lentilles#0", 10);
    expect(warned(40)).toBe(true);
  });
});

describe("four coupé en deux", () => {
  const AIRFRY = dish("aubergines", { title: "Aubergines croustillantes", appliance: "air_fry", oven_temp_c: 200, prep_active_min: 5, temps_cuisson_autonome_min: 20, steps_md: "Aubergines en dés.\nAir Fry 200 °C, 20 min." });
  it("la plaque de séparation se glisse une seule fois, puis chaque moitié a son réglage", () => {
    const k = kitchen([ROTI, AIRFRY]);
    expect(k.at(0).step).toMatchObject({ id: "aubergines#0", half: "haut" });
    expect(k.at(0).step!.lines.map((l) => l.text).slice(0, 2)).toEqual(["Glisse la plaque de séparation dans le four.", "Règle la moitié du haut du four sur Air Fry, 200 °C."]);
    const second = k.tap("aubergines#0", 5).at(5).step!;
    expect(second).toMatchObject({ id: "roti#0", half: "bas" });
    expect(second.lines[0]!.text).toBe("Règle la moitié du bas du four sur 180 °C.");
    expect(k.tap("roti#0", 10).at(10).coming.map((e) => e.lines.at(-1))).toEqual(["Éteins cette moitié du four.", "Éteins le four."]);
  });
});

describe("noms courts et durée annoncée", () => {
  it("le nom s'arrête au premier mot de trop, sauf si deux plats se confondent", () => {
    expect(shortNames(["Porc braisé chinois au soja et champignons", "Poulet rôti nature (base)", "Poulet à la romaine, artichauts et menthe"])).toEqual(["Porc braisé chinois", "Poulet rôti nature", "Poulet à la romaine"]);
    expect(new Set(shortNames(["Dinde au four et carottes", "Dinde au four, brocoli et riz"])).size).toBe(2);
  });
  it("jusqu'à quand elle cuisine, puis les retours en cuisine", () => {
    expect(spanText({ untilMin: 133, returns: [], totalMin: 133 }, 14 * 60 + 30)).toBe("Tu cuisines jusqu'à 16 h 45.");
    expect(spanText({ untilMin: 120, returns: [{ atMin: 180, min: 25 }, { atMin: 225, min: 5 }], totalMin: 230 }, 14 * 60 + 30)).toBe("Tu cuisines jusqu'à 16 h 30, puis 25 min à 17 h 30 et 5 min à 18 h 15.");
    // Pause dîner de 19 h 30 à 20 h : ce qui vient après est décalé d'autant.
    expect(spanText({ untilMin: 120, returns: [{ atMin: 145, min: 5 }], totalMin: 150 }, 19 * 60 + 10, { from: 19 * 60 + 30, to: 20 * 60 })).toBe("Tu cuisines jusqu'à 21 h 40, puis 5 min à 22 h 05.");
    const k = kitchen([ROTI]);
    // 5 min pour lancer, 40 min au four sans rien faire, 5 min de boîtes.
    expect(batchSpan(k.plan, k.orders)).toEqual({ untilMin: 5, returns: [{ atMin: 45, min: 5 }], totalMin: 50 });
  });
});
