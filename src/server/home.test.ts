import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { workouts } from "./db/schema";
import { isEvening, loadHome, loadWeekDays, weekTodo } from "./home";
import { closeDay, markStep } from "./services/steps";
import { generateWeek } from "./services/menu";
import { createVacation } from "./vacations";

const D = "2027-01-04"; // lundi au bureau, premier jour du lancement
const at = (time: string, date = D) => ({ date, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  const { db } = h;
  loadSeedIfEmpty(db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(db, D, at("18:00", "2027-01-01"));
  const add = (date: string) => db.insert(workouts).values({ eventId: `m-${date}`, date, startTime: "12:30", title: "Musculation", discipline: "strength", durationMin: 40, tssPlanned: 25 }).run();
  add(D);
  return { db, add };
}

describe("accueil : maintenant et ensuite", () => {
  it("avance tout seul, consigne après consigne, sans bouton à toucher", () => {
    const { db } = setup();
    const lunch = loadHome(db, at("13:20"));
    expect(lunch.now?.title).toBe("Déjeuner");
    expect(lunch.next).toMatchObject({ tomorrow: false, step: { title: "Collation" } });
    // L'écran avance à la fin du déjeuner affiché, puis à la consigne suivante.
    expect(lunch.changesInS).toBe(50 * 60);
    const after = loadHome(db, at("14:10"));
    expect(after.now).toBeNull();
    expect(after.next?.step.title).toBe("Collation");
    expect(after.changesInS).toBe(140 * 60);
    expect(loadHome(db, at("16:30")).now?.title).toBe("Collation");
  });
  it("la muscu de midi passe devant le déjeuner ; « Fait » fait passer à la suite", () => {
    const { db } = setup();
    expect(loadHome(db, at("12:40"))).toMatchObject({ now: { title: "Pars à la muscu" }, next: { step: { title: "Déjeuner" } } });
    expect(markStep(db, D, "prise:petit_dejeuner", at("08:30"))).toBe(true);
    expect(loadHome(db, at("08:31")).now).toBeNull();
    expect(loadHome(db, at("08:31")).next?.step.title).toBe("Bois ton shaker avant ta séance");
  });
  it("le soir, le seul geste ; ensuite, la première consigne de demain", () => {
    const { db } = setup();
    const evening = loadHome(db, at("20:30"));
    expect(isEvening(evening.now!)).toBe(true);
    expect(evening.next).toMatchObject({ tomorrow: true });
    closeDay(db, D, at("20:31"));
    expect(loadHome(db, at("20:32"))).toMatchObject({ now: null, next: { tomorrow: true }, yesterday: null });
  });
  it("hier oublié : proposé jusqu'à midi, plus une fois validé", () => {
    const { db } = setup();
    expect(loadHome(db, at("08:00", "2027-01-05")).yesterday).toBe(D);
    expect(loadHome(db, at("12:00", "2027-01-05")).yesterday).toBeNull();
    closeDay(db, D, at("08:01", "2027-01-05"));
    expect(loadHome(db, at("08:02", "2027-01-05")).yesterday).toBeNull();
  });
  it("une seule ligne de motivation, avec le jour du lancement", () => {
    const { db } = setup();
    const home = loadHome(db, at("09:30"));
    expect(home.launch).toBe(true);
    expect(home.line).toMatch(/^Lancement, jour 1 sur 14\. Dans 3 jours suivis, tu gagnes : /);
    closeDay(db, D, at("20:31"));
    expect(loadHome(db, at("20:32")).line).toMatch(/^Lancement, jour 1 sur 14\. Série repas : 1 jour\. Encore \d+ et tu gagnes : /);
    expect(loadHome(db, at("09:30", "2027-01-19"))).toMatchObject({ launch: false });
  });
  it("vacances : plus rien à suivre, sauf partir en séance", () => {
    const { db, add } = setup();
    createVacation(db, "2027-01-05", "2027-01-08", at("09:00"));
    expect(loadHome(db, at("09:00", "2027-01-06"))).toMatchObject({ now: null, next: null, yesterday: null });
    add("2027-01-06");
    expect(loadHome(db, at("09:00", "2027-01-06"))).toMatchObject({ now: null, next: { tomorrow: false, step: { title: "Pars à la muscu" } } });
  });
});

describe("bandeau de la semaine", () => {
  it("sept jours, du lundi au dimanche, avec les vacances", () => {
    const { db } = setup();
    createVacation(db, "2027-01-09", "2027-01-10", at("09:00"));
    const days = loadWeekDays(db, "2027-01-06", at("09:00"));
    expect(days.map((d) => d.date)).toEqual(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"]);
    expect(days.filter((d) => d.isVacation).map((d) => d.weekday)).toEqual([6, 7]);
  });
  it("ce qui reste à préparer : rien si la semaine est prête, le menu de la suivante dès le vendredi", () => {
    const { db } = setup();
    expect(weekTodo(db, at("09:00"))).toBeNull();
    expect(weekTodo(db, at("09:00", "2027-01-08"))).toMatchObject({ week: "2027-01-11", step: { id: "menu", n: 1 } });
    createVacation(db, "2027-01-11", "2027-01-17", at("09:00", "2027-01-08"));
    expect(weekTodo(db, at("09:00", "2027-01-08"))).toBeNull();
  });
});
