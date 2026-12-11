import { describe, expect, it } from "vitest";
import { guessCooking, guessProtein, guessStore, knownIngredients, parseIngredientLine, parseIngredientList, quickRecipe } from "./quickRecipe";

describe("parseIngredientLine", () => {
  const p = (s: string) => {
    const r = parseIngredientLine(s);
    return r && `${r.quantity} ${r.unit} ${r.name}${r.noQuantity ? " ?" : ""}`;
  };
  it("lit quantité, unité et nom", () => {
    expect(p("200 g de poulet")).toBe("200 g poulet");
    expect(p("200g poulet")).toBe("200 g poulet");
    expect(p("1,5 kg de carottes")).toBe("1500 g carottes");
    expect(p("50 cl de lait demi-écrémé")).toBe("500 ml lait demi-écrémé");
    expect(p("1 l d'eau")).toBe("1000 ml eau");
    expect(p("- 2 courgettes")).toBe("2 piece courgettes");
    expect(p("• 1/2 citron")).toBe("0.5 piece citron");
    expect(p("½ oignon")).toBe("0.5 piece oignon");
  });
  it("convertit les cuillères en ml", () => {
    expect(p("1 c. à soupe d'huile d'olive")).toBe("15 ml huile d'olive");
    expect(p("2 cuillères à café de paprika")).toBe("10 ml paprika");
    expect(p("1 cs de miel")).toBe("15 ml miel");
  });
  it("accepte la quantité à la fin", () => {
    expect(p("poulet : 200 g")).toBe("200 g poulet");
    expect(p("Carottes 1 kg")).toBe("1000 g Carottes");
    expect(p("courgettes (2)")).toBe("2 piece courgettes");
  });
  it("ne prend pas le début du nom pour une unité", () => {
    expect(p("2 gousses d'ail")).toBe("2 piece gousses d'ail");
    expect(p("3 grosses carottes")).toBe("3 piece grosses carottes");
    expect(p("1 litre de bouillon")).toBe("1000 ml bouillon");
    expect(p("2 lamelles de gingembre")).toBe("2 piece lamelles de gingembre");
  });
  it("sans quantité : 1 pièce, signalée", () => {
    expect(p("sel")).toBe("1 piece sel ?");
    expect(p("un peu de persil")).toBe("1 piece un peu de persil ?");
  });
  it("ignore lignes vides et rubriques", () => {
    expect(p("")).toBeNull();
    expect(p("Pour la sauce :")).toBeNull();
  });
});

describe("guessStore", () => {
  it("applique les règles par mot-clé", () => {
    expect(guessStore("filets de poulet").store).toBe("ferme_collonges");
    expect(guessStore("poivrons en lanières surgelés").store).toBe("picard");
    expect(guessStore("coulis de tomate").store).toBe("gms");
    expect(guessStore("jambon blanc").store).toBe("gms");
    expect(guessStore("courgettes").store).toBe("grand_frais");
    expect(guessStore("bouillon de volaille").store).toBe("gms");
    expect(guessStore("sel")).toEqual({ store: "gms", pantry: true });
  });
  it("préfère les habitudes des recettes existantes", () => {
    const known = knownIngredients([
      { ingredients: [{ name: "Haricots verts", store: "picard", pantry: false }, { name: "paprika doux", store: "gms", pantry: true }] },
      { ingredients: [{ name: "haricots verts", store: "picard", pantry: false }, { name: "haricots verts", store: "grand_frais", pantry: false }] },
      { ingredients: [{ name: "poulet cuit", store: "gms", pantry: false, base: "poulet-base" }] },
    ]);
    expect(guessStore("haricots verts", known)).toEqual({ store: "picard", pantry: false });
    expect(guessStore("Paprika doux", known)).toEqual({ store: "gms", pantry: true });
    expect(known["poulet cuit"]).toBeUndefined();
  });
});

