import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BATCH_WORK_MAX_MIN } from "@/domain/batch";
import { COOKED_STARCH_CARB_RATIO, DAILY_PLATE_CARBS, STARCH_PER_MEAL } from "@/domain/constants";
import { emptySlots, generateWeekMenu, menuUsages, slotCarbTargets, weekBatchLoad, type MenuDay } from "@/domain/menu";
import { RecipeFileSchema } from "@/domain/recipe.schema";
import { addDays } from "@/domain/time";
import { basesBySlug } from "@/domain/purchases";
import { DISCOVERY_WEEK_TARGET, weekDiscoveries } from "@/domain/flavors";
import { mainVegetable } from "@/domain/vegetables";
import type { DayColor, MealSlot } from "@/domain/types";
import { CATALOG_SEASONS } from "../services/recipes";

const seasonOfSlug = new Map(CATALOG_SEASONS.flatMap((x) => x.slugs.map((slug) => [slug, x.seasons] as const)));
const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8")))
  .map((r, i) => ({ ...r, id: i + 1, seasons: seasonOfSlug.get(r.slug) ?? [] }))
  .filter((r) => !r.is_sos);
const colors = (c: DayColor): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: c });
const OFFICE = [true, true, false, true, false, false, false];
const week = (start: string): MenuDay[] =>
  (["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"] as DayColor[]).map((c, i) => ({
    date: addDays(start, i), isOffice: OFFICE[i]!, colors: colors(c), partnerPresent: { dejeuner: !OFFICE[i], diner: true },
    carbs: slotCarbTargets(DAILY_PLATE_CARBS[c], { dejeuner: STARCH_PER_MEAL[c].value, diner: STARCH_PER_MEAL[c].value }, COOKED_STARCH_CARB_RATIO),
    batchAgeDays: i + 1, cookFresh: i >= 5,
  }));

describe("saisons du catalogue : l'été reste jouable sans les plats hivernaux", () => {
  const isWinter = (r: { seasons: readonly string[] }) => r.seasons.includes("hiver");
  it("trois semaines de juillet : aucun repas vide, aucun plat d'hiver, légumes variés, batch proche de l'objectif ; en décembre ils sont proposés", () => {
    let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
    for (let w = 0; w < 3; w++) {
      const ws = addDays("2027-07-05", 7 * w);
      const days = week(ws);
      const menu = generateWeekMenu({ weekStart: ws, days, recipes: catalog, history, batch: { maxWorkMin: BATCH_WORK_MAX_MIN } });
      expect(emptySlots(menu, days), `semaine ${w + 1}`).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
      const used = menuUsages(menu).map((u) => catalog.find((r) => r.id === u.recipeId)!);
      expect(used.filter(isWinter).map((r) => r.slug), `semaine ${w + 1}`).toEqual([]);
      // Variété des légumes avant le temps de batch (Athlète, 17 décembre 2026) : le batch peut dépasser l'objectif de 20 min.
      expect(weekBatchLoad(menu, catalog).activeMin, `semaine ${w + 1} : batch`).toBeLessThanOrEqual(BATCH_WORK_MAX_MIN + 20);
      const mains = new Map<string, Set<number>>();
      for (const u of menuUsages(menu)) {
        const v = u.slot === "dejeuner" || u.slot === "diner" ? mainVegetable(catalog.find((r) => r.id === u.recipeId), basesBySlug(catalog)) : null;
        if (v) mains.set(v, (mains.get(v) ?? new Set<number>()).add(u.recipeId));
      }
      expect(Math.max(...[...mains.values()].map((x) => x.size)), `semaine ${w + 1} : plats avec le même légume principal`).toBeLessThanOrEqual(2);
      history = [...history, ...menuUsages(menu)];
    }
    let winter = 0;
    for (let w = 0; w < 4; w++) {
      const ws = addDays("2026-12-07", 7 * w);
      const menu = generateWeekMenu({ weekStart: ws, days: week(ws), recipes: catalog, history, batch: { maxWorkMin: BATCH_WORK_MAX_MIN } });
      winter += menuUsages(menu).filter((u) => isWinter(catalog.find((r) => r.id === u.recipeId)!)).length;
      history = [...history, ...menuUsages(menu)];
    }
    expect(winter).toBeGreaterThan(0);
  }, 30_000);
});

describe("variété des saveurs : dans la semaine et d'une semaine à l'autre", () => {
  it.each(["2026-12-28", "2027-05-31"])("quatre semaines depuis le %s : au moins 3 plats à découvrir, 9 plats différents, 1 plat au plus déjà servi la semaine d'avant", (start) => {
    let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
    let previous = new Set<number>();
    for (let w = 0; w < 4; w++) {
      const ws = addDays(start, 7 * w);
      const days = week(ws);
      const menu = generateWeekMenu({ weekStart: ws, days, recipes: catalog, history, batch: { maxWorkMin: BATCH_WORK_MAX_MIN } });
      expect(emptySlots(menu, days), ws).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
      const dishes = new Set(menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner").map((u) => u.recipeId));
      expect(dishes.size, `${ws} : plats différents`).toBeGreaterThanOrEqual(9);
      expect(weekDiscoveries([...dishes].map((id) => catalog.find((r) => r.id === id))).length, `${ws} : à découvrir`).toBeGreaterThanOrEqual(DISCOVERY_WEEK_TARGET);
      expect([...dishes].filter((id) => previous.has(id)).length, `${ws} : déjà servis la semaine d'avant`).toBeLessThanOrEqual(1);
      expect(weekBatchLoad(menu, catalog).activeMin, `${ws} : batch`).toBeLessThanOrEqual(BATCH_WORK_MAX_MIN + 20);
      previous = dishes;
      history = [...history, ...menuUsages(menu)];
    }
  }, 30_000);
});
