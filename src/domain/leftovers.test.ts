import { describe, expect, it } from "vitest";
import { boughtQuantity, isCrumb, keepsLong, packSize } from "./leftovers";

describe("restes des courses, sans inventaire", () => {
  it("un petit produit qui se garde rentre en paquet entier, le reste à la quantité de la liste", () => {
    const bought = (name: string, quantity: number, unit: "g" | "ml" | "piece" = "g") => boughtQuantity({ name, quantity, unit });
    expect([bought("persil coupé surgelé", 10), bought("persil coupé surgelé", 60)]).toEqual([50, 100]);
    expect([bought("ail coupé surgelé", 20), bought("échalote coupée surgelée", 180)]).toEqual([100, 200]);
    expect([bought("huile de sésame", 20, "ml"), bought("eau de fleur d'oranger", 10, "ml")]).toEqual([100, 100]);
    for (const name of ["filets de poulet", "skyr 0 %", "courgettes", "oignons émincés surgelés", "Quinoa (pour une personne)", "emmental râpé"]) expect(bought(name, 370), name).toBe(370);
    expect(bought("œufs", 7, "piece")).toBe(7);
  });

  it("les noms de la liste de courses sont reconnus", () => {
    const names = [
      "aneth coupé surgelé", "basilic coupé surgelé", "ciboulette coupée surgelée", "coriandre coupée surgelée", "menthe coupée surgelée", "zaatar", "ras el hanout doux", "paprika doux", "mélange cinq-épices",
      "amandes", "noisettes", "cerneaux de noix", "noix de coco râpée", "pistaches sans sel", "cacahuètes grillées sans sel", "graines de sésame", "dattes dénoyautées", "pruneaux dénoyautés",
      "tahin (purée de sésame)", "miso blanc", "moutarde à l'ancienne", "beurre de cacahuète sans sucre ajouté", "airelles en bocal", "muesli sans sucres ajoutés", "flocons d'avoine", "semoule fine",
    ];
    for (const name of names) expect(packSize(name, "g"), name).toBeGreaterThan(0);
    // La semoule du couscous est un féculent pesé, pas un petit paquet.
    expect(packSize("Semoule (pour une personne)", "g")).toBeNull();
  });

  it("une miette ne fait plus un repas : 100 g de viande ou de poisson, 50 g du reste, une pièce entamée", () => {
    expect([isCrumb("rumsteck en lanières", "g", 40), isCrumb("filets de colin d'Alaska", "g", 99), isCrumb("filets de poulet", "g", 100)]).toEqual([true, true, false]);
    expect([isCrumb("skyr 0 %", "g", 40), isCrumb("skyr 0 %", "g", 130), isCrumb("crème légère 15 %", "ml", 30)]).toEqual([true, false, true]);
    expect([isCrumb("citron", "piece", 0.4), isCrumb("citron", "piece", 1), isCrumb("œufs", "piece", 0.999999)]).toEqual([true, false, false]);
    // Un sachet d'herbes sert jusqu'au bout.
    expect(isCrumb("menthe coupée surgelée", "g", 5)).toBe(false);
  });

  it("surgelé, sec ou en boîte : se garde ; dans le doute, frais", () => {
    for (const name of ["haricots verts extra-fins surgelés", "Quinoa (pour une personne)", "Pâtes semi-complètes (pour une personne)", "haricots rouges cuits", "tomates concassées", "amandes", "galettes de riz"]) expect(keepsLong(name, "g"), name).toBe(true);
    for (const name of ["filets de poulet", "skyr 0 %", "salade verte", "tomates", "tomates cerises", "jambon blanc supérieur dégraissé", "pommes", "un aliment inconnu"]) expect(keepsLong(name, "g"), name).toBe(false);
  });
});
