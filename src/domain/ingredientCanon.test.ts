import { describe, expect, it } from "vitest";
import { canonicalIngredient, canonicalName } from "./ingredientCanon";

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
  });
  it("crudités et légumes qui restent frais : inchangés", () => {
    for (const n of ["carottes râpées", "oignon rouge cru", "courgettes", "courgette pelée", "tomates cerises", "patate douce", "échalotes", "poivre", "oignons nouveaux"])
      expect(canonicalIngredient(n, "grand_frais")).toEqual({ name: n, store: "grand_frais" });
  });
  it("whey nature et blancs d'œufs liquides : pas en grande surface", () => {
    expect(canonicalIngredient("whey vanille", "gms")).toEqual({ name: "whey nature", store: "en_ligne" });
    expect(canonicalIngredient("blancs d'œufs (brique)", "gms")).toEqual({ name: "blancs d'œufs liquides", store: "en_ligne" });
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
