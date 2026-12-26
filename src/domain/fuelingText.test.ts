import { describe, expect, it } from "vitest";
import { INTRA_FUELING } from "./constants";
import { bottleOf, bottleText, formatDuration, fuelingText, SYRUP } from "./fuelingText";
import { LUTEAL_RULES } from "./luteal";

const seance = (durationMin: number, sodiumMgPerL: readonly [number, number] = INTRA_FUELING.sodiumMgPerL) => ({
  title: "Vélo", durationMin, sodiumMgPerL, carbsPerHour: INTRA_FUELING.carbsPerHour, neededForEnergy: false,
  totalCarbsG: [Math.round((durationMin / 60) * 40), Math.round((durationMin / 60) * 60)] as [number, number],
});

describe("la gourde de séance : une seule recette", () => {
  it("vélo ou marche/course de 75 min : 1 gourde, 5 c. à soupe de sirop, 2 pincées de sel", () => {
    expect(bottleOf(seance(75))).toEqual({ count: 1, syrupTbsp: 5, saltPinches: 2 });
    expect(bottleText(seance(75))).toBe("ta gourde : 500 ml d'eau, 5 c. à soupe de sirop de citron et 2 pincées de sel");
  });
  it("3 h : 3 gourdes, 4 c. à soupe dans chacune", () => {
    expect(bottleText(seance(180))).toBe("tes 3 gourdes, dans chacune : 500 ml d'eau, 4 c. à soupe de sirop de citron et 2 pincées de sel");
  });
  it("de 45 min à 5 h : toujours dans la fourchette de glucides de la séance, et jamais une gourde trop sucrée", () => {
    for (let min = 45; min <= 300; min += 5) {
      const f = seance(min);
      const { count, syrupTbsp } = bottleOf(f);
      const carbs = count * syrupTbsp * SYRUP.spoonCarbsG;
      expect(carbs, `${min} min`).toBeGreaterThanOrEqual(f.totalCarbsG[0]);
      expect(carbs, `${min} min`).toBeLessThanOrEqual(f.totalCarbsG[1] + 5);
      expect(syrupTbsp, `${min} min`).toBeLessThanOrEqual(5);
    }
  });
  it("sel : dans la fourchette de sodium, et 3 pincées en phase lutéale", () => {
    expect(bottleOf(seance(75, LUTEAL_RULES.sodiumMgPerL)).saltPinches).toBe(3);
    const t = fuelingText(seance(75));
    expect(t.title).toBe("Pendant « Vélo » (1 h 15)");
    expect(t.bottle).toBe("Bois ta gourde : 500 ml d'eau, 5 c. à soupe de sirop de citron et 2 pincées de sel.");
    expect(t.why).toBe("Cela fait 53 g de glucides sur la séance (repère : environ 40 g par heure) et environ 310 mg de sodium par gourde.");
    expect(t.energy).toBeNull();
  });
  it("durées", () => {
    expect([45, 60, 90, 125].map(formatDuration)).toEqual(["45 min", "1 h", "1 h 30", "2 h 05"]);
  });
});
