import { expect, it } from "vitest";
import { lineCost, plateCost } from "./mealCost";

it("prix d'une ligne : au poids, à la pièce, ou par défaut", () => {
  expect(lineCost("bœuf haché 5 % MG", 1000, "g")).toBe(15.5);
  expect(lineCost("œufs", 6, "piece")).toBeCloseTo(2.1);
  expect(lineCost("aliment inconnu", 500, "g")).toBe(2);
});

it("assiette : part de la famille, supplément de l'Athlète et base du batch au prorata", () => {
  const bases = new Map([["b", { base_yield_g: 700, ingredients: [{ name: "filets de poulet", quantity: 1000, unit: "g" }] }]]);
  const r = {
    servings_famille: 4, yield_athlete_meals: 2,
    ingredients: [
      { name: "bœuf haché", quantity: 500, unit: "g", scope: "famille" },
      { name: "bœuf haché", quantity: 100, unit: "g", scope: "athlete" },
      { name: "poulet cuit", base: "b", quantity: 350, unit: "g", scope: "famille" },
    ],
  };
  // 7,75 / 5 + 1,55 / 2 + (14 × 350 / 700) / 5
  expect(plateCost(r, bases)).toBeCloseTo(1.55 + 0.775 + 1.4);
});
