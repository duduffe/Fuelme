import { describe, expect, it } from "vitest";
import { needsThaw, starchFrozenOn, starchSourceText, storedFor, usualBatchDay } from "./storage";

const FROZEN = { batch_cooking: true, storage: { mode: "congelateur" as const, keeps_days: 60, thaw_lead_h: 24 } };
const FRESH = { batch_cooking: false, storage: { mode: "congelateur" as const, keeps_days: 60, thaw_lead_h: 24 } };

describe("au frigo ou au congélateur, compté depuis le jour du batch", () => {
  it("batch du dimanche : le plat tient jusqu'au mardi, le féculent jusqu'au mercredi", () => {
    expect(usualBatchDay("2027-01-06")).toBe("2027-01-03");
    expect(["2027-01-05", "2027-01-06"].map((d) => needsThaw(FROZEN, d))).toEqual([false, true]);
    expect(["2027-01-06", "2027-01-07"].map((d) => starchFrozenOn(d))).toEqual([false, true]);
  });
  it("batch du mardi : tout est décalé de deux jours", () => {
    expect(["2027-01-07", "2027-01-08"].map((d) => needsThaw(FROZEN, d, "2027-01-05"))).toEqual([false, true]);
    expect(["2027-01-08", "2027-01-09"].map((d) => starchFrozenOn(d, "2027-01-05"))).toEqual([false, true]);
  });
  it("encore au frigo, le plat n'a rien à sortir la veille ; la viande d'une cuisson du jour, si", () => {
    expect(storedFor(FROZEN, "2027-01-07", "2027-01-05").storage).toEqual({ mode: "frigo", keeps_days: 60, thaw_lead_h: 0 });
    expect(storedFor(FROZEN, "2027-01-08", "2027-01-05")).toBe(FROZEN);
    expect(storedFor(FRESH, "2027-01-06", "2027-01-05")).toBe(FRESH);
  });
  it("le féculent : ses minutes au micro-ondes, ou son poids cru et sa cuisson", () => {
    expect(starchSourceText("frigo", 170)).toBe("au frigo : 1 min 30 au micro-ondes");
    expect(starchSourceText("congelateur", 60)).toBe("au congélateur : 2 min au micro-ondes");
    expect(starchSourceText("congelateur", 190)).toBe("au congélateur : 4 min au micro-ondes");
    expect(starchSourceText("a_cuire", 180, "quinoa")).toMatch(/^à cuire : \d+ g avant cuisson, 25 min$/);
  });
});
