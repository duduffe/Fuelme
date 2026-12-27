import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_USUAL_SESSIONS } from "@/domain/usualSessions";
import { openDb, runMigrations, type Db } from "./db/client";
import { workoutOverrides, workouts } from "./db/schema";
import { setSetting } from "./db/settings";
import { listWorkoutsBetween } from "./db/workouts";
import { createIntervalsClient } from "./intervals/client";
import { runSync } from "./intervals/sync";
import { refreshUsual, saveUsualSessions } from "./usual";

const MON = "2027-01-04";
const NOW = { date: MON, time: "07:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const api = (events: unknown[], activities: unknown[] = [], status = 200) =>
  createIntervalsClient({
    apiKey: "k", athleteId: "i1",
    fetchImpl: vi.fn(async (u: string | URL | Request) => new Response(JSON.stringify(String(u).includes("/events") ? events : String(u).includes("/activities") ? activities : []), { status })) as unknown as typeof fetch,
  });
const week = (db: Db) => listWorkoutsBetween(db, MON, "2027-01-10").map((w) => `${w.date.slice(8)} ${w.startTime ?? "?"} ${w.title}${w.status === "planned" ? "" : ` (${w.status})`}`);
const USUAL_WEEK = ["04 12:30 Musculation", "05 12:30 Musculation", "06 12:00 Marche/course", "07 07:45 HIIT", "08 12:00 Vélo tranquille", "10 11:00 Marche"];
const muscuDone = { id: "i55", start_date_local: "2027-01-04T12:34:10", name: "Strength", type: "WeightTraining", moving_time: 2520, icu_training_load: 22, calories: 210 };

describe("séances habituelles en base", () => {
  it("sans effet avant la confirmation, puis la semaine se remplit d'un coup", async () => {
    const db = fresh();
    await runSync(db, api([]), NOW);
    expect(week(db)).toEqual([]);
    expect(saveUsualSessions(db, DEFAULT_USUAL_SESSIONS, NOW)).toBeNull();
    expect(week(db)).toEqual(USUAL_WEEK);
    // La synchro suivante ne les efface pas et garde les mêmes lignes.
    const ids = listWorkoutsBetween(db, MON, "2027-01-10").map((w) => w.id);
    await runSync(db, api([]), NOW);
    expect(listWorkoutsBetween(db, MON, "2027-01-10").map((w) => w.id)).toEqual(ids);
  });

  it("une séance sans heure d'intervals.icu prend l'heure habituelle ; la sienne reste si elle en a une", async () => {
    const db = fresh();
    setSetting(db, "usual_sessions", { confirmedOn: MON, items: [...DEFAULT_USUAL_SESSIONS] });
    const ev = (id: number, at: string, name: string, type: string) => ({ id, start_date_local: `2027-01-${at}:00`, category: "WORKOUT", name, type, moving_time: 2400 });
    await runSync(db, api([ev(1, "04T00:00", "Force A", "WeightTraining"), ev(2, "06T00:00", "Run Walk", "Run"), ev(3, "08T17:30", "Endurance", "Ride")]), NOW);
    expect(week(db)).toEqual(["04 12:30 Force A", "06 12:00 Run Walk", "08 17:30 Endurance", "10 11:00 Marche"]);
  });

  it("un HIIT changé en marche par Velocity ne fait pas revenir le HIIT habituel", async () => {
    const db = fresh();
    setSetting(db, "usual_sessions", { confirmedOn: MON, items: DEFAULT_USUAL_SESSIONS.filter((i) => i.kind === "hiit") });
    const walk = [{ id: 9, start_date_local: "2027-01-07T07:45:00", category: "WORKOUT", name: "Marche (séance allégée)", type: "Walk", moving_time: 1200, description: "[velocity] type=facile decision=allegee date=2027-01-07 raison=recuperation prevu=20" }];
    const now = { date: "2027-01-07", time: "06:30" };
    const day = () => listWorkoutsBetween(db, now.date, now.date).map((w) => w.title);
    setSetting(db, "session_easing", "velocity");
    await runSync(db, api(walk), now);
    expect(day()).toEqual(["Marche (séance allégée)"]);
  });

  it("l'activité réalisée complète la séance habituelle, à chaque synchro", async () => {
    const db = fresh();
    saveUsualSessions(db, DEFAULT_USUAL_SESSIONS, NOW);
    const id = listWorkoutsBetween(db, MON, MON)[0]!.id;
    for (const time of ["13:30", "20:00"]) {
      await runSync(db, api([], [muscuDone]), { date: MON, time });
      expect(listWorkoutsBetween(db, MON, MON)).toMatchObject([{ id, title: "Musculation", startTime: "12:34", status: "completed", unplanned: false }]);
    }
    await runSync(db, api([], [muscuDone]), { date: "2027-01-06", time: "09:00" });
    expect(week(db)[0]).toBe("04 12:34 Musculation (completed)");
    refreshUsual(db, { date: "2027-01-06", time: "09:00" });
    expect(week(db)).toEqual(["04 12:34 Musculation (completed)", ...USUAL_WEEK.slice(1)]);
  });

  it("intervals.icu en panne : les jours suivants se remplissent quand même", async () => {
    const db = fresh();
    saveUsualSessions(db, DEFAULT_USUAL_SESSIONS, NOW);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runSync(db, api([], [], 500), { date: "2027-01-11", time: "07:00" });
    expect(listWorkoutsBetween(db, "2027-01-20", "2027-01-24").map((w) => w.title)).toEqual(["Marche/course", "HIIT", "Vélo tranquille", "Marche"]);
  });

  it("nouvelle heure habituelle : appliquée aussitôt ; vacances : rien", () => {
    const db = fresh();
    saveUsualSessions(db, DEFAULT_USUAL_SESSIONS, NOW);
    expect(saveUsualSessions(db, DEFAULT_USUAL_SESSIONS.map((i) => (i.kind === "velo" ? { ...i, time: "17:00" } : i)), NOW)).toBeNull();
    expect(week(db)[4]).toBe("08 17:00 Vélo tranquille");
    setSetting(db, "vacations", [{ id: "v", from: "2027-01-08", to: "2027-01-10" }]);
    refreshUsual(db, NOW);
    expect(week(db)).toEqual(USUAL_WEEK.slice(0, 4));
    expect(saveUsualSessions(db, [...DEFAULT_USUAL_SESSIONS, { weekday: 1, kind: "velo", time: "12:45", durationMin: 60, from: null }], NOW)).toEqual({ error: "lundi : muscu et vélo se chevauchent." });
  });

  it("une heure donnée par « Un imprévu ? » tient jusqu'à ce qu'intervals.icu change la sienne", async () => {
    const db = fresh();
    const ev = (at: string) => [{ id: 1, start_date_local: `2027-01-04T${at}:00`, category: "WORKOUT", name: "Force", type: "WeightTraining", moving_time: 2400 }];
    await runSync(db, api(ev("12:30")), NOW);
    const row = db.select().from(workouts).get()!;
    db.insert(workoutOverrides).values({ workoutId: row.id, startTime: "18:00" }).run();
    await runSync(db, api(ev("12:30")), NOW);
    expect(week(db)[0]).toBe("04 18:00 Force");
    await runSync(db, api(ev("17:00")), NOW);
    expect(week(db)[0]).toBe("04 17:00 Force");
    expect(db.select().from(workoutOverrides).where(eq(workoutOverrides.workoutId, row.id)).get()?.startTime).toBeNull();
  });
});
