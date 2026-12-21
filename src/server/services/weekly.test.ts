import { describe, expect, it } from "vitest";
import { dueNotifications } from "@/domain/notifications";
import { weeklySummary, weeklySummaryLines } from "@/domain/weeklySummary";
import { openDb, runMigrations } from "../db/client";
import { mealLogs, workoutOverrides, workouts } from "../db/schema";
import { loadSeedIfEmpty } from "../db/seed";
import { loadDayPlan } from "../plan";
import type { OutgoingMessage } from "../telegram/format";
import type { Notifier } from "../telegram/notifier";
import { runNotifications } from "../telegram/runner";
import { generateWeek } from "./menu";
import { loadWeeklySummary, summaryRange } from "./weekly";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};
const SUNDAY = { date: "2026-12-13", time: "14:30" };
const log = (date: string, slot: string, protein: number | null, status: "valide" | "portion_plus" | "portion_moins" | "hors_plan" = "valide") =>
  ({ date, slot, status, snapshot: { macros: protein === null ? null : { protein_g: protein, carbs_g: 0, fat_g: 0 } }, recipeId: null });

describe("bilan du dimanche (domaine)", () => {
  it("comptages : protéines ≥ 155 g, post-effort par jour d'entraînement, mouvement, zaps", () => {
    const s = weeklySummary(
      [
        { date: "2026-12-07", mealProteinG: 160, postEffortPlanned: true, postEffortHeld: true, movementDone: true, zapped: 0 },
        { date: "2026-12-08", mealProteinG: 120, postEffortPlanned: true, postEffortHeld: false, movementDone: false, zapped: 1 },
        { date: "2026-12-09", mealProteinG: 155, postEffortPlanned: false, postEffortHeld: false, movementDone: true, zapped: 0 },
      ],
      { status: "moderee", average: 38.2, previousAverage: 35 },
    );
    expect(s).toMatchObject({ days: 3, proteinDays: 2, postEffortDays: 2, postEffortHeldDays: 1, movementDays: 2, zapped: 1 });
    const lines = weeklySummaryLines(s, false);
    expect(lines[0]).toContain("2/3");
    expect(lines.join("\n")).toContain("+3.2 vs semaine précédente");
    expect(lines.at(-1)).toContain("à générer avant le batch");
  });
  it("semaine sans données : rien de faux", () => {
    const s = weeklySummary([], { status: "insuffisant", average: null, previousAverage: null });
    expect(weeklySummaryLines(s, true).join("\n")).toContain("Aucune prise après séance prévue");
  });
  it("prévu seulement le jour réglé (défaut dimanche 14h30)", () => {
    const db = fresh();
    const plan = loadDayPlan(db, SUNDAY.date, SUNDAY);
    const times = { morning: "06:15", evening: "18:00", conjoint: "17:30", weekly: { weekday: 7, time: "14:30" } } as const;
    expect(dueNotifications(plan, times).some((n) => n.type === "weekly_summary")).toBe(true);
    expect(dueNotifications(loadDayPlan(db, "2026-12-12", SUNDAY), times).some((n) => n.type === "weekly_summary")).toBe(false);
  });
});

describe("bilan du dimanche (SQLite + Telegram)", () => {
  it("jours clos lundi → samedi ; lundi : semaine précédente", () => {
    expect(summaryRange("2026-12-13")).toEqual({ from: "2026-12-07", to: "2026-12-12" });
    expect(summaryRange("2026-12-14")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });

  it("comptages depuis les prises validées et les plans recalculés", () => {
    const db = fresh();
    for (const [slot, p] of [["petit_dejeuner", 40], ["dejeuner", 40], ["collation", 40], ["diner", 40]] as const)
      db.insert(mealLogs).values(log("2026-12-07", slot, p)).run();
    db.insert(mealLogs).values(log("2026-12-08", "dejeuner", 40, "hors_plan")).run();
    // Mardi : course à 14h00 réalisée → shaker prévu, validé ; mercredi : séance zappée.
    db.insert(workouts).values({ eventId: "r", activityId: "a", status: "completed", date: "2026-12-08", startTime: "14:00", title: "Footing", discipline: "run", durationMin: 50, tssActual: 40 }).run();
    db.insert(mealLogs).values({ date: "2026-12-08", slot: "shaker", status: "valide", snapshot: { protein: { value: 40 } }, recipeId: null }).run();
    const z = db.insert(workouts).values({ eventId: "z", date: "2026-12-09", startTime: "18:00", title: "Seuil", discipline: "run", durationMin: 50, tssPlanned: 60 }).returning().get();
    db.insert(workoutOverrides).values({ workoutId: z.id, skippedAt: "2026-12-09T12:00" }).run();
    const { summary, nextWeekMenuReady } = loadWeeklySummary(db, SUNDAY);
    expect(summary).toMatchObject({ days: 6, proteinDays: 1, postEffortDays: 1, postEffortHeldDays: 1, zapped: 1 });
    expect(nextWeekMenuReady).toBe(false);
    generateWeek(db, "2026-12-14", SUNDAY);
    expect(loadWeeklySummary(db, SUNDAY).nextWeekMenuReady).toBe(true);
  });

  it("envoyé une seule fois à l'Athlète", async () => {
    const db = fresh();
    const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
    await runNotifications(db, notifier, SUNDAY);
    await runNotifications(db, notifier, { ...SUNDAY, time: "14:31" });
    const weekly = outbox.filter((o) => o.msg.text.includes("Bilan de la semaine"));
    expect(weekly.map((o) => o.chatId)).toEqual(["1"]);
  });
});
