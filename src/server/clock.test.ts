import { describe, expect, it } from "vitest";
import { toLocalNow } from "./clock";

describe("toLocalNow (Europe/Paris)", () => {
  it("hiver UTC+1", () => {
    expect(toLocalNow(new Date("2026-12-01T05:15:00Z"), "Europe/Paris")).toEqual({ date: "2026-12-01", time: "06:15" });
  });
  it("été UTC+2", () => {
    expect(toLocalNow(new Date("2026-07-01T04:15:00Z"), "Europe/Paris")).toEqual({ date: "2026-07-01", time: "06:15" });
  });
  it("passage de minuit", () => {
    expect(toLocalNow(new Date("2026-12-01T23:30:00Z"), "Europe/Paris")).toEqual({ date: "2026-12-02", time: "00:30" });
  });
});
