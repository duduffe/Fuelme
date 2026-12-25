import { describe, expect, it } from "vitest";
import { leftToBuy } from "@/domain/shopping";
import type { LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { getSetting } from "../db/settings";
import { loadHome } from "../home";
import { stepMessage } from "../telegram/stepMessages";
import { createVacation } from "../vacations";
import { listFridge } from "./fridge";
import { cartAll, toggleCart } from "./fridgeSync";
import { generateWeek, getWeek, liveWeek, toggleShoppingItem } from "./menu";
import { closeDay, closingText, loadSteps, markStep } from "./steps";
import { loadWeekTasks } from "./weekTasks";

const MONDAY = "2027-01-11";
const FRIDAY = "2027-01-08";
const SATURDAY = "2027-01-09";
const SUNDAY = "2027-01-10";
const at = (time: string, date = SATURDAY): LocalNow => ({ date, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(h.db, MONDAY, at("18:00", FRIDAY));
  return h.db;
}
type Db = ReturnType<typeof setup>;
const left = (db: Db) => { const w = liveWeek(db, MONDAY, at("10:00"))!; return leftToBuy(w.shopping.groups, w.shopping).flatMap((g) => g.items); };
const step = (db: Db, date: string, id: string, time = "10:00") => loadSteps(db, date, at(time, date)).steps.find((s) => s.id === id);

describe("samedi : les courses de la semaine qui vient", () => {
  it("à 10 h, magasin par magasin ; la veille au soir, l'heure est annoncée", () => {
    const db = setup();
    expect(loadHome(db, at("10:05")).now).toMatchObject({ id: "courses", time: "10:00", title: "Fais les courses", link: { href: `/courses?w=${MONDAY}` } });
    const names = step(db, SATURDAY, "courses")!.lines.flatMap((l) => l.how ?? []);
    for (const i of left(db)) expect(names.some((n) => n.startsWith(`${i.name.split(" ou ")[0]!.split(" (")[0]}`)), i.name).toBe(true);
    expect(step(db, FRIDAY, "soir")!.lines.map((l) => l.text)).toContain("Demain à 10 h : les courses. Le menu est prêt, ta liste aussi.");
  });
  it("« Tout est acheté » : tout passe dans le chariot et au frigo, sauf « pas trouvé » ; l'écran passe à la suite", () => {
    const db = setup();
    const [first, second] = left(db);
    toggleShoppingItem(db, MONDAY, first!.key, "missing");
    toggleCart(db, MONDAY, second!.key, at("10:30"));
    expect(step(db, SATURDAY, "courses")!.title).toBe("Finis les courses");
    expect(markStep(db, SATURDAY, "courses", at("11:30"))).toBe(true);
    const { shopping } = getWeek(db, MONDAY)!;
    expect(shopping.missing).toEqual([first!.key]);
    expect(shopping.checked).toContain(second!.key);
    expect(left(db)).toEqual([]);
    expect(listFridge(db).length).toBeGreaterThan(0);
    const day = loadSteps(db, SATURDAY, at("11:31"));
    expect(day.done.has("courses")).toBe(true);
    expect(day.steps.find((s) => s.id === "courses")!.lines).toEqual([]);
    // Le dimanche, il n'en est plus question.
    expect(step(db, SUNDAY, "courses")).toBeUndefined();
  });
  it("erreur : « Je n'ai pas encore fait les courses » remet la liste entière", () => {
    const db = setup();
    const before = left(db).map((i) => i.key);
    cartAll(db, MONDAY, at("11:30"), true);
    cartAll(db, MONDAY, at("11:31"), false);
    expect(left(db).map((i) => i.key)).toEqual(before);
    expect(getSetting(db, "shopping_done_week")).toBeNull();
    expect(listFridge(db)).toEqual([]);
  });
  it("le dernier article coché termine les courses ; un article décoché les rouvre", () => {
    const db = setup();
    const all = left(db);
    for (const i of all.slice(1)) toggleShoppingItem(db, MONDAY, i.key);
    expect(loadWeekTasks(db, SATURDAY, at("11:00"))!.done.courses).toBe(false);
    toggleCart(db, MONDAY, all[0]!.key, at("11:00"));
    expect(getSetting(db, "shopping_done_week")).toBe(MONDAY);
    toggleCart(db, MONDAY, all[0]!.key, at("11:01"));
    expect(getSetting(db, "shopping_done_week")).toBeNull();
    expect(step(db, SATURDAY, "courses")!.lines.flatMap((l) => l.how ?? []).length).toBeGreaterThan(0);
  });
  it("placard : « Il en manque » fait passer le produit dans la liste du magasin", () => {
    const db = setup();
    const pantry = liveWeek(db, MONDAY, at("10:00"))!.shopping.groups.flatMap((g) => g.items).find((i) => i.pantry)!;
    const before = step(db, SATURDAY, "courses")!.lines;
    expect(before[0]).toMatchObject({ text: expect.stringMatching(/^Avant de partir, vérifie ton placard : \d+ produits?\.$/), list: true });
    toggleCart(db, MONDAY, pantry.key, at("09:50"), "restock");
    expect(left(db).map((i) => i.key)).toContain(pantry.key);
    const after = step(db, SATURDAY, "courses")!.lines;
    expect(after.filter((l) => l.text.startsWith("Avant de partir")).flatMap((l) => l.how ?? []).length).toBe(before[0]!.how!.length - 1);
  });
  it("pas faites le samedi : elles reviennent le dimanche, avant le batch", () => {
    const db = setup();
    const sunday = loadSteps(db, SUNDAY, at("09:00", SUNDAY)).steps;
    expect(sunday.filter((s) => s.kind === "courses" || s.kind === "batch").map((s) => [s.id, s.time])).toEqual([["courses", "10:00"], ["batch", "14:30"]]);
  });
  it("« Journée suivie » le dit avant de le noter", () => {
    const db = setup();
    expect(closingText(db, loadSteps(db, SATURDAY, at("20:00")))).toMatch(/si tu as .*fait les courses\.$/);
    closeDay(db, SATURDAY, at("20:30"));
    expect(left(db)).toEqual([]);
    expect(closingText(db, loadSteps(db, SATURDAY, at("20:31")))).not.toContain("courses");
  });
});

describe("dimanche : le batch", () => {
  it("à 14 h 30, avec sa durée ; « Tout est cuisiné » remplit le frigo", () => {
    const db = setup();
    cartAll(db, MONDAY, at("11:30"), true);
    expect(step(db, SATURDAY, "soir")!.lines.map((l) => l.text).join(" ")).toMatch(/Demain à 14 h 30 : le batch, .* en cuisine\./);
    const s = step(db, SUNDAY, "batch", "14:30")!;
    expect(s).toMatchObject({ time: "14:30", title: "Fais le batch", link: { href: `/batch?w=${MONDAY}` } });
    expect(markStep(db, SUNDAY, "batch", at("17:00", SUNDAY))).toBe(true);
    expect(loadSteps(db, SUNDAY, at("17:01", SUNDAY)).done.has("batch")).toBe(true);
    expect(listFridge(db).some((f) => f.cooked)).toBe(true);
  });
});

describe("jours sans courses ni batch", () => {
  it("en semaine, pas de menu, vacances la semaine qui vient : rien", () => {
    const db = setup();
    for (const date of ["2027-01-06", FRIDAY, MONDAY, "2027-01-13"]) expect(loadWeekTasks(db, date, at("09:00", date)), date).toBeNull();
    expect(loadWeekTasks(db, "2027-01-16", at("09:00", "2027-01-16"))).toBeNull(); // semaine du 18 : pas de menu
    createVacation(db, MONDAY, "2027-01-17", at("09:00", FRIDAY));
    expect(loadWeekTasks(db, SATURDAY, at("09:00"))).toBeNull();
  });
  it("retour de vacances qui ont pris le week-end : les courses le jour du retour", () => {
    const db = setup();
    createVacation(db, SATURDAY, "2027-01-11", at("09:00", FRIDAY));
    expect(loadWeekTasks(db, "2027-01-12", at("09:00", "2027-01-12"))).toMatchObject({ week: MONDAY, batch: null, done: { courses: false } });
    expect(loadWeekTasks(db, "2027-01-13", at("09:00", "2027-01-13"))).toBeNull();
  });
});

describe("Telegram : la même consigne", () => {
  it("les magasins, la liste repliée, et le bouton « Tout est acheté »", () => {
    const db = setup();
    const { text, keyboard } = stepMessage(step(db, SATURDAY, "courses")!, SATURDAY);
    expect(text).toMatch(/^<b>10 h · Fais les courses<\/b>\n/);
    expect(text).toContain("<blockquote expandable>");
    expect(text).not.toContain("Mes progrès");
    expect(keyboard!.inline_keyboard[0]).toEqual([{ text: "✅ Tout est acheté", callback_data: `step:done:${SATURDAY}:courses` }]);
    const batch = stepMessage(step(db, SUNDAY, "batch")!, SUNDAY);
    expect(batch.text).toContain("Dans l'appli, touche « Batch » puis « Je commence ».");
  });
});
