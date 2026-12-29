import { describe, expect, it } from "vitest";
import { LAUNCH_CHECKS } from "@/domain/season";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { createVacation } from "../vacations";
import { logExtra, logMeal, mealLogsFor, moveWorkout, setOfficeDay, setWorkMode } from "./day";
import { generateWeek, getWeek } from "./menu";
import { loadLaunch, loadMotivation } from "./motivation";
import { closeDay, DAY_DONE, loadSteps, markStep, toClose } from "./steps";

const D = "2026-12-08"; // mardi, au bureau
const at = (time: string, date = D) => ({ date, time });
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};
const muscu = (db: ReturnType<typeof fresh>, date = D) =>
  db.insert(workouts).values({ eventId: `m-${date}`, date, startTime: "12:15", title: "Musculation", discipline: "strength", durationMin: 45 }).returning().get().id;

describe("les consignes d'une journée, depuis la base", () => {
  it("les plats du menu, la séance et le sac de demain ; ce qui est fait est coché", () => {
    const db = fresh();
    generateWeek(db, "2026-12-07", at("18:00", "2026-12-04"));
    const id = muscu(db);
    const day = loadSteps(db, D, at("07:00"));
    expect(day.steps.map((s) => s.id)).toEqual(["trajet:aller", "prise:petit_dejeuner", "prise:tampon_seance", `seance:${id}`, "prise:dejeuner", "prise:collation", "trajet:retour", "prise:diner", "soir"]);
    expect(day.steps.find((s) => s.id === "prise:dejeuner")!.lines.map((l) => l.text).join(" ")).toMatch(/Ta boîte : Filet mignon .*, avec \d+ g de patate douce rôtie\./);
    expect(day).toMatchObject({ closed: false });
    expect([...day.done]).toEqual([]);
    logMeal(db, D, "petit_dejeuner", "valide", at("08:30"));
    db.update(workouts).set({ status: "completed" }).run();
    expect([...loadSteps(db, D, at("13:00")).done].sort()).toEqual(["prise:petit_dejeuner", `seance:${id}`]);
  });

  it("pesée le lundi, le mercredi et le vendredi", () => {
    const db = fresh();
    const weighs = ["07", "08", "09", "10", "11", "12", "13"].filter((d) => JSON.stringify(loadSteps(db, `2026-12-${d}`, at("05:00", `2026-12-${d}`)).steps).includes("Pèse-toi"));
    expect(weighs).toEqual(["07", "09", "11"]);
  });

  it("congés : la muscu de 7 h et le petit-déjeuner attendent 9 h 30 ; mêmes plats, mêmes séances", () => {
    const db = fresh();
    const MON = "2026-12-28";
    const early = at("05:00", MON);
    const { id } = db.insert(workouts).values({ eventId: "r", date: MON, startTime: "07:00", title: "Renfo, vidéo complète, 30 min", discipline: "strength", durationMin: 30 }).returning().get();
    setWorkMode(db, MON, "remote");
    generateWeek(db, MON, at("18:00", "2026-12-25"));
    const menu = JSON.stringify(getWeek(db, MON));
    const times = () => loadSteps(db, MON, early).steps.map((s) => `${s.id.split(":").slice(0, 2).join(":").replace(/^seance.*/, "seance")} ${s.time}`);
    expect(times().slice(0, 2)).toEqual(["prise:tampon 06:45", "seance 06:55"]);
    setWorkMode(db, MON, "leave");
    expect(times().slice(0, 2)).toEqual(["prise:petit_dejeuner 09:30", "seance 10:25"]);
    expect(loadSteps(db, MON, early).steps[0]!.lines[0]!.text).toBe("Pèse-toi avant de manger.");
    expect(JSON.stringify(getWeek(db, MON))).toBe(menu);
    setSetting(db, "leave_breakfast", "08:30");
    expect(times().slice(0, 2)).toEqual(["prise:petit_dejeuner 08:30", "seance 09:25"]);
    // Une heure choisie dans « Un imprévu ? » gagne toujours.
    moveWorkout(db, id, "07:00", early);
    expect(times().slice(0, 2)).toEqual(["prise:tampon 06:45", "seance 06:55"]);
    expect(loadSteps(db, MON, early).steps[1]!.lines.at(-1)!.text).toBe("Petit-déjeuner après, à 8 h 30.");
  });

  it("vacances : la séance seulement, et rien à valider ; la veille au soir l'annonce", () => {
    const db = fresh();
    createVacation(db, "2026-12-09", "2026-12-10", at("10:00"));
    const id = muscu(db, "2026-12-09");
    expect(loadSteps(db, "2026-12-09", at("05:00", "2026-12-09")).steps.map((s) => s.id)).toEqual([`seance:${id}`]);
    expect(closeDay(db, "2026-12-09", at("20:00", "2026-12-09"))).toBe(false);
    expect(toClose(db, "2026-12-09", at("08:00", "2026-12-10"))).toBe(false);
    const eve = loadSteps(db, D, at("20:00")).steps.at(-1)!;
    expect(eve).toMatchObject({ id: DAY_DONE, title: "Ta journée est finie" });
    expect(eve.lines[0]!.text).toContain("Demain, vacances");
  });

  it("demain, une séance sans horaire : le dire la veille au soir, avec l'heure choisie", () => {
    const db = fresh();
    setOfficeDay(db, "2026-12-09", false);
    db.insert(workouts).values({ eventId: "s", date: "2026-12-09", startTime: null, title: "Sortie vélo", discipline: "ride", durationMin: 60, tssPlanned: 50 }).run();
    expect(loadSteps(db, D, at("20:00")).steps.at(-1)!.lines.map((l) => l.text)).toContainEqual(expect.stringMatching(/^Demain, « Sortie vélo » n'a pas d'heure : je l'ai placée à \d+ h( \d+)?\.$/));
  });
});

describe("« Fait » et « Journée suivie »", () => {
  it("« Fait » note les prises de la consigne, une seule fois ; une consigne inconnue ne note rien", () => {
    const db = fresh();
    expect(markStep(db, D, "prise:petit_dejeuner", at("08:30"))).toBe(true);
    expect(markStep(db, D, "prise:petit_dejeuner", at("08:31"))).toBe(true);
    expect([...mealLogsFor(db, D)]).toEqual([["petit_dejeuner", "valide"]]);
    expect(markStep(db, D, "prise:brunch", at("08:31"))).toBe(false);
    expect(markStep(db, "2026-12-05", "prise:diner", at("08:31"))).toBe(false);
  });

  it("« Journée suivie » : tout ce qui n'a pas été noté autrement l'est comme prévu, et la série avance", () => {
    const db = fresh();
    setOfficeDay(db, D, false); // jour sans séance : marche à 11 h
    logMeal(db, D, "dejeuner", "hors_plan", at("13:00"), "normal");
    expect(toClose(db, D, at("20:00"))).toBe(true);
    expect(markStep(db, D, DAY_DONE, at("20:05"))).toBe(true);
    const logs = mealLogsFor(db, D);
    expect(logs.get("dejeuner")).toBe("hors_plan");
    expect(["petit_dejeuner", "collation", "diner"].map((k) => logs.get(k))).toEqual(["valide", "valide", "valide"]);
    const after = loadSteps(db, D, at("20:06"));
    expect(after.closed).toBe(true);
    expect(after.done.has("marche")).toBe(true);
    expect(toClose(db, D, at("20:06"))).toBe(false);
    // Un jour entièrement suivi compte pour la série.
    expect(closeDay(db, "2026-12-09", at("20:00", "2026-12-09"))).toBe(true);
    expect(loadMotivation(db, at("20:01", "2026-12-09")).meals.current).toBeGreaterThanOrEqual(1);
  });

  it("possible le lendemain, pas après ; les marques anciennes sont oubliées", () => {
    const db = fresh();
    expect(closeDay(db, D, at("07:00", "2026-12-09"))).toBe(true);
    expect(closeDay(db, D, at("07:00", "2026-12-10"))).toBe(false);
    expect(closeDay(db, "2026-12-10", at("20:00", "2026-12-10"))).toBe(true);
    expect(Object.keys(getSetting(db, "steps_done"))).toEqual(["2026-12-10"]);
  });

  it("lancement : les règles du jour sont tenues aussi, sauf celles de l'assiette après un repas ou un extra « autre chose »", () => {
    const db = fresh();
    const L = "2027-01-04";
    closeDay(db, L, at("20:00", L));
    expect([...loadLaunch(db, L)!.checks].sort()).toEqual([...LAUNCH_CHECKS].sort());
    const M = "2027-01-05";
    logExtra(db, M, "normal", at("19:00", M));
    closeDay(db, M, at("20:00", M));
    expect(loadLaunch(db, M)!.checks).toEqual(["bouger"]);
  });
});
