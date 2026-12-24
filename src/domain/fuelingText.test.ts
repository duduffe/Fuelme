import { describe, expect, it } from "vitest";
import { formatDuration, fuelingText } from "./fuelingText";

describe("consigne de fueling en clair", () => {
  it("glucides par heure et sur la séance ; sodium traduit par bidon de 500 ml", () => {
    const t = fuelingText({ title: "KEY: Hill Pop [2]", carbsPerHour: [40, 60], totalCarbsG: [39, 58], sodiumMgPerL: [500, 750], durationMin: 58, neededForEnergy: false });
    expect(t.title).toBe("Pendant « KEY: Hill Pop [2] » (58 min)");
    expect(t.carbs).toBe("Glucides : 40–60 g par heure, soit 39–58 g sur la séance (gels, boisson)");
    expect(t.sodium).toBe("Sodium : 250–375 mg dans chaque bidon de 500 ml (500–750 mg par litre)");
    expect(t.sodiumHelp).toMatch(/pas un total/);
  });
  it("phase lutéale : 700–1 000 mg/L → 350–500 mg par bidon", () => {
    expect(fuelingText({ title: "x", carbsPerHour: [40, 60], totalCarbsG: [60, 90], sodiumMgPerL: [700, 1000], durationMin: 90, neededForEnergy: false }).sodium)
      .toBe("Sodium : 350–500 mg dans chaque bidon de 500 ml (700–1 000 mg par litre)");
  });
  it("durées", () => {
    expect([45, 60, 90, 125].map(formatDuration)).toEqual(["45 min", "1 h", "1 h 30", "2 h 05"]);
  });
});
