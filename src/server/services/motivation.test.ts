import { describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import type { OutgoingMessage } from "../telegram/format";
import type { Notifier } from "../telegram/notifier";
import { runNotifications } from "../telegram/runner";
import { logMeal, setMovementStatus, zapWorkout } from "./day";
import { generateWeek } from "./menu";
import { loadStreaks, mantraFor, motivationLines } from "./motivation";

const TODAY = "2026-12-08"; // mardi (Bureau par défaut)
const at = (time: string, date = TODAY) => ({ date, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(h.db, "2026-12-07", at("18:00", "2026-12-04"));
  const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
  const notifier: Notifier = {
    chatIds: { athlete: "111", conjoint: "222" },
    transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) },
  };
  return { db: h.db, outbox, notifier };
}
const MAIN = ["petit_dejeuner", "dejeuner", "collation", "diner"] as const;

describe("séries de réussites depuis la base", () => {
  it("4 prises validées, séances réalisées et mouvement fait allongent les séries ; un Hors-plan ne compte pas", () => {
    const { db } = setup();
    for (const offset of [-2, -1]) {
      const d = addDays(TODAY, offset);
      for (const s of MAIN) logMeal(db, d, s, "valide", at("21:00", d));
      setMovementStatus(db, d, "done");
      db.insert(workouts).values({ eventId: `e${offset}`, date: d, startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40, status: "completed" }).run();
    }
    const now = at("09:00");
    const by = Object.fromEntries(loadStreaks(db, now).map((s) => [s.id, s]));
    expect(by.prises).toMatchObject({ current: 2, todayDone: false });
    expect(by.seances).toMatchObject({ current: 2, unit: "séance" });
    expect(by.mouvement!.current).toBeGreaterThanOrEqual(2);

    // Aujourd'hui : 3 prises suivies + 1 Hors-plan → la journée ne compte pas (encore), la série tient.
    for (const s of ["petit_dejeuner", "dejeuner", "collation"] as const) logMeal(db, TODAY, s, "valide", now);
    logMeal(db, TODAY, "diner", "hors_plan", now);
    expect(loadStreaks(db, now).find((s) => s.id === "prises")).toMatchObject({ current: 2, todayDone: false });
    logMeal(db, TODAY, "diner", "valide", now);
    expect(loadStreaks(db, now).find((s) => s.id === "prises")).toMatchObject({ current: 3, todayDone: true, milestone: 3 });
    expect(motivationLines(db, loadDayPlan(db, TODAY, now), now, "soir")[0]).toBe("🏅 4 prises à 40 g : 3 jours d'affilée !");
  });

  it("séance prévue hier et pas faite : la série de séances repart de zéro", () => {
    const { db } = setup();
    db.insert(workouts).values({ eventId: "a", date: addDays(TODAY, -2), startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 40, status: "completed" }).run();
    db.insert(workouts).values({ eventId: "b", date: addDays(TODAY, -1), startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40 }).run();
    expect(loadStreaks(db, at("09:00")).find((s) => s.id === "seances")!.current).toBe(0);
  });
});

describe("mantras", () => {
  it("jour de Bureau : mantra boulot ou Ironman le matin ; désactivable ; mantras personnels pris en compte", () => {
    const { db } = setup();
    const plan = loadDayPlan(db, TODAY, at("06:00"));
    expect(["travail", "ironman", "nutrition"]).toContain(mantraFor(db, plan, "matin")!.theme);
    setSetting(db, "custom_mantras", ["Mon boulot paie mon dossard"]);
    const picks = [0, 1].map((i) => mantraFor(db, loadDayPlan(db, addDays(TODAY, i), at("06:00")), "matin")!);
    expect(picks.filter((m) => m.theme === "perso").map((m) => m.text)).toEqual(["Mon boulot paie mon dossard"]);
    setSetting(db, "mantras_enabled", false);
    expect(mantraFor(db, plan, "matin")).toBeNull();
    expect(motivationLines(db, plan, at("06:00"), "matin").some((l) => l.startsWith("💬"))).toBe(false);
  });
});

describe("rappel de séance sur Telegram", () => {
  it("une heure avant, une seule fois, avec un mantra ; plus rien une fois la séance commencée", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(db, notifier, at("19:29"));
    const before = outbox.length;
    await runNotifications(db, notifier, at("19:30"));
    const reminders = () => outbox.filter((o) => o.msg.text.startsWith("⏰"));
    expect(outbox.length).toBe(before + 1);
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0]!.chatId).toBe("111");
    expect(reminders()[0]!.msg.text).toContain("<b>Dans 1 h : Natation seuils</b>");
    expect(reminders()[0]!.msg.text).toContain("20:30 · 60 min");
    expect(reminders()[0]!.msg.text).toContain("💬 « ");
    await runNotifications(db, notifier, at("19:45"));
    expect(reminders()).toHaveLength(1);
  });

  it("serveur redémarré après le début de la séance : pas de rappel ; délai à 0 : aucun rappel", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(db, notifier, at("20:31"));
    expect(outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
    const other = setup();
    setSetting(other.db, "session_reminder_min", 0);
    other.db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(other.db, other.notifier, at("19:45"));
    expect(other.outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
  });

  it("séance réalisée ou zappée : pas de rappel", async () => {
    const { db, outbox, notifier } = setup();
    const id = db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation", discipline: "swim", durationMin: 60, tssPlanned: 55 }).returning().get().id;
    expect(zapWorkout(db, id, at("12:00"))).toEqual({ ok: true });
    db.insert(workouts).values({ activityId: "a2", date: TODAY, startTime: "20:40", title: "Footing", discipline: "run", durationMin: 30, tssPlanned: 30, status: "completed" }).run();
    await runNotifications(db, notifier, at("19:45"));
    expect(outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
  });
});
