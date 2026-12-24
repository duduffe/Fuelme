import { describe, expect, it } from "vitest";
import { breadEquivalent, breadLine, completeDishLine } from "./bread";

describe("équivalence pain", () => {
  it("valeurs validées Vert / Jaune / Rouge", () => {
    expect(breadLine(90)).toBe("ou 50 g féculents + 25 g pain (ou 50 g pain seul)");
    expect(breadLine(160)).toBe("ou 100 g féculents + 35 g pain (ou 90 g pain seul)");
    expect(breadLine(220)).toBe("ou 140 g féculents + 45 g pain (ou 120 g pain seul)");
  });
  it("autre grammage (Vert entretien 140 g) : même base glucidique", () => {
    // 140 g cuits ≈ 39 g de glucides → 80 g de pain seul ; 80 g de féculents + 35 g de pain.
    expect(breadEquivalent(140)).toEqual({ starchG: 80, breadG: 35, breadOnlyG: 80 });
  });
  it("plat complet", () => {
    expect(completeDishLine("2 parts de pizza")).toBe("Plat complet (féculent inclus) — 2 parts de pizza");
    expect(completeDishLine("")).toBe("Plat complet (féculent inclus)");
    expect(completeDishLine("Féculent pesé à part selon la couleur du jour")).toBe("Plat complet (féculent inclus)");
  });
});
