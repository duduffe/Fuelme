import { describe, expect, it } from "vitest";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { setWorkMode } from "./day";
import { generateWeek, getWeek, menuDays, menuHistory, postponeDinner, repairWeek, restoreDinner, staleSlots } from "./menu";
import { listRecipes } from "./recipes";

const MONDAY = "2027-01-04";
const at = (date: IsoDate, time: string): LocalNow => ({ date, time });

/** Vrai catalogue, semaine type : bureau lundi, mardi et jeudi. Un seul calcul de menu, relu avant chaque essai. */
function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "seed_recipes.json");
  for (const k of [0, 1]) h.db.insert(workouts).values({ eventId: `m${k}`, date: addDays(MONDAY, k), startTime: "12:30", title: "Musculation", discipline: "strength", durationMin: 40 }).run();
  generateWeek(h.db, MONDAY, at("2027-01-01", "10:00"));
  const menu = () => getWeek(h.db, MONDAY)!.menu;
  return { db: h.db, menu, stale: (now: LocalNow) => [...staleSlots(menu(), menuDays(h.db, MONDAY, now), listRecipes(h.db), menuHistory(h.db, MONDAY))] };
}
const main = (menu: ReturnType<ReturnType<typeof setup>["menu"]>) => Object.entries(menu).map(([d, m]) => `${d} ${m.dejeuner.recipeId} ${m.diner.recipeId}`);

describe("un menu qui se répare tout seul", () => {
  const { db, menu, stale } = setup();
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));

  it("semaine à jour : rien ne bouge", () => {
    const before = main(menu());
    expect(repairWeek(db, MONDAY, at("2027-01-01", "18:00"))).toEqual([]);
    expect(main(menu())).toEqual(before);
  });

  it("resto en famille : le plat passe à un soir pas encore cuisiné, ou au congélateur ; tout revient si on change d'avis", () => {
    for (let k = 0; k < 6; k++) {
      const date = addDays(MONDAY, k);
      const now = at(date, "17:00");
      const before = main(menu());
      const dish = menu()[date]!.diner.recipeId!;
      const out = postponeDinner(db, now);
      expect(out.dish).toBe(dish);
      expect(menu()[date]!.diner.recipeId).toBeNull();
      if (out.movedTo) {
        expect(out.movedTo > date).toBe(true);
        expect(menu()[out.movedTo]!.diner.recipeId).toBe(dish);
        if (out.replaced !== null) expect(byId.get(out.replaced)!.batch_cooking).toBe(false);
      }
      // Aucune boîte de demain ne compte sur un dîner qui n'a pas lieu.
      expect(stale(now).filter((s) => s > `${date}~`)).toEqual([]);
      restoreDinner(db, now, out);
      expect(main(menu())[k]).toBe(before[k]);
      if (out.movedTo) expect(menu()[out.movedTo]!.diner.recipeId).toBe(out.replaced);
    }
  });

  it("jour de bureau changé : les repas qui ne conviennent plus sont remplacés d'office, jamais aujourd'hui", () => {
    const now = at(MONDAY, "09:00");
    setWorkMode(db, "2027-01-06", "office");
    const wrong = stale(now);
    const done = repairWeek(db, MONDAY, now);
    expect(done.map((r) => `${r.date}#${r.slot}`)).toEqual(expect.arrayContaining(wrong.filter((s) => s > `${MONDAY}~`)));
    expect(stale(now).filter((s) => s > `${MONDAY}~`)).toEqual([]);
    expect(done.every((r) => r.after !== r.before && r.date > MONDAY)).toBe(true);
    expect(repairWeek(db, MONDAY, now)).toEqual([]);
  });
});
