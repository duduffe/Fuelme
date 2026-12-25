import { describe, expect, it } from "vitest";
import { catchUpEvent, type CatchUpSession } from "./catchUp";

const s = (over: Partial<CatchUpSession> = {}): CatchUpSession => ({ id: "7", date: "2027-01-04", title: "Musculation", description: null, discipline: "strength", durationMin: 40, tssPlanned: 25, status: "skipped", ...over });
const run = (missed: CatchUpSession, saturday: CatchUpSession[] = [], over: { date?: string; away?: boolean } = {}) =>
  catchUpEvent({ missed, saturday, now: { date: over.date ?? "2027-01-04", time: "20:00" }, away: () => over.away ?? false });

describe("séance pas faite", () => {
  it("la musculation manquée se fait le samedi à 11 h", () => {
    expect(run(s())).toEqual({ id: "move:7", date: "2027-01-09", startTime: "11:00", title: "Musculation", description: null, discipline: "strength", durationMin: 40, load: 25 });
  });

  it("les autres séances ne se rattrapent pas, ni une séance déjà rattrapée", () => {
    expect(run(s({ title: "HIIT" }))).toBeNull();
    expect(run(s({ discipline: "run" }))).toBeNull();
    expect(run(s({ moved: true }))).toBeNull();
    expect(run(s({ date: "2027-01-10" }))).toBeNull();
  });

  it("rien si le samedi est pris, en vacances, ou déjà passé ; une balade cède sa place", () => {
    const sat = (over: Partial<CatchUpSession>) => s({ id: "9", date: "2027-01-09", status: "planned", ...over });
    expect(run(s(), [sat({ discipline: "ride" })])).toBeNull();
    expect(run(s(), [sat({ discipline: "walk" })])).not.toBeNull();
    expect(run(s(), [sat({ discipline: "ride", status: "skipped" })])).not.toBeNull();
    expect(run(s(), [], { away: true })).toBeNull();
    expect(run(s(), [], { date: "2027-01-09" })).toBeNull();
  });
});
