import { describe, expect, it } from "vitest";
import { dishName, plateOf, plateSides, type PlateRecipe } from "./plate";
import type { Intake } from "./dayPlan";
import type { FatPart } from "./fatBudget";

const starch = (value: number): Intake["starch"] => ({ value, range: [value, value], color: "vert" });
type PlateFields = Pick<Intake, "kind" | "starter" | "starch" | "fat">;
const intake = (over: Partial<PlateFields> = {}): PlateFields => ({ kind: "dejeuner", starter: "carottes râpées", starch: starch(160), ...over });
const fat = (oilTbsp: number, nutsG: number): FatPart => ({ slot: "dejeuner", oilTbsp, nutsG, fatG: oilTbsp * 10 + nutsG * 0.65 });

const chili = {
  title: "Chili doux", lego: { starch_options: ["patate_douce", "riz_basmati"] },
  ingredients: [{ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 150 }], yield_athlete_meals: 3,
} satisfies PlateRecipe;
const plain = { title: "Poulet", lego: { starch_options: ["riz_basmati"] } } satisfies PlateRecipe;

describe("assiette exacte : ce qui accompagne le plat, sans fourchette ni option", () => {
  it("déjeuner complet : féculents, crudités et leur huile, dessert", () => {
    expect(plateOf(intake({ fat: fat(1, 0) }), chili)).toMatchObject({
      starter: "carottes râpées avec 1 c. à soupe d'huile de colza", starch: "220 g de patate douce rôtie", dessert: "50 g de skyr", nuts: null,
    });
    expect(plateSides(plateOf(intake({ fat: fat(1, 0) }), chili))).toEqual(["220 g de patate douce rôtie", "carottes râpées avec 1 c. à soupe d'huile de colza", "50 g de skyr"]);
  });

  it("collation : les noix du jour, pesées", () => {
    expect(plateSides(plateOf(intake({ kind: "collation", starter: undefined, starch: null, fat: fat(0, 20) }), null))).toEqual(["20 g de noix"]);
  });

  it("avant une séance dure : pas de crudités ni d'huile, une compote en dessert", () => {
    expect(plateSides(plateOf(intake({ starter: undefined, fat: null }), plain))).toEqual([
      "140 g de riz basmati cuit", "1 compote sans sucres ajoutés",
    ]);
  });

  it("huile sans entrée : elle est dite quand même", () => {
    expect(plateOf(intake({ kind: "diner", starter: undefined, fat: fat(1, 0) }), plain).starter).toBe("1 c. à soupe d'huile de colza");
  });

  it("menu pas encore choisi : l'entrée garde sa cuillère habituelle ; calcul fait sans huile : elle n'en a pas", () => {
    expect(plateOf(intake(), plain).starter).toBe("carottes râpées avec 1 c. à soupe d'huile de colza");
    expect(plateOf(intake({ fat: null }), plain).starter).toBe("carottes râpées");
  });

  it("plat complet (féculent inclus) ou repas sans féculents : rien à peser", () => {
    expect(plateOf(intake(), { ...plain, starch_included: true }).starch).toBeNull();
    expect(plateOf(intake({ starch: null }), plain).starch).toBeNull();
  });

  it("aucun texte ne laisse de choix : ni « ou », ni fourchette, ni « environ »", () => {
    for (const r of [chili, plain, null])
      for (const f of [undefined, null, fat(1, 0), fat(2, 0), fat(1, 15)])
        for (const starter of ["carottes râpées", undefined])
          for (const line of plateSides(plateOf(intake({ starter, fat: f }), r))) expect(line).not.toMatch(/\bou\b|–|~|≈|environ|\?/);
  });
});

describe("dishName", () => {
  it("les deux-points deviennent une parenthèse ; une fiche de secours se nomme par ce qu'on mange", () => {
    expect(dishName("Bircher suisse : avoine, pomme")).toBe("Bircher suisse (avoine, pomme)");
    expect(dishName("Colin au citron")).toBe("Colin au citron");
    expect(dishName("SOS Kit placard 5 min : semoule express & crevettes poêlées")).toBe("Semoule express et crevettes poêlées");
  });
  it("ni « (base) », ni parenthèse dans une parenthèse", () => {
    expect(dishName("Poulet rôti nature (base)")).toBe("Poulet rôti nature");
    expect(dishName("Crevettes al ajillo : ail, paprika fumé et poivrons (Espagne)")).toBe("Crevettes al ajillo (ail, paprika fumé et poivrons, Espagne)");
  });
});
