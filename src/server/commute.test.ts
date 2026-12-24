import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { workouts } from "./db/schema";
import { loadSeedIfEmpty } from "./db/seed";
import { setSetting } from "./db/settings";
import { loadPresence } from "./partner";
import { commuteFor, loadDayPlan } from "./plan";
import { setCommuteMode, setWorkMode } from "./services/day";
import { loadContext } from "./telegram/context";
import { loadSteps } from "./services/steps";
import { modeLabel } from "./telegram/messages";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};
const THU = "2026-12-10";

describe("transport Vélotaf / Voiture (SQLite + Telegram)", () => {
  it("défaut par jour (Réglages), bascule 1 tap prioritaire, retour au défaut", () => {
    const db = fresh();
    expect(commuteFor(db, THU)).toEqual({ mode: "velotaf", source: "defaut" });
    setSetting(db, "car_default_weekdays", [4]);
    expect(commuteFor(db, THU)).toEqual({ mode: "voiture", source: "defaut" });
    setCommuteMode(db, THU, "velotaf");
    expect(commuteFor(db, THU)).toEqual({ mode: "velotaf", source: "manuel" });
    setCommuteMode(db, THU, null);
    expect(commuteFor(db, THU).mode).toBe("voiture");
  });

  it("Voiture : boîte bureau et déjeuner sans conjoint gardés, pas de vélotaf ; hors Bureau : pas de transport", () => {
    const db = fresh();
    setCommuteMode(db, THU, "voiture");
    const p = loadDayPlan(db, THU, { date: THU, time: "05:00" });
    expect(p).toMatchObject({ isOfficeDay: true, commute: "voiture" });
    expect(p.intakes.find((i) => i.kind === "tampon")).toBeUndefined();
    expect(p.intakes.find((i) => i.kind === "dejeuner")?.officeFriendlyRequired).toBe(true);
    expect(loadPresence(db, THU).dejeuner).toMatchObject({ present: false, source: "bureau" });
    setWorkMode(db, THU, "remote");
    expect(loadDayPlan(db, THU, { date: THU, time: "05:00" }).commute).toBeNull();
  });

  it("les consignes suivent le transport ; la collation avancée avant la séance du soir", () => {
    const db = fresh();
    db.insert(workouts).values({ eventId: "sw", date: THU, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 60, tssPlanned: 40 }).run();
    const steps = () => loadSteps(db, THU, { date: THU, time: "06:15" }).steps;
    expect(steps().map((s) => s.title)).toContain("Pars à vélo");
    expect(steps().find((s) => s.id === "prise:collation")?.time).toBe("16:00");
    expect(modeLabel(loadContext(db, THU, { date: THU, time: "06:15" }).plan)).toBe("Bureau 🏢 · 🚲 Vélotaf");
    setCommuteMode(db, THU, "voiture");
    expect(steps().map((s) => s.title)).toContain("Pars au bureau");
    expect(modeLabel(loadContext(db, THU, { date: THU, time: "06:15" }).plan)).toBe("Bureau 🏢 · 🚗 Voiture");
  });
});
