import { describe, expect, it } from "vitest";
import { MEAL_SLOTS } from "@/domain/types";
import { openDb, runMigrations } from "./db/client";
import { mealLogs, workouts } from "./db/schema";
import { loadSeedIfEmpty } from "./db/seed";
import { setSetting } from "./db/settings";
import { loadDayPlan, officeDayInfo } from "./plan";
import { listFeelings, loadFeeling, saveFeeling } from "./services/feeling";
import { athleteRecipesForDate, generateWeek, getWeek, menuHistory, refreshWeek } from "./services/menu";
import { loadMotivation, loadWeekGoals } from "./services/motivation";
import { loadWeeklySummary } from "./services/weekly";
import type { Notifier } from "./telegram/notifier";
import { runNotifications } from "./telegram/runner";
import { createVacation, deleteVacation, loadVacations, stopVacation } from "./vacations";

const MONDAY = "2026-12-07";
const now = { date: "2026-12-07", time: "10:00" };
function setup(seed = "./src/test-fixtures/seed-minimal.json") {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, seed);
  return h.db;
}
type Db = ReturnType<typeof setup>;
const add = (db: Db, from: string, to: string, at = now) => {
  const res = createVacation(db, from, to, at);
  if ("error" in res) throw new Error(res.error);
  for (const w of res.weeks) refreshWeek(db, w, at);
};
const ids = (db: Db, date: string) => MEAL_SLOTS.map((s) => getWeek(db, MONDAY)!.menu[date]![s].recipeId);
function recorder() {
  const sent: { role: string; text: string; buttons: string[] }[] = [];
  const notifier = {
    chatIds: { athlete: "1", conjoint: "2" },
    transport: { send: async (chatId: string, msg: { text: string; keyboard?: { inline_keyboard: { callback_data: string }[][] } }) => void sent.push({ role: chatId === "1" ? "athlete" : "conjoint", text: msg.text, buttons: (msg.keyboard?.inline_keyboard ?? []).flat().map((b) => b.callback_data) }) },
  } as unknown as Notifier;
  return { sent, notifier };
}

