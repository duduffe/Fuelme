import { describe, expect, it } from "vitest";
import { canonicalIngredient, canonicalLine, canonicalName, canonicalUnit } from "./ingredientCanon";

describe("forme d'achat unique d'un ingrédient", () => {
  it("légumes à cuire : une seule forme, surgelée, chez Picard", () => {
    for (const n of ["haricots verts", "Haricots verts extra-fins surgelés", "haricot vert"])
      expect(canonicalIngredient(n, "grand_frais")).toEqual({ name: "haricots verts extra-fins surgelés", store: "picard" });
    for (const n of ["oignons", "oignons rouges", "oignon", "oignons émincés surgelés"])
      expect(canonicalIngredient(n, "grand_frais")).toEqual({ name: "oignons émincés surgelés", store: "picard" });
    expect(canonicalName("carottes")).toBe("carottes en rondelles surgelées");
    expect(canonicalName("champignons de Paris")).toBe("champignons émincés surgelés");
    expect(canonicalName("poivrons rouges en lanières surgelés")).toBe("poivrons en lanières surgelés");
    expect(canonicalName("brocoli")).toBe("brocolis en fleurettes surgelés");
    expect(canonicalIngredient("pois gourmands", "picard").name).toBe("pois gourmands surgelés");
    expect(canonicalIngredient("petits pois", "gms")).toEqual({ name: "petits pois doux extra-fins surgelés", store: "picard" });
  });
  it("crudités et légumes qui restent frais : inchangés", () => {
    for (const n of ["carottes râpées", "oignon rouge cru", "courgettes", "tomates cerises", "patate douce", "poivre", "ail des ours", "oignons nouveaux"])
      expect(canonicalIngredient(n, "grand_frais")).toEqual({ name: n, store: "grand_frais" });
  });
  it("courgette pelée : une seule ligne « courgettes » sur la liste, libellé gardé en cuisine", () => {
    expect(canonicalIngredient("courgette pelée", "grand_frais")).toEqual({ name: "courgettes", store: "grand_frais" });
    expect(canonicalLine("courgette pelée", 100, "g")).toEqual({ name: "courgettes", quantity: 100, unit: "g" });
    expect(canonicalLine("courgette pelée", 100, "g", true)).toEqual({ name: "courgette pelée", quantity: 100, unit: "g" });
  });
  it("ail et échalotes : coupés surgelés chez Picard, comptés en grammes", () => {
    expect(canonicalIngredient("ail", "grand_frais")).toEqual({ name: "ail coupé surgelé", store: "picard" });
    expect(canonicalIngredient("Échalotes", "grand_frais")).toEqual({ name: "échalote coupée surgelée", store: "picard" });
    expect(canonicalLine("ail", 3, "piece")).toEqual({ name: "ail coupé surgelé", quantity: 15, unit: "g" });
    expect(canonicalLine("échalotes", 4, "piece")).toEqual({ name: "échalote coupée surgelée", quantity: 100, unit: "g" });
    expect(canonicalLine("ail", 12, "g")).toEqual({ name: "ail coupé surgelé", quantity: 12, unit: "g" });
    expect(canonicalUnit("ail", "piece")).toBe("g");
    // Les autres articles à la pièce restent à la pièce.
    expect(canonicalLine("citrons", 2, "piece")).toEqual({ name: "citron", quantity: 2, unit: "piece" });
    expect(canonicalUnit("œufs", "piece")).toBe("piece");
  });
  it("herbes aromatiques : coupées surgelées chez Picard, en grammes", () => {
    expect(canonicalIngredient("persil", "grand_frais")).toEqual({ name: "persil coupé surgelé", store: "picard" });
    expect(canonicalLine("basilic", 3, "piece")).toEqual({ name: "basilic coupé surgelé", quantity: 75, unit: "g" });
    expect(canonicalLine("ciboulette", 1, "piece")).toEqual({ name: "ciboulette coupée surgelée", quantity: 15, unit: "g" });
    expect(canonicalLine("thym", 1, "piece")).toEqual({ name: "thym coupé surgelé", quantity: 5, unit: "g" });
    // Herbes sèches et mélanges du placard : inchangés.
    for (const n of ["herbes de Provence", "thym séché", "persillade"]) expect(canonicalName(n)).toBe(n);
  });
  it("whey nature en ligne ; blancs d'œufs en brique : jamais sur la liste, des œufs entiers à la place", () => {
    expect(canonicalIngredient("whey vanille", "gms")).toEqual({ name: "whey nature", store: "en_ligne" });
    for (const n of ["blancs d'œufs (brique)", "blancs d'œufs liquides", "blanc d'oeuf"]) {
      expect(canonicalIngredient(n, "en_ligne")).toEqual({ name: "œufs", store: "gms" });
      expect(canonicalLine(n, 200, "g")).toEqual({ name: "œufs", quantity: 7, unit: "piece" });
      expect(canonicalUnit(n, "g")).toBe("piece");
      // En cuisine, la fiche garde ses grammes de blancs.
      expect(canonicalLine(n, 200, "g", true)).toEqual({ name: n, quantity: 200, unit: "g" });
    }
    expect(canonicalIngredient("œufs", "gms")).toEqual({ name: "œufs", store: "gms" });
  });
  it("même produit écrit de deux façons : un seul nom, magasin gardé", () => {
    expect(canonicalIngredient("citrons", "grand_frais")).toEqual({ name: "citron", store: "grand_frais" });
    expect(canonicalName("salade")).toBe("salade verte");
    expect(canonicalName("steak haché 5 %")).toBe("bœuf haché 5 % MG");
    expect(canonicalName("wraps semi-complets")).toBe("wraps au blé complet");
    expect(canonicalName("filets de poulet Bleu-Blanc-Cœur")).toBe("filets de poulet");
  });
});
