import { describe, expect, it } from "vitest";
import { oilMargin, oilShareG } from "./fatBudget";

describe("Marge Huile Crue (cadre Riché : 75 g visés, plafond 80 g, 2 c. à s. d'oméga-3)", () => {
  it("cible 75 g : cuillères d'huile de colza / lin / noix crue, arrondies à la demi-cuillère, midi/soir", () => {
    expect(oilMargin({ petit_dejeuner: 3, dejeuner: 12, collation: 9, diner: 14 }, [])).toMatchObject({
      sumFatG: 38, marginG: 37, status: "huile", tablespoons: 3.5,
      text: "Bons lipides : 2 c. à s. d'huile de colza, lin ou noix, à cru (oméga-3), à répartir midi/soir ; puis ~15 g de lipides au choix : 30 g de fromage (9 g), ½ avocat (15 g), 20 g de noix (13 g) ou 1 c. à s. d'huile (10 g)",
    });
  });
  it("au moins 2 c. à s. (oméga-3) tant que le plafond de 80 g le permet", () => {
    expect(oilMargin({ dejeuner: 30, diner: 30 }, [])).toMatchObject({ marginG: 15, tablespoons: 2 });
    expect(oilMargin({ dejeuner: 35, diner: 31 }, [])).toMatchObject({ tablespoons: 1, text: expect.stringContaining("oméga-3 incomplets") });
  });
  it("créneau allégé exclu de la répartition (rattrapage au dîner)", () => {
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["dejeuner"])).toMatchObject({ slots: ["diner"], text: expect.stringContaining("au dîner") });
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["dejeuner", "diner"])).toMatchObject({ status: "quota", text: "Repas allégés aujourd'hui (grosse séance) → pas d'huile ajoutée" });
  });
  it("déjeuner ET dîner allégés : rattrapage en noix loin de la séance, compté dans l'apport", () => {
    const a = oilMargin({ petit_dejeuner: 9, dejeuner: 8, collation: 7, diner: 10 }, ["dejeuner", "diner"]);
    // 75 − 34 = 41 g de lipides manquants → 40 g, soit ~60 g de noix.
    expect(a).toMatchObject({ status: "noix", nutsFatG: 40, slots: ["petit_dejeuner", "collation"], text: expect.stringContaining("~60 g de noix ou d'amandes au petit-déjeuner et à la collation") });
    expect(oilShareG(a, "petit_dejeuner")).toBe(20);
    expect(oilShareG(a, "dejeuner")).toBe(0);
    // Petit-déjeuner lui aussi allégé : tout à la collation.
    expect(oilMargin({ petit_dejeuner: 9, dejeuner: 8, collation: 7, diner: 10 }, ["petit_dejeuner", "dejeuner", "diner"])).toMatchObject({ status: "noix", slots: ["collation"] });
  });
  it("moins d'une demi-cuillère sous le plafond : quota atteint", () => {
    expect(oilMargin({ dejeuner: 40, diner: 36 }, [])).toMatchObject({ status: "quota", text: "Plafond lipides atteint via les plats → pas d'huile ajoutée" });
    expect(oilMargin({ dejeuner: 40, diner: 40 }, [])).toMatchObject({ status: "quota" });
  });
  it("au-delà de 80 g : alerte surplus", () => {
    expect(oilMargin({ dejeuner: 42, diner: 41 }, [])).toMatchObject({ status: "surplus", text: "Surplus lipides (+3 g)" });
  });
  it("aucun plat, ou menu incomplet (sans déjeuner ou dîner) : pas de consigne", () => {
    expect(oilMargin({}, [])).toBeNull();
    expect(oilMargin({ petit_dejeuner: 8 }, [])).toBeNull();
    expect(oilMargin({ petit_dejeuner: 8, dejeuner: 10 }, [])).toBeNull();
  });
});

describe("part d'huile par repas (figée à la validation)", () => {
  it("consigne répartie à parts égales sur les repas non allégés", () => {
    const a = oilMargin({ petit_dejeuner: 10, dejeuner: 12, collation: 8, diner: 10 }, []);
    expect(a?.status).toBe("huile");
    const total = a!.tablespoons! * 10;
    expect(oilShareG(a, "dejeuner")).toBe(total / 2);
    expect(oilShareG(a, "diner")).toBe(total / 2);
    expect(oilShareG(a, "collation")).toBe(0);
  });

  it("repas allégé : toute l'huile sur l'autre repas ; pas de consigne → 0", () => {
    const a = oilMargin({ petit_dejeuner: 10, dejeuner: 12, collation: 8, diner: 10 }, ["diner"]);
    expect(oilShareG(a, "diner")).toBe(0);
    expect(oilShareG(a, "dejeuner")).toBe(a!.tablespoons! * 10);
    expect(oilShareG(oilMargin({ dejeuner: 40, diner: 40 }, []), "dejeuner")).toBe(0);
    expect(oilShareG(null, "dejeuner")).toBe(0);
  });
});
