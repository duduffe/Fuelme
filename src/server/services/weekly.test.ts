import { describe, expect, it } from "vitest";
import { dueNotifications } from "@/domain/notifications";
import { menuReadyLine, weeklySummary, weekReview } from "@/domain/weeklySummary";
import type { WeekGoal, WeekGoalId } from "@/domain/weekGoals";
import { openDb, runMigrations } from "../db/client";
import { mealLogs, workoutOverrides, workouts } from "../db/schema";
import { loadSeedIfEmpty } from "../db/seed";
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
  it("comptages : protéines ≥ 155 g, post-effort par jour d'entraînement", () => {
    const s = weeklySummary(
      [
        { date: "2026-12-07", noted: true, mealProteinG: 160, postEffortPlanned: true, postEffortHeld: true },
        { date: "2026-12-08", noted: true, mealProteinG: 120, postEffortPlanned: true, postEffortHeld: false },
        { date: "2026-12-09", noted: true, mealProteinG: 155, postEffortPlanned: false, postEffortHeld: false },
      ],
      { status: "moderee", average: 38.2, previousAverage: 35 },
    );
    expect(s).toMatchObject({ days: 3, proteinDays: 2, postEffortDays: 2, postEffortHeldDays: 1 });
    expect(weekReview(s).energy).toContain("+3.2 vs semaine précédente");
    expect(menuReadyLine(false)).toContain("à générer avant le batch");
  });
  it("semaine sans données : rien de faux", () => {
    const s = weeklySummary([], { status: "insuffisant", average: null, previousAverage: null });
    expect(weekReview(s)).toMatchObject({ wins: ["Semaine sans suivi : on repart de zéro, sans rien rattraper"], adjust: null });
  });

  it("d'abord les réussites, puis une seule chose à ajuster, la plus utile", () => {
    const days = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-${String(7 + i).padStart(2, "0")}`, noted: true, mealProteinG: 160, postEffortPlanned: false, postEffortHeld: false }));
    const goal = (id: WeekGoalId, label: string, done: number, target: number): WeekGoal => ({ id, label, done, target, reached: done >= target });
    const goals = (complete: number, weighIns: number) => [goal("completeDays", "Journées à 4 prises", complete, 5), goal("weighIns", "Pesées", weighIns, 3)];
    const ok = { status: "optimale", average: 46, previousAverage: null } as const;
    const review = (g: WeekGoal[], ea: Parameters<typeof weeklySummary>[1] = ok, d = days) => weekReview(weeklySummary(d, ea, g));
    expect(review(goals(5, 3)).wins[0]).toBe("Journées à 4 prises : objectif atteint (5 sur 5)");
    expect(review(goals(5, 3)).adjust).toBeNull();
    expect(review(goals(3, 1)).adjust).toContain("Journées à 4 prises : 3 sur 5");
    expect(review(goals(5, 1)).adjust).toContain("Pesées : 1 sur 3");
    expect(review(goals(3, 1), ok, days.map((d) => ({ ...d, mealProteinG: 90 }))).adjust).toContain("Protéines");
    // Soirs oubliés : c'est le geste du soir qui manque, pas les protéines.
    expect(review(goals(3, 1), ok, days.map((d, i) => (i < 3 ? { ...d, noted: false, mealProteinG: 0 } : d))).adjust).toBe("Touche « Journée suivie » chaque soir : 3 soirs oubliés cette semaine");
    expect(review(goals(5, 1), ok, days.map((d) => ({ ...d, postEffortPlanned: true }))).adjust).toContain("Prise après la séance : 0/6");
    // Énergie disponible basse : la santé avant tout.
    expect(review(goals(0, 0), { status: "basse", average: 28, previousAverage: null }).adjust).toContain("mange davantage");
  });
  it("prévu seulement le jour réglé (défaut dimanche 14h30)", () => {
    const times = { conjoint: "17:30", weekly: { weekday: 7, time: "14:30" } } as const;
    expect(dueNotifications(SUNDAY.date, times).some((n) => n.type === "weekly_summary")).toBe(true);
    expect(dueNotifications("2026-12-12", times).some((n) => n.type === "weekly_summary")).toBe(false);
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
    expect(summary).toMatchObject({ days: 6, proteinDays: 1, postEffortDays: 1, postEffortHeldDays: 1 });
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
    expect(weekly[0]!.msg.text.match(/Une seule chose à ajuster/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
