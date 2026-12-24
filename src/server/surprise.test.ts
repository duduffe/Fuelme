import { describe, expect, it } from "vitest";
import { surpriseChoices } from "@/domain/surprise";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { workouts } from "./db/schema";
import { mealLogsFor } from "./services/day";
import { generateWeek } from "./services/menu";
import { answerSurprise, loadSurpriseNote, saveSurpriseNote } from "./surprise";
import { loadContext } from "./telegram/context";

const D = "2026-12-08"; // mardi, Bureau
const at = (time: string) => ({ date: D, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  const { db } = h;
  loadSeedIfEmpty(db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(db, "2026-12-07", { date: "2026-12-01", time: "10:00" });
  const id = db.insert(workouts).values({ eventId: "m", date: D, startTime: "12:30", title: "Muscu", discipline: "strength", durationMin: 40 }).returning().get().id;
  const ids = (time: string) => {
    const c = loadContext(db, D, at(time));
    return surpriseChoices(c.plan, c.tomorrowPlan, at(time)).map((x) => x.id);
  };
  return { db, id, ids, answer: (choice: string, time = "11:00") => answerSurprise(db, null, at(time), choice) };
}

describe("un imprévu ?", () => {
  it("séance annulée puis rétablie : la réponse dit ce qui change, sans balise", async () => {
    const { db, id, ids, answer } = setup();
    expect(ids("11:00")).toContain(`zap:${id}`);
    const res = await answer(`zap:${id}`);
    expect(res).toMatchObject({ ok: true });
    expect(JSON.stringify(res)).toContain("« Muscu »");
    expect(JSON.stringify(res)).not.toMatch(/<|&lt;/);
    expect(loadContext(db, D, at("11:01")).plan.sessions.find((e) => e.workout.id === String(id))!.workout.status).toBe("skipped");
    expect(ids("11:01")).toContain(`unzap:${id}`);
    expect(await answer(`zap:${id}`)).toMatchObject({ ok: false });
    expect(await answer(`unzap:${id}`)).toMatchObject({ ok: true });
    expect(ids("11:02")).toContain(`zap:${id}`);
  });
  it("autre chose que prévu : le repas est noté, et la suite est écrite", async () => {
    const { db, answer } = setup();
    const res = await answer("off:copieux:dejeuner", "13:00");
    expect(res).toMatchObject({ ok: true, title: "Déjeuner : copieux, c'est noté" });
    expect(res.ok && res.lines.length).toBeGreaterThan(0);
    expect(mealLogsFor(db, D).get("dejeuner")).toBe("hors_plan");
    expect(await answer("off:leger:extra", "17:00")).toMatchObject({ ok: true, title: "Extra : léger, c'est noté" });
  });
  it("faim, à plat, lieu et transport du jour", async () => {
    const { db, answer } = setup();
    expect(await answer("feel:faim")).toEqual({ ok: true, title: "Tu as faim", lines: ["Ajoute 150 g de skyr et un fruit maintenant."] });
    expect(await answer("commute:voiture")).toMatchObject({ ok: true, title: "Tu y vas en voiture" });
    expect(loadContext(db, D, at("11:00")).plan.commute).toBe("voiture");
    expect(await answer("office:deplacement")).toMatchObject({ ok: true, title: "Tu es en déplacement aujourd'hui" });
    expect(loadContext(db, D, at("11:00")).plan.isTravelDay).toBe(true);
    expect(await answer("office:tt")).toMatchObject({ ok: true });
    expect(await answer("commute:velotaf")).toMatchObject({ ok: false }); // plus un jour de Bureau
  });
  it("choix inconnu ou périmé : rien ne change", async () => {
    const { db, answer } = setup();
    for (const bad of ["", "zap:999", "off:enorme:diner", "off:leger:tampon", "feel:ok", "office:lune", "reveil"]) expect(await answer(bad), bad).toMatchObject({ ok: false });
    expect(mealLogsFor(db, D).size).toBe(0);
  });
  it("la réponse reste une heure sur l'accueil, le jour même", () => {
    const { db } = setup();
    expect(loadSurpriseNote(db, at("11:00"))).toBeNull();
    saveSurpriseNote(db, at("11:00"), { title: "Tu as faim", lines: ["Ajoute 150 g de skyr."] });
    expect(loadSurpriseNote(db, at("11:59"))?.title).toBe("Tu as faim");
    expect(loadSurpriseNote(db, at("12:00"))).toBeNull();
    expect(loadSurpriseNote(db, { date: "2026-12-09", time: "11:10" })).toBeNull();
  });
});
