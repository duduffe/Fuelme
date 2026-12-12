import { describe, expect, it } from "vitest";
import { breadLine } from "./bread";
import { COOKED_STARCH_CARB_RATIO, STARCH_INFO, STARCH_PER_MEAL } from "./constants";
import { isAdjustedStarch, starchPortionG } from "./starchPortion";

describe("poids cuit par féculent", () => {
  it("pâtes, quinoa, semoule : la dose du plan, inchangée", () => {
    for (const k of ["pates_semi_completes", "quinoa", "semoule"] as const) {
      expect(starchPortionG(90, k)).toBe(90);
      expect(starchPortionG(160, k)).toBe(160);
      expect(isAdjustedStarch(k)).toBe(false);
    }
    expect(starchPortionG(220)).toBe(220);
    expect(starchPortionG(90, null)).toBe(90);
  });
  it("pommes de terre : 140 / 250 / 340 g pour les doses verte, jaune, rouge", () => {
    expect([90, 160, 220].map((g) => starchPortionG(g, "pomme_de_terre"))).toEqual([140, 250, 340]);
    expect(isAdjustedStarch("pomme_de_terre")).toBe(true);
  });
  it("lentilles cuites (16 g de glucides pour 100 g, Ciqual) : 160 / 390 / 530 g pour 90 / 220 / 300 g de riz", () => {
    expect([90, 220, 300].map((g) => starchPortionG(g, "lentilles"))).toEqual([160, 390, 530]);
    expect(isAdjustedStarch("lentilles")).toBe(true);
  });
  it("riz basmati cuit (33 g de glucides pour 100 g, Ciqual) : 80 / 190 / 250 g pour les doses verte, jaune, rouge", () => {
    expect([90, 220, 300].map((g) => starchPortionG(g, "riz_basmati"))).toEqual([80, 190, 250]);
    expect(isAdjustedStarch("riz_basmati")).toBe(true);
  });
  it("patate douce : 130 / 220 / 310 g", () => {
    expect([90, 160, 220].map((g) => starchPortionG(g, "patate_douce"))).toEqual([130, 220, 310]);
  });
  it("même apport en glucides que la dose de riz, à 10 % près, pour chaque couleur", () => {
    for (const k of Object.keys(STARCH_INFO) as (keyof typeof STARCH_INFO)[])
      for (const c of ["vert", "jaune", "rouge"] as const) {
        const dose = STARCH_PER_MEAL[c].value;
        const carbs = starchPortionG(dose, k) * STARCH_INFO[k].carbRatio;
        expect(Math.abs(carbs - dose * COOKED_STARCH_CARB_RATIO) / (dose * COOKED_STARCH_CARB_RATIO)).toBeLessThan(0.1);
      }
  });
  it("« pour saucer » : la part de féculents suit le féculent, le pain ne change pas", () => {
    expect(breadLine(90)).toBe("ou 50 g féculents + 25 g pain (ou 50 g pain seul)");
    expect(breadLine(90, "pomme_de_terre")).toBe("ou 80 g féculents + 25 g pain (ou 50 g pain seul)");
  });
});
