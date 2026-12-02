import { describe, expect, it } from "vitest";
import { oilMargin, oilShareG } from "./fatBudget";

describe("Marge Huile Crue", () => {
  it("marge ≥ 10 g : cuillères d'huile crue arrondies à la demi-cuillère, midi/soir", () => {
    expect(oilMargin({ petit_dejeuner: 3, dejeuner: 12, collation: 9, diner: 14 }, [])).toMatchObject({
      sumFatG: 38, marginG: 32, status: "huile", tablespoons: 3,
      text: "Marge bons lipides : +32 g → ajouter ~3 c. à s. d'huile crue (colza/olive) à répartir midi/soir",
    });
    expect(oilMargin({ dejeuner: 25, diner: 30 }, [])).toMatchObject({ marginG: 15, tablespoons: 1.5, text: expect.stringContaining("~1,5 c. à s.") });
  });
  it("créneau allégé exclu de la répartition", () => {
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["diner"])).toMatchObject({ slots: ["dejeuner"], text: expect.stringContaining("au déjeuner") });
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["dejeuner", "diner"])).toMatchObject({ status: "quota", text: "Repas allégés aujourd'hui (grosse séance) → pas d'huile ajoutée" });
  });
  it("marge entre 0 et 9 g, ou 70–75 g : quota atteint", () => {
    expect(oilMargin({ dejeuner: 30, diner: 31 }, [])).toMatchObject({ marginG: 9, status: "quota", text: "Quota lipides atteint via les plats → pas d'huile ajoutée" });
    expect(oilMargin({ dejeuner: 40, diner: 35 }, [])).toMatchObject({ status: "quota" });
  });
  it("au-delà de 75 g : alerte surplus", () => {
    expect(oilMargin({ dejeuner: 40, diner: 38 }, [])).toMatchObject({ status: "surplus", text: "Surplus lipides (+3 g)" });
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
    expect(oilShareG(oilMargin({ dejeuner: 40, diner: 30 }, []), "dejeuner")).toBe(0);
    expect(oilShareG(null, "dejeuner")).toBe(0);
  });
});
