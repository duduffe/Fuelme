import { describe, expect, it } from "vitest";
import { plannedMealsKcal, servedMealsKcal } from "@/domain/dayEnergy";
import { starchPortionG } from "@/domain/starchPortion";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { logMeal, setWorkMode } from "./day";
import { athleteRecipesForDate, generateWeek, getWeek, liveWeek, loadMealPlan, menuDays, menuHistory, staleSlots, toggleShoppingItem, weekAffectedMeals, weekDates } from "./menu";
import { listRecipes } from "./recipes";
import { cartAll, toggleCart } from "./fridgeSync";
import { pendingRepairs, postponeDinner, putRescue, repairWeek, replaceLacking, restoreDinner } from "./repair";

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
  const { db, menu } = setup();
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));

  it("chaque jour tombe juste, et la liste de courses achète exactement les féculents des assiettes", () => {
    const cooked = new Map<string, number>();
    for (const date of weekDates(MONDAY)) {
      const plan = loadMealPlan(db, date, at("2027-01-01", "10:00"));
      const dishes = athleteRecipesForDate(db, date);
      expect(servedMealsKcal(plan, dishes)! - plannedMealsKcal(plan), date).toBeGreaterThanOrEqual(0);
      for (const slot of ["dejeuner", "diner"] as const) {
        const dose = plan.intakes.find((i) => i.kind === slot)!.starch!.value;
        const kind = dishes[slot]!.lego.starch_options[0]!;
        if (!dishes[slot]!.starch_included) cooked.set(kind, (cooked.get(kind) ?? 0) + starchPortionG(dose, kind));
      }
    }
    const bought = getWeek(db, MONDAY)!.shopping.groups.flatMap((g) => g.items).flatMap((i) => /Féculents Lego : (\d+) g cuits/.exec(JSON.stringify(i))?.[1] ?? []).map(Number);
    expect(bought.sort((a, b) => a - b)).toEqual([...cooked.values()].sort((a, b) => a - b));
  });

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
      expect([...pendingRepairs(db, MONDAY, now).keys()].filter((s) => s.startsWith(addDays(date, 1)))).toEqual([]);
      restoreDinner(db, now, out);
      expect(main(menu())[k]).toBe(before[k]);
      if (out.movedTo) expect(menu()[out.movedTo]!.diner.recipeId).toBe(out.replaced);
    }
  });
});

describe("réparer avant, puis après les courses du samedi", () => {
  const { db, menu, stale } = setup();
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const dishes = () => Object.values(menu()).flatMap((d) => [d.dejeuner.recipeId, d.diner.recipeId]).sort();
  const SATURDAY = "2027-01-02";

  it("avant : tout plat qui ne convient plus au jour est remplacé par le premier du classement", () => {
    const now = at("2027-01-01", "19:00");
    setWorkMode(db, "2027-01-06", "office");
    db.insert(workouts).values({ eventId: "long", date: "2027-01-08", startTime: "08:00", title: "Sortie longue", discipline: "ride", durationMin: 200, tssPlanned: 170 }).run();
    expect(stale(now).length).toBeGreaterThan(0);
    const done = repairWeek(db, MONDAY, now);
    expect(done.length).toBeGreaterThan(0);
    expect(stale(now)).toEqual([]);
    expect(repairWeek(db, MONDAY, now)).toEqual([]);
  });

  it("après : la couleur du jour ne fait plus rien changer, ce qui est acheté se mange", () => {
    const now = at(SATURDAY, "10:00");
    db.insert(workouts).values({ eventId: "dure", date: "2027-01-09", startTime: "08:00", title: "Sortie longue", discipline: "ride", durationMin: 240, tssPlanned: 220 }).run();
    expect(stale(now).length).toBeGreaterThan(0);
    expect(repairWeek(db, MONDAY, now)).toEqual([]);
  });

  it("après : une boîte impossible s'échange avec un autre jour, sans rien racheter ; à défaut, le secours, la veille seulement", () => {
    for (let k = 0; k < 5; k++) {
      const date = addDays(MONDAY, k);
      const before = dishes();
      setWorkMode(db, date, "office");
      const early = repairWeek(db, MONDAY, at(SATURDAY, "12:00"));
      expect(dishes()).toEqual(before);
      expect(early.every((r) => r.why === "bureau" || r.why === "menu")).toBe(true);
      repairWeek(db, MONDAY, at(addDays(date, -1), "18:00"));
      expect([...pendingRepairs(db, MONDAY, at(addDays(date, -1), "18:00")).keys()].filter((s) => s.startsWith(date))).toEqual([]);
    }
  });

  it("allergie : jamais d'œufs à un repas partagé ; l'échange d'abord, le secours le jour même", () => {
    const eggs = listRecipes(db).find((r) => r.egg_status === "athlete_seule" && r.slots.includes("diner") && r.batch_cooking === false)!;
    const date = "2027-01-06";
    putRescue(db, date, "diner", eggs.id, at(MONDAY, "08:00"));
    expect(pendingRepairs(db, MONDAY, at(MONDAY, "08:00")).get(`${date}#diner`)).toBe("allergie");
    // Lundi, aucun autre dîner sans le conjoint : on attend, son agenda peut encore changer.
    const early = repairWeek(db, MONDAY, at(MONDAY, "08:00"));
    if (early.length === 0) {
      const done = repairWeek(db, MONDAY, at(date, "08:00"), date);
      expect(done).toMatchObject([{ date, slot: "diner", before: eggs.id, why: "allergie" }]);
    }
    expect(byId.get(menu()[date]!.diner.recipeId!)!.egg_status).not.toBe("athlete_seule");
  });

  it("un repas noté a eu lieu : il ne change plus", () => {
    const date = "2027-01-07";
    const eggs = listRecipes(db).find((r) => r.egg_status === "athlete_seule" && r.slots.includes("diner"))!;
    putRescue(db, date, "diner", eggs.id, at(date, "08:00"));
    expect(logMeal(db, date, "diner", "valide", at(date, "19:45")).ok).toBe(true);
    expect(repairWeek(db, MONDAY, at(date, "19:50"), date).filter((r) => r.date === date && r.slot === "diner")).toEqual([]);
  });
});

