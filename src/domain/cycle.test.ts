import { describe, expect, it } from "vitest";
import { cycleDay, nextPeriodStart, parseGarminCycle, retentionFromCycle, type CycleInfo } from "./cycle";
import { addDays } from "./time";

const C: CycleInfo = { startDate: "2026-12-01", periodLengthDays: 5, cycleLengthDays: 28 };

describe("cycle lu dans Garmin Connect", () => {
  it("jour du cycle, prolongé par prédiction sur 2 cycles au plus", () => {
    expect([cycleDay(C, "2026-12-01"), cycleDay(C, "2026-12-28"), cycleDay(C, "2026-12-29"), cycleDay(C, "2026-11-30")]).toEqual([1, 28, 1, null]);
    expect(cycleDay(C, addDays(C.startDate, 83))).toBe(28);
    expect(cycleDay(C, addDays(C.startDate, 84))).toBeNull();
  });
  it("rétention d'eau : pendant les règles et les 5 jours d'avant", () => {
    const flags = Array.from({ length: 28 }, (_, i) => retentionFromCycle(C, addDays(C.startDate, i)));
    expect(flags.map((f, i) => (f ? i + 1 : 0)).filter(Boolean)).toEqual([1, 2, 3, 4, 5, 24, 25, 26, 27, 28]);
    // Cycle suivant, prédit.
    expect(retentionFromCycle(C, "2026-12-30")).toBe(true);
    expect(retentionFromCycle(C, "2027-01-10")).toBe(false);
    expect(retentionFromCycle(null, "2026-12-03")).toBeNull();
    expect(retentionFromCycle(C, "2027-06-01")).toBeNull();
  });
  it("prochaines règles prévues", () => {
    expect(nextPeriodStart(C, "2026-12-10")).toBe("2026-12-29");
    expect(nextPeriodStart(C, "2026-12-29")).toBe("2026-12-29");
  });
  it("réponse Garmin : lecture tolérante, `null` sans les champs attendus", () => {
    expect(parseGarminCycle({ daySummary: { startDate: "2026-12-01", durationInDays: 27, predictedCycleLength: 28, periodLength: 6, dayInCycle: 12, currentPhase: 2 }, dayLogs: [] })).toEqual({
      startDate: "2026-12-01", cycleLengthDays: 28, periodLengthDays: 6,
    });
    expect(parseGarminCycle([{ cycleStartDate: "2026-12-01T00:00:00.0", cycleLength: "30" }])).toEqual({ startDate: "2026-12-01", cycleLengthDays: 30, periodLengthDays: 5 });
    for (const bad of [null, "x", {}, { daySummary: { startDate: "2026-12-01" } }, { startDate: "2026-12-01", cycleLength: 400 }, { startDate: "hier", cycleLength: 28 }])
      expect(parseGarminCycle(bad)).toBeNull();
  });
});