describe("mode vacances", () => {
  it("repas masqués, courses allégées, régénération sans plat ces jours-là, et retour des plats prévus à l'annulation", () => {
    const db = setup("./seed_recipes.json");
    generateWeek(db, MONDAY, now);
    const before = ids(db, "2026-12-10");
    expect(before.some((x) => x !== null)).toBe(true);
    const qty = () => getWeek(db, MONDAY)!.shopping.groups.flatMap((g) => g.items).length;
    const full = qty();
    add(db, "2026-12-10", "2026-12-20");
    expect(ids(db, "2026-12-10")).toEqual([null, null, null, null]);
    expect(athleteRecipesForDate(db, "2026-12-10")).toEqual({});
    expect(qty()).toBeLessThan(full);
    expect(menuHistory(db, "2026-12-14").some((u) => u.date >= "2026-12-10")).toBe(false);
    generateWeek(db, MONDAY, now);
    expect(ids(db, "2026-12-11")).toEqual([null, null, null, null]);
    for (const w of deleteVacation(db, loadVacations(db)[0]!.id, now)) refreshWeek(db, w, now);
    expect(ids(db, "2026-12-10")).toEqual(before);
  }, 20_000);

  it("ni Bureau ni déficit ; « je suis rentrée » rouvre dès aujourd'hui", () => {
    const db = setup();
    setSetting(db, "office_default_weekdays", [1, 2, 3, 4, 5]);
    add(db, "2026-12-08", "2026-12-12");
    expect(officeDayInfo(db, "2026-12-08")).toMatchObject({ office: false, travel: false, source: "vacances" });
    expect(loadDayPlan(db, "2026-12-08", now).targets.energy.goal.reasons).toContain("vacances");
    stopVacation(db, { date: "2026-12-10", time: "09:00" });
    expect(officeDayInfo(db, "2026-12-10").office).toBe(true);
    expect(officeDayInfo(db, "2026-12-09").office).toBe(false);
  });

  it("séries, objectifs et bilan de la semaine en tiennent compte", () => {
    const db = setup();
    const full = (date: string) => MEAL_SLOTS.forEach((slot) => db.insert(mealLogs).values({ date, slot, status: "valide", snapshot: {} }).run());
    ["2026-12-07", "2026-12-08"].forEach(full);
    add(db, "2026-12-09", "2026-12-20");
    const back = { date: "2026-12-21", time: "08:00" };
    expect(loadMotivation(db, back).meals.current).toBe(2);
    expect(loadMotivation(db, { date: "2026-12-10", time: "08:00" }).remaining).toEqual([]);
    expect(loadWeekGoals(db, MONDAY, "2026-12-13").map((g) => [g.id, g.done, g.target])).toEqual([["completeDays", 2, 2], ["weighIns", 0, 1]]);
    expect(loadWeekGoals(db, "2026-12-14", "2026-12-20")).toEqual([]);
    expect(loadWeeklySummary(db, back).summary).toMatchObject({ days: 0, vacation: true });
    expect(loadWeeklySummary(db, { date: "2026-12-13", time: "14:30" }).nextWeekMenuReady).toBe("vacances");
  });

  it("Telegram : un mot au départ, un au retour, les séances, et rien d'autre", async () => {
    const db = setup();
    add(db, "2026-12-08", "2026-12-09");
    db.insert(workouts).values({ eventId: "e1", date: "2026-12-09", title: "Footing", discipline: "run", startTime: "10:00", durationMin: 45 }).run();
    const { sent, notifier } = recorder();
    const run = async (date: string, times: string[]) => {
      for (const time of times) await runNotifications(db, notifier, { date, time });
    };
    const all = ["06:15", "09:00", "12:45", "17:30", "18:00", "18:01"];
    await run("2026-12-07", ["18:00"]);
    const eve = sent.find((s) => s.role === "athlete" && s.text.includes("Ce soir"))!;
    expect(eve.text).toContain("🏖 vacances");
    expect(eve.text).not.toContain("À préparer");
    sent.length = 0;
    await run("2026-12-08", all);
    expect(sent.map((s) => s.role)).toEqual(["athlete"]);
    expect(sent[0]!.text).toContain("Vacances jusqu'au mer. 9/12");
    sent.length = 0;
    await run("2026-12-09", all);
    expect(sent.every((s) => s.role === "athlete")).toBe(true);
    expect(sent.filter((s) => s.text.includes("Footing")).length).toBeGreaterThan(0);
    expect(sent.filter((s) => !s.text.includes("Footing")).map((s) => s.text.split("\n")[0])).toEqual(["🧳 <b>Demain, on reprend</b>"]);
  }, 20_000);
});

describe("faim et énergie", () => {
  it("une réponse par jour, modifiable ; 3 jours difficiles mettent le déficit en pause dès le lendemain", () => {
    const db = setup();
    setSetting(db, "body_goal", { mode: "affiner", since: MONDAY });
    saveFeeling(db, "2026-12-07", "ok");
    saveFeeling(db, "2026-12-07", "faim");
    expect(listFeelings(db, "2026-12-07")).toEqual([{ date: "2026-12-07", feeling: "faim" }]);
    saveFeeling(db, "2026-12-08", "fatigue");
    saveFeeling(db, "2026-12-09", "faim");
    const at = { date: "2026-12-09", time: "19:00" };
    expect(loadFeeling(db, "2026-12-09").advice.join(" ")).toContain("en pause jusqu'au 16/12");
    const reasons = (date: string) => loadDayPlan(db, date, at).targets.energy.goal.reasons;
    expect(reasons("2026-12-09")).not.toContain("faim_energie");
    expect(reasons("2026-12-10")).toContain("faim_energie");
    expect(reasons("2026-12-16")).toContain("faim_energie");
    expect(reasons("2026-12-17")).not.toContain("faim_energie");
  });
  it("question posée dans le message du soir, une fois répondue elle n'y est plus", async () => {
    const db = setup();
    const a = recorder();
    await runNotifications(db, a.notifier, { date: MONDAY, time: "18:00" });
    expect(a.sent.flatMap((s) => s.buttons)).toContain(`feel:ok:${MONDAY}`);
    saveFeeling(db, "2026-12-08", "ok");
    const b = recorder();
    await runNotifications(db, b.notifier, { date: "2026-12-08", time: "18:00" });
    expect(b.sent.flatMap((s) => s.buttons).some((x) => x.startsWith("feel:"))).toBe(false);
  });
});
