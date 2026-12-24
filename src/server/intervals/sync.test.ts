import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { wellness, workoutOverrides, workouts } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { createIntervalsClient, IntervalsError } from "./client";
import { syncWindow } from "./apply";
import { runSync } from "./sync";

const TODAY = "2026-12-01";
const NOW = { date: TODAY, time: "05:00" };

/** Faux intervals.icu : renvoie les tableaux fournis selon le chemin. */
function fakeApi(data: { events?: unknown[]; activities?: unknown[]; wellness?: unknown[] }, status = 200) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(u);
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("API_KEY:secret").toString("base64")}`);
    const body = u.includes("/events") ? data.events : u.includes("/activities") ? data.activities : data.wellness;
    return new Response(JSON.stringify(body ?? []), { status });
  }) as unknown as typeof fetch;
  return { client: createIntervalsClient({ apiKey: "secret", athleteId: "i42", fetchImpl }), calls };
}

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};

const EVENT_VO2 = {
  id: 101, start_date_local: "2026-12-01T00:00:00", category: "WORKOUT", name: "HT VO2 5x4", type: "VirtualRide",
  moving_time: 3600, icu_training_load: 70, description: "5x4' Z5",
};
const ACT_VO2 = {
  id: "i9001", start_date_local: "2026-12-01T06:03:12", name: "Zwift", type: "VirtualRide", moving_time: 3540,
  icu_training_load: 74, calories: 650, paired_event_id: 101,
};

describe("client intervals.icu", () => {
  it("appelle les bons endpoints avec la fenêtre et l'authentification Basic API_KEY", async () => {
    const { client, calls } = fakeApi({ events: [EVENT_VO2] });
    const { events } = await client.events("2026-11-23", "2026-12-15");
    expect(calls[0]).toBe("https://intervals.icu/api/v1/athlete/i42/events?oldest=2026-11-23&newest=2026-12-15");
    expect(events).toEqual([{
      id: "101", date: "2026-12-01", startTime: null, title: "HT VO2 5x4", description: "5x4' Z5",
      discipline: "ride", durationMin: 60, load: 70, isRace: false, raceCategory: null,
    }]);
  });

  it("garde les compétitions RACE_A/B/C et utilise elapsed_time si moving_time vaut 0", async () => {
    const { client } = fakeApi({
      events: [{ ...EVENT_VO2, id: 7, category: "RACE_A", name: "Triathlon M", type: "Run", moving_time: 0, elapsed_time: 9000 }],
      activities: [{ ...ACT_VO2, moving_time: 3600, elapsed_time: 4500 }],
    });
    expect((await client.events("2026-12-01", "2026-12-01")).events[0]).toMatchObject({ isRace: true, raceCategory: "A", durationMin: 150 });
    expect((await client.activities("2026-12-01", "2026-12-01")).activities[0]).toMatchObject({ durationMin: 60, elapsedMin: 75 });
  });

  it("ignore les notes, les activités Strava non exposées et les éléments illisibles", async () => {
    const { client } = fakeApi({
      events: [{ ...EVENT_VO2, id: 102, category: "NOTE" }, { nope: true }, { ...EVENT_VO2, start_date_local: "2026-12-02T18:30:00" }],
      activities: [{ id: "i1", _note: "STRAVA activities are not available via the API" }, ACT_VO2],
    });
    const ev = await client.events("2026-12-01", "2026-12-02");
    expect(ev.events.map((e) => e.startTime)).toEqual(["18:30"]);
    expect(ev.skipped).toBe(2);
    const ac = await client.activities("2026-12-01", "2026-12-01");
    expect(ac.activities.map((a) => [a.id, a.startTime, a.pairedEventId, a.durationMin])).toEqual([["i9001", "06:03", "101", 59]]);
    expect(ac.skipped).toBe(1);
  });

  it("erreur explicite sur clé refusée", async () => {
    const { client } = fakeApi({}, 401);
    await expect(client.events("2026-12-01", "2026-12-01")).rejects.toBeInstanceOf(IntervalsError);
  });
});

describe("synchro → SQLite", () => {
  it("fenêtre J-8 → J+14", () => {
    expect(syncWindow(TODAY)).toEqual({ oldest: "2026-11-23", newest: "2026-12-15" });
  });

  it("séance planifiée puis réalisée : même ligne, le zap posé entre-temps est annulé par l'activité", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ events: [EVENT_VO2] }).client, NOW);
    const [row] = db.select().from(workouts).all();
    expect(row).toMatchObject({ eventId: "101", activityId: null, status: "planned", startTime: null });
    db.insert(workoutOverrides).values({ workoutId: row!.id, skippedAt: "2026-12-01T05:30" }).run();
    expect(loadDayPlan(db, TODAY, { date: TODAY, time: "05:31" }).classification.color).toBe("vert");

    await runSync(db, fakeApi({ events: [EVENT_VO2], activities: [ACT_VO2] }).client, NOW);
    const rows = db.select().from(workouts).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: row!.id, eventId: "101", activityId: "i9001", status: "completed", tssActual: 74, startTime: "06:03" });
    expect(loadDayPlan(db, TODAY, { date: TODAY, time: "08:00" }).classification.color).toBe("jaune");
  });

  it("event supprimé dans intervals.icu → ligne et choix locaux supprimés", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ events: [EVENT_VO2] }).client, NOW);
    const [row] = db.select().from(workouts).all();
    db.insert(workoutOverrides).values({ workoutId: row!.id, timing: "midi" }).run();
    await runSync(db, fakeApi({ events: [] }).client, NOW);
    expect(db.select().from(workouts).all()).toHaveLength(0);
    expect(db.select().from(workoutOverrides).all()).toHaveLength(0);
  });

  it("séance zappée puis déplacée à un autre jour dans intervals.icu → le zap ne la suit pas", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ events: [EVENT_VO2] }).client, NOW);
    const [row] = db.select().from(workouts).all();
    db.insert(workoutOverrides).values({ workoutId: row!.id, skippedAt: "2026-12-01T05:30", timing: "soir" }).run();
    await runSync(db, fakeApi({ events: [{ ...EVENT_VO2, start_date_local: "2026-12-03T00:00:00" }] }).client, NOW);
    expect(db.select().from(workoutOverrides).get()).toMatchObject({ skippedAt: null, timing: "soir" });
  });

  it("les events sont lus dès la veille de la fenêtre (activité appariée de part et d'autre de minuit)", async () => {
    const { client, calls } = fakeApi({});
    await runSync(fresh(), client, NOW);
    expect(calls.find((c) => c.includes("/events"))).toContain("oldest=2026-11-22");
  });

  it("le moment choisi (Midi) survit aux synchros suivantes", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ events: [EVENT_VO2] }).client, NOW);
    const [row] = db.select().from(workouts).all();
    db.insert(workoutOverrides).values({ workoutId: row!.id, timing: "midi" }).run();
    await runSync(db, fakeApi({ events: [{ ...EVENT_VO2, name: "HT VO2 6x4" }] }).client, NOW);
    expect(db.select().from(workoutOverrides).where(eq(workoutOverrides.workoutId, row!.id)).get()?.timing).toBe("midi");
    expect(db.select().from(workouts).get()?.title).toBe("HT VO2 6x4");
  });

  it("activité non planifiée puis event apparié après coup : fusion sans collision d'unicité", async () => {
    const db = fresh();
    const lone = { ...ACT_VO2, paired_event_id: null };
    await runSync(db, fakeApi({ activities: [lone] }).client, NOW);
    await runSync(db, fakeApi({ events: [EVENT_VO2], activities: [ACT_VO2] }).client, NOW);
    expect(db.select().from(workouts).all().map((r) => [r.eventId, r.activityId])).toEqual([["101", "i9001"]]);
  });

  it("les séances hors fenêtre ne sont pas touchées", async () => {
    const db = fresh();
    db.insert(workouts).values({ activityId: "old", date: "2026-10-01", title: "Ancienne", discipline: "run", durationMin: 40, status: "completed" }).run();
    await runSync(db, fakeApi({}).client, NOW);
    expect(db.select().from(workouts).all()).toHaveLength(1);
  });

  it("wellness : sommeil et phase du cycle enregistrés (champs facultatifs, valeurs invalides ignorées)", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ wellness: [{ id: "2026-12-01", hrv: 60, sleepSecs: 25_200.4, sleepScore: 81, menstrualPhase: "LUTEAL", menstrualPhasePredicted: 3 }] }).client, NOW);
    expect(db.select().from(wellness).all()[0]).toMatchObject({ sleepSecs: 25_200, sleepScore: 81, menstrualPhase: "LUTEAL", menstrualPhasePredicted: null });
  });

  it("wellness : VFC enregistrée et mise à jour", async () => {
    const db = fresh();
    await runSync(db, fakeApi({ wellness: [{ id: "2026-11-30", hrv: 55, restingHR: 52 }, { id: "2026-12-01", hrv: null }] }).client, NOW);
    await runSync(db, fakeApi({ wellness: [{ id: "2026-12-01", hrv: 61, restingHR: 50 }] }).client, NOW);
    expect(db.select().from(wellness).all().map((w) => [w.date, w.hrv, w.restingHr])).toEqual([
      ["2026-11-30", 55, 52],
      ["2026-12-01", 61, 50],
    ]);
  });

  it("enregistre l'état de la synchro, y compris en erreur (sans lever)", async () => {
    const db = fresh();
    const ok = await runSync(db, fakeApi({ events: [EVENT_VO2] }).client, NOW, new Date("2026-12-01T05:00:00Z"));
    expect(ok).toMatchObject({ ok: true, at: "2026-12-01T05:00:00.000Z", counts: { workouts: 1 } });
    const ko = await runSync(db, fakeApi({}, 500).client, NOW);
    expect(ko).toMatchObject({ ok: false, message: "intervals.icu : HTTP 500" });
    expect(getSetting(db, "intervals_sync_status")?.ok).toBe(false);
  });
});