describe("parseIngredientList", () => {
  it("construit les lignes et signale les quantités manquantes", () => {
    const r = parseIngredientList("600 g filets de poulet\n2 courgettes\nsel, poivre\npersil\n\nPour servir :\n1 c. à soupe d'huile d'olive");
    expect(r.ingredients.map((i) => `${i.quantity} ${i.unit} ${i.name} @${i.store}${i.pantry ? " placard" : ""}`)).toEqual([
      "600 g filets de poulet @ferme_collonges",
      "2 piece courgettes @grand_frais",
      "1 piece sel, poivre @gms placard",
      "1 piece persil @grand_frais",
      "15 ml huile d'olive @gms placard",
    ]);
    expect(r.unsure).toEqual(["persil"]);
  });
});

describe("guessProtein", () => {
  const ing = (name: string, quantity: number, unit = "g") => ({ name, quantity, unit });
  it("prend la protéine de l'ingrédient le plus lourd", () => {
    expect(guessProtein([ing("courgettes", 800), ing("filets de poulet", 600), ing("œufs", 1, "piece")])).toBe("poulet");
    expect(guessProtein([ing("œufs", 4, "piece"), ing("farine", 200)])).toBe("oeuf");
    expect(guessProtein([ing("bœuf haché 5 %", 500), ing("bouillon de volaille", 500, "ml")])).toBe("boeuf");
  });
  it("deux viandes : mixte ; rien : null", () => {
    expect(guessProtein([ing("poulet", 300), ing("porc", 300)])).toBe("mixte");
    expect(guessProtein([ing("carottes", 300)])).toBeNull();
  });
});

describe("guessCooking", () => {
  it("four : température et temps autonome", () => {
    expect(guessCooking("1. Couper les légumes.\n2. Enfourner 35 min à 200 °C.\n3. Servir.")).toEqual({
      appliance: "four_180", oven_temp_c: 200, prep_active_min: 10, temps_cuisson_autonome_min: 35,
    });
  });
  it("four doux : basse température", () => {
    expect(guessCooking("Four 90 °C, 3 h.")).toMatchObject({ appliance: "four_basse_temp", oven_temp_c: 90, temps_cuisson_autonome_min: 180 });
  });
  it("cocotte : 1 h 30 sans surveillance, pas de température de four", () => {
    expect(guessCooking("Tout mettre dans la Doufeu.\nCouvercle rempli de glaçons, 1 h 30 à feu doux.")).toMatchObject({
      appliance: "cocotte_doufeu", oven_temp_c: null, temps_cuisson_autonome_min: 90,
    });
  });
  it("Monsieur Cuisine : la température du bol n'est pas un four", () => {
    expect(guessCooking("Oignons 3 min dans le bol.\nAjouter le reste : 30 min à 100 °C, sens inverse, vitesse 1.")).toEqual({
      appliance: "monsieur_cuisine", oven_temp_c: null, prep_active_min: 5, temps_cuisson_autonome_min: 30,
    });
  });
  it("wok ou poêle : tout est du temps actif", () => {
    expect(guessCooking("Saisir le poulet 6 min au wok.\nAjouter les légumes 4 min.")).toEqual({
      appliance: "wok_inox", oven_temp_c: null, prep_active_min: 10, temps_cuisson_autonome_min: 0,
    });
  });
  it("sans appareil ni étapes", () => {
    expect(guessCooking("Mélanger le skyr et les fruits.")).toMatchObject({ appliance: "aucun", prep_active_min: 5, temps_cuisson_autonome_min: 0 });
    expect(guessCooking("  ")).toBeNull();
  });
});

describe("quickRecipe", () => {
  it("assemble les déductions", () => {
    const r = quickRecipe("600 g de poulet\n2 courgettes", "Four 180 °C, 25 min.");
    expect(r.ingredients).toHaveLength(2);
    expect(r.protein_main).toBe("poulet");
    expect(r.cooking?.appliance).toBe("four_180");
    expect(r.unsure).toEqual([]);
  });
});
