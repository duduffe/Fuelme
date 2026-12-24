import { describe, expect, it } from "vitest";
import { plateOf, plateSides, type PlateRecipe } from "./plate";
import type { Intake } from "./dayPlan";
import type { FatPart } from "./fatBudget";

const RAW = "Entrée : crudités + 1 c. à s. d'huile de colza à cru (Riché)";
const starch = (value: number): Intake["starch"] => ({ value, range: [value, value], color: "vert" });
const intake = (over: Partial<Pick<Intake, "kind" | "notes" | "starch" | "fat">> = {}): Pick<Intake, "kind" | "notes" | "starch" | "fat"> => ({
  kind: "dejeuner", notes: [RAW], starch: starch(160), ...over,
});
const fat = (oilTbsp: number, nutsG: number): FatPart => ({ slot: "dejeuner", oilTbsp, nutsG, fatG: oilTbsp * 10 + nutsG * 0.65 });

const chili = {
  title: "Chili doux", lego: { starch_options: ["patate_douce", "riz_basmati"] },
  ingredients: [{ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 150 }], yield_athlete_meals: 3,
} satisfies PlateRecipe;
const plain = { title: "Poulet", lego: { starch_options: ["riz_basmati"] } } satisfies PlateRecipe;

describe("assiette exacte : ce qui accompagne le plat, sans fourchette ni option", () => {
  it("déjeuner complet : féculents, crudités et leur huile, dessert", () => {
    expect(plateOf(intake({ fat: fat(1, 0) }), chili)).toEqual({
      starter: "crudités avec 1 c. à soupe d'huile de colza", starch: "220 g de patate douce (rôtie)", dessert: "50 g de skyr", nuts: null,
    });
    expect(plateSides(plateOf(intake({ fat: fat(1, 0) }), chili))).toEqual(["220 g de patate douce (rôtie)", "crudités avec 1 c. à soupe d'huile de colza", "50 g de skyr"]);
  });

  it("collation : les noix du jour, pesées", () => {
    expect(plateSides(plateOf(intake({ kind: "collation", notes: [], starch: null, fat: fat(0, 20) }), null))).toEqual(["20 g de noix"]);
  });

  it("avant une séance dure : pas de crudités ni d'huile, une compote en dessert", () => {
    expect(plateSides(plateOf(intake({ notes: ["Légumes cuits digestes à la place des crudités (anticipation J-1)"], fat: null }), plain))).toEqual([
      "140 g de riz basmati", "1 compote sans sucres ajoutés",
    ]);
  });

  it("huile sans entrée : elle est dite quand même", () => {
    expect(plateOf(intake({ kind: "diner", notes: [], fat: fat(1, 0) }), plain).starter).toBe("1 c. à soupe d'huile de colza");
  });

  it("menu pas encore choisi : l'entrée garde sa cuillère habituelle ; calcul fait sans huile : elle n'en a pas", () => {
    expect(plateOf(intake(), plain).starter).toBe("crudités avec 1 c. à soupe d'huile de colza");
    expect(plateOf(intake({ fat: null }), plain).starter).toBe("crudités");
  });

  it("plat complet (féculent inclus) ou repas sans féculents : rien à peser", () => {
    expect(plateOf(intake(), { ...plain, starch_included: true }).starch).toBeNull();
    expect(plateOf(intake({ starch: null }), plain).starch).toBeNull();
  });

  it("aucun texte ne laisse de choix : ni « ou », ni fourchette, ni « environ »", () => {
    for (const r of [chili, plain, null])
      for (const f of [undefined, null, fat(1, 0), fat(2, 0), fat(1, 15)])
        for (const notes of [[RAW], []])
          for (const line of plateSides(plateOf(intake({ notes, fat: f }), r))) expect(line).not.toMatch(/\bou\b|–|~|≈|environ|\?/);
  });
});
