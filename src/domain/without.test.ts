import { describe, expect, it } from "vitest";
import { cruditeFor } from "./crudites";
import { avoidedIn, guestsAvoid, isAvoided, parseFoods, withoutText, type FoodRecipe } from "./without";

const none = new Map<string, FoodRecipe>();
const dish = (title: string, names: string[], more: Partial<FoodRecipe> = {}): FoodRecipe => ({ title, slug: title, ingredients: names.map((name) => ({ name })), ...more });

describe("« sans » : ce qui est saisi", () => {
  it("phrase libre, familles, doublons", () => {
    expect(parseFoods(["Semaine sans crevette", "crevettes"])).toEqual(["crevettes"]);
    expect(parseFoods(["sans crustacés, ni de la coriandre et du lactose"])).toEqual(["fruits de mer", "coriandre", "lait"]);
    expect(parseFoods(["l'ail", "les champignons", "  ", "a"])).toEqual(["ail", "champignons"]);
    expect(parseFoods(["dinde", "laitue", "pas de poisson", "endives", "lait"])).toEqual(["dinde", "laitue", "poisson", "endives", "lait"]);
  });
  it("lisible", () => {
    expect(withoutText([])).toBe("");
    expect(withoutText(["crevettes"])).toBe("sans crevettes");
    expect(withoutText(["crevettes", "porc", "œufs"])).toBe("sans crevettes, porc ni œufs");
  });
});

describe("« sans » : ce que le plat contient", () => {
  it("dans les ingrédients, pas seulement le titre", () => {
    expect(avoidedIn(dish("Wok express", ["crevettes crues décortiquées"]), ["crevettes"], none)).toBe("crevettes");
    expect(avoidedIn(dish("Wok express", ["filets de poulet"]), ["crevettes"], none)).toBeNull();
    expect(avoidedIn(dish("Moules marinières", ["moules de bouchot"]), ["fruits de mer"], none)).toBe("fruits de mer");
  });
  it("dans les bases du batch et le féculent servi", () => {
    const bases = new Map([["sauce", dish("Sauce maison", ["moutarde", "crème légère 15 %"])]]);
    const r: FoodRecipe = { title: "Poulet", slug: "p", ingredients: [{ name: "sauce", base: "sauce" }], lego: { starch_options: ["pates_semi_completes", "riz_basmati"] } };
    expect(avoidedIn(r, ["lait"], bases)).toBe("lait");
    expect(avoidedIn(r, ["moutarde"], bases)).toBe("moutarde");
    expect(avoidedIn(r, ["gluten"], bases)).toBe("gluten");
    expect(avoidedIn({ ...r, starch_included: true }, ["gluten"], bases)).toBeNull();
  });
  it("le skyr en dessert de l'Athlète ne compte pas pour ses invités", () => {
    const r: FoodRecipe = { title: "Poulet", slug: "p", ingredients: [{ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", scope: "athlete" }] };
    expect(avoidedIn(r, ["lait"], none)).toBe("lait");
    expect(avoidedIn(r, ["lait"], none, true)).toBeNull();
  });
  it("fruits secs : séchés et à coque séparés, « fruits secs » écrit à la main écarte les deux", () => {
    expect(parseFoods(["sans fruits secs"])).toEqual(["fruits séchés", "fruits à coque"]);
    const tajine = dish("Tajine de poulet", ["pruneaux dénoyautés"]);
    expect(avoidedIn(tajine, ["fruits séchés"], none)).toBe("fruits séchés");
    expect(avoidedIn(tajine, ["fruits à coque"], none)).toBeNull();
    expect(isAvoided("cerneaux de noix", ["fruits séchés"])).toBe(false);
  });
  it("plats asiatiques : un style, pas la seule sauce soja", () => {
    expect(parseFoods(["type asiatique"])).toEqual(["plats asiatiques"]);
    const style = (r: FoodRecipe) => avoidedIn(r, ["plats asiatiques"], none) !== null;
    expect(style(dish("Bœuf sauté au wok, poivrons et oignons", ["rumsteck en lanières"]))).toBe(true);
    expect(style(dish("Moules parfumées", ["citronnelle"]))).toBe(true);
    expect(style(dish("Poulet Air Fry, brocoli", ["sauce soja"]))).toBe(false);
    expect(style(dish("Dinde provençale", ["légumes pour le wok"]))).toBe(false);
  });
  it("faux amis", () => {
    for (const [name, food] of [["lait de coco", "lait"], ["beurre de cacahuète", "lait"], ["laitue", "lait"], ["noix de coco râpée", "fruits à coque"], ["pommes de terre", "pommes"], ["vinaigre de cidre", "alcool"], ["farine de riz", "gluten"], ["ail", "aiguillettes"], ["aiguillettes de poulet", "ail"]] as const)
      expect(isAvoided(name, [food]), `${name} / ${food}`).toBe(false);
    for (const [name, food] of [["beurre de cacahuète", "cacahuètes"], ["cerneaux de noix", "fruits à coque"], ["jambon blanc", "porc"], ["œufs", "œufs"], ["sauce soja", "gluten"], ["tahin", "sésame"], ["champignons de Paris", "champignon"], ["noix de Saint-Jacques", "fruits de mer"]] as const)
      expect(isAvoided(name, [food]), `${name} / ${food}`).toBe(true);
  });
});

it("invités : seulement les repas qu'ils partagent", () => {
  const stays = [{ from: "2027-01-05", to: "2027-01-06", slots: ["diner"] as const, without: ["porc"] }];
  const meals = [{ date: "2027-01-06", slot: "diner" as const, without: ["porc", "lait"] }];
  expect(guestsAvoid(stays, meals, "2027-01-06", "diner")).toEqual(["porc", "lait"]);
  expect(guestsAvoid(stays, meals, "2027-01-06", "dejeuner")).toEqual([]);
  expect(guestsAvoid(stays, meals, "2027-01-07", "diner")).toEqual([]);
});

it("entrée de crudités : l'autre de la saison, ou aucune", () => {
  expect(cruditeFor("2027-01-04", "dejeuner", ["carottes"])?.name).toBe("betteraves en dés");
  expect(cruditeFor("2027-01-04", "dejeuner", ["carottes", "betteraves", "endives", "mâche"])).toBeNull();
});
