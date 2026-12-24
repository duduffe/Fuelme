import { describe, expect, it } from "vitest";
import { needsBatch } from "@/domain/batchMove";
import { usesFreshMeat } from "@/domain/shopping";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { createVacation, deleteVacation, loadVacations } from "../vacations";
import { keepWeekReady } from "../weekReady";
import { batchDone } from "./batchState";
import { pendingBatch } from "./batchMove";
import { getWeek, liveWeek, weekProgress } from "./menu";
import { listRecipes } from "./recipes";
import { loadSteps } from "./steps";
import { loadWeekTasks } from "./weekTasks";

const FRIDAY = "2027-01-15";
const MONDAY = "2027-01-25";
const at = (date: IsoDate, time: string): LocalNow => ({ date, time });

function away(from: IsoDate, to: IsoDate) {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "seed_recipes.json");
  expect("weeks" in createVacation(h.db, from, to, at(FRIDAY, "10:00"))).toBe(true);
  return h.db;
}
type Db = ReturnType<typeof away>;
const dishes = (db: Db, week: IsoDate) => {
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  return Object.entries(getWeek(db, week)!.menu).flatMap(([date, day]) => MEAL_SLOTS.map((slot) => ({ date, slot, r: byId.get(day[slot].recipeId ?? -1) })));
};
const dishOf = (db: Db, date: IsoDate, slot: MealSlot) => dishes(db, addDays(date, date === MONDAY ? 0 : -6)).find((m) => m.date === date && m.slot === slot)!.r!;
const texts = (db: Db, date: IsoDate) => loadSteps(db, date, at(date, "06:00")).steps.map((s) => ({ id: s.id, time: s.time, title: s.title, text: s.lines.map((l) => l.text).join(" ") }));

describe("retour de vacances qui ont pris le dimanche du batch", () => {
  it("retour un lundi de Bureau : pas de batch, chaque plat se cuisine le jour même, et rien ne sort d'un frigo vide", () => {
    const db = away("2027-01-16", "2027-01-24");
    keepWeekReady(db, at("2027-01-22", "18:02"));
    const week = dishes(db, MONDAY);
    expect(week.every((m) => m.r && !needsBatch(m.r))).toBe(true);
    expect(dishOf(db, MONDAY, "dejeuner").sos_kind).toBe("secours_bureau");
    expect(dishOf(db, MONDAY, "diner").sos_kind).toBe("placard_5min");
    expect(weekProgress(liveWeek(db, MONDAY, at("2027-01-24", "12:00"))).batchEmpty).toBe(true);
    expect(pendingBatch(db, at(MONDAY, "08:00"))).toBeNull();
    expect(batchDone(db, MONDAY)).toBe(false);

    // Dimanche : quelques articles à acheter en rentrant, puis le sac ; au Bureau, le déjeuner s'achète sur place.
    const sunday = texts(db, "2027-01-24");
    expect(sunday.map((s) => s.id)).toEqual(["retour", "sac"]);
    expect(sunday[0]!.text.split(", ").length).toBeLessThanOrEqual(4);
    expect(sunday[1]!.title).toMatch(/^Prépare ton sac de demain/);
    expect(sunday[1]!.text).toContain("Déjeuner : rien à emporter");
    expect(sunday[1]!.text).not.toContain("Entrée du déjeuner");
    // Lundi : un seul magasin sur le chemin du retour, en voiture, et le dîner attend ; la viande de mardi reste au frigo.
    const monday = texts(db, MONDAY);
    expect(monday.find((s) => s.id === "trajet:aller")!.text).toContain("Prends la voiture : tu fais les courses en rentrant.");
    expect(monday.slice(-4).map((s) => `${s.time} ${s.title.split(",")[0]}`)).toEqual([
      "18:45 Fais les courses en rentrant", "20:00 Range les courses", "20:15 Dîner", "20:45 Prépare ton sac de demain",
    ]);
    expect(monday.find((s) => s.id === "courses")!.text).toMatch(/^Leclerc \/ Carrefour : \d+ articles\. Ton conjoint finit le dîner/);
    expect(monday.some((s) => s.id === "trajet:retour" || s.id === "batch")).toBe(false);
    expect(monday.find((s) => s.id === "soir")!.text).not.toMatch(/congélateur/);
    expect(loadWeekTasks(db, "2027-01-26", at("2027-01-26", "09:00"))).toBeNull();

    // Une fois préparée, la semaine ne se refait plus : un plat changé à la main reste.
    const before = JSON.stringify(getWeek(db, MONDAY)!.menu);
    keepWeekReady(db, at("2027-01-24", "18:02"));
    expect(JSON.stringify(getWeek(db, MONDAY)!.menu)).toBe(before);
    // Vacances annulées : la semaine retrouve son batch.
    deleteVacation(db, loadVacations(db)[0]!.id, at("2027-01-23", "09:00"));
    keepWeekReady(db, at("2027-01-23", "09:02"));
    expect(dishes(db, MONDAY).some((m) => m.r && needsBatch(m.r))).toBe(true);
    expect(dishes(db, MONDAY).some((m) => m.r?.sos_kind)).toBe(false);
  });

  it("retour le dimanche : les courses du matin couvrent aussi ses repas, sauf le petit-déjeuner déjà acheté ; le batch a lieu", () => {
    const db = away("2027-01-16", "2027-01-23");
    for (const friday of [FRIDAY, "2027-01-22"]) keepWeekReady(db, at(friday, "18:02"));
    const SUNDAY = "2027-01-24";
    const [breakfast, lunch, dinner] = (["petit_dejeuner", "dejeuner", "diner"] as const).map((slot) => dishOf(db, SUNDAY, slot));
    const groups = liveWeek(db, MONDAY, at(SUNDAY, "10:00"))!.shopping.groups;
    expect(groups.map((g) => g.store).filter((s) => s !== "en_ligne")).toEqual(["gms"]);
    const items = groups.flatMap((g) => g.items);
    const listed = (r: { title: string }) => items.some((i) => i.sources.includes(r.title));
    for (const r of [lunch!, dinner!]) {
      expect(needsBatch(r)).toBe(false);
      expect(listed(r)).toBe(true);
      // Sa viande, achetée le jour même, ne passe pas par le congélateur.
      if (usesFreshMeat(r)) expect(items.flatMap((i) => (i.sources.length === 1 && i.sources[0] === r.title ? (i.freeze ?? []) : []))).toEqual([]);
    }
    expect(dishes(db, MONDAY).some((m) => m.r?.title === breakfast!.title) || !listed(breakfast!)).toBe(true);
    expect(texts(db, "2027-01-23").map((s) => s.id)).toEqual(["retour", "sac"]);
    expect(texts(db, "2027-01-23")[1]!.text).not.toMatch(/congélateur/);
    expect(texts(db, SUNDAY).filter((s) => ["courses", "rangement", "batch"].includes(s.id)).map((s) => `${s.time} ${s.id}`)).toEqual(["10:00 courses", "11:15 rangement", "14:30 batch"]);
    expect(dishes(db, MONDAY).some((m) => m.r && needsBatch(m.r))).toBe(true);
  });
});