describe("un article introuvable, le jour des courses", () => {
  const { db, menu } = setup();
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const now = at("2027-01-02", "10:40");
  const items = () => liveWeek(db, MONDAY, now)!.shopping.groups.flatMap((g) => g.items);
  const affected = () => weekAffectedMeals(db, liveWeek(db, MONDAY, now)!, now);
  /** Un article acheté, dont dépend au moins un dîner à partir de mardi. */
  const main = items().filter((i) => !i.pantry).find((i) => {
    toggleShoppingItem(db, MONDAY, i.key, "missing");
    const hit = affected().some((m) => m.slot === "diner" && m.date > MONDAY);
    toggleShoppingItem(db, MONDAY, i.key, "missing");
    return hit;
  })!;

  it("« Change ces repas » : un geste, un autre plat partout, et ce qu'il faut acheter en plus", () => {
    toggleCart(db, MONDAY, main.key, now, "missing");
    const hit = affected();
    expect(hit.length).toBeGreaterThan(0);
    const { repairs, toBuy } = replaceLacking(db, MONDAY, now);
    expect(repairs.map((r) => `${r.date}#${r.slot}`)).toEqual(expect.arrayContaining(hit.map((m) => `${m.date}#${m.slot}`)));
    expect(affected()).toEqual([]);
    expect(items().map((i) => i.key)).toEqual(expect.arrayContaining(toBuy.map((i) => i.key)));
    for (const r of repairs) expect(menu()[r.date]![r.slot].recipeId).toBe(r.after);
    expect(replaceLacking(db, MONDAY, now)).toEqual({ repairs: [], toBuy: [], stuck: 0 });
    toggleCart(db, MONDAY, main.key, now, "missing");
  });
  it("oublié, courses finies : rien ne bouge avant la veille, puis le secours, et la raison est dite", () => {
    const other = items().filter((i) => !i.pantry).find((i) => {
      toggleShoppingItem(db, MONDAY, i.key, "missing");
      const hit = affected();
      const ok = hit.length === 1 && hit[0]!.slot === "diner" && hit[0]!.date > addDays(MONDAY, 1);
      if (!ok) toggleShoppingItem(db, MONDAY, i.key, "missing");
      return ok;
    })!;
    expect(other).toBeTruthy();
    const [meal] = affected();
    // En magasin, tant que les courses ne sont pas finies : rien ne change tout seul.
    expect(repairWeek(db, MONDAY, now)).toEqual([]);
    cartAll(db, MONDAY, at("2027-01-02", "11:30"), true);
    expect(pendingRepairs(db, MONDAY, at("2027-01-02", "11:31")).get(`${meal!.date}#diner`)).toBe("manque");
    expect(repairWeek(db, MONDAY, at("2027-01-02", "11:31"))).toEqual([]);
    const [done] = repairWeek(db, MONDAY, at(addDays(meal!.date, -1), "18:00"));
    expect(done).toMatchObject({ date: meal!.date, slot: "diner", before: meal!.recipeId, why: "manque" });
    expect(byId.get(done!.after) ?? done!.after).toBeTruthy();
  });
});
