import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { intakeLogKeys } from "@/domain/dayPlan";
import { meatCutsOf } from "@/domain/fridge";
import { packSize } from "@/domain/leftovers";
import { shoppingKey } from "@/domain/shopping";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { openDb, runMigrations, type Db } from "../db/client";
import * as schema from "../db/schema";
import { loadSeedIfEmpty } from "../db/seed";
import { getSetting } from "../db/settings";
import { shoppingClosed } from "./batchState";
import { rawInFridge, readyFoods } from "./cooked";
import { clearMealLog, logMeal, setDinnerOut, setWorkMode } from "./day";
import { addFoods, clearFridge, listFridge, setCartFood, setMealUses, shownFridge } from "./fridge";
import { cartAll, finishBatch, loseDish, settleFridge, toggleCart } from "./fridgeSync";
import { generateWeek, getWeek, liveWeek, loadMealPlan, passedUses, plannedUses, unnoted } from "./menu";
import { listRecipes } from "./recipes";

const WEEK = "2027-01-11";
const NEXT = "2027-01-18";
const day = (i: number) => addDays(WEEK, i);
const at = (date: IsoDate, time: string): LocalNow => ({ date, time });
const SATURDAY = at(day(5), "10:00");

/** Une semaine achetée et cuisinée, le menu de la suivante fait le vendredi : la situation de chaque samedi matin. */
let image: Buffer;
beforeAll(() => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  generateWeek(h.db, WEEK, at(day(-3), "18:05"));
  cartAll(h.db, WEEK, at(day(-2), "10:00"), true);
  finishBatch(h.db, WEEK, at(day(-1), "17:00"));
  generateWeek(h.db, NEXT, at(day(4), "18:05"));
  image = h.sqlite.serialize();
}, 30_000);
const copy = (): Db => drizzle(new Database(image), { schema });

const list = (db: Db, now: LocalNow) => new Map(liveWeek(db, NEXT, now)!.shopping.groups.flatMap((g) => g.items).map((i) => [i.name, { quantity: i.quantity, unit: i.unit }]));
/** Articles que `a` n'a pas en quantité suffisante pour couvrir `b`, à un arrondi près. */
const short = (a: ReturnType<typeof list>, b: ReturnType<typeof list>) =>
  [...b].filter(([name, { quantity, unit }]) => (a.get(name)?.quantity ?? 0) < quantity - (unit === "piece" ? 1 : quantity * 0.1)).map(([name]) => name);
const fridge = (db: Db) => new Map(listFridge(db).map((f) => [f.id, Math.round(f.quantity ?? 0)]));
/** « Fait » sur chaque prise du jour. */
const eat = (db: Db, date: IsoDate) => { for (const key of intakeLogKeys(loadMealPlan(db, date, at(date, "21:30")).intakes)) logMeal(db, date, key, "valide", at(date, "21:30")); };
/** Ce qui reste au frigo une fois ce jour-là noté, sur une copie. */
const after = (date: IsoDate) => { const db = copy(); eat(db, date); return fridge(db); };

/** Un dîner cuit le soir même, avec un aliment cru de ce genre. */
function dinner(db: Db, uses: (name: string) => boolean = () => true) {
  const { menu } = getWeek(db, WEEK)!;
  for (let i = 0; i < 7; i++) {
    const taken = plannedUses(db, day(i), at(day(i), "12:00"), (x) => x.date === day(i) && x.key === "diner").map((u) => u.itemId);
    const raw = listFridge(db).filter((f) => taken.includes(f.id) && !f.cooked);
    if (raw.length > 2 && raw.some((f) => uses(f.name))) return { date: day(i), recipeId: menu[day(i)]!.diner.recipeId! };
  }
  throw new Error("aucun dîner cuit le soir");
}

describe("un repas prévu est un repas mangé : le frigo et la liste de courses n'attendent pas « Fait »", () => {
  it("la liste du samedi ne compte pas sur les repas d'ici dimanche soir, que les journées soient notées ou oubliées", () => {
    const db = copy();
    const forgotten = list(db, SATURDAY);
    for (let i = 0; i < 5; i++) eat(db, day(i));
    const noted = list(db, SATURDAY);
    for (let i = 5; i < 7; i++) eat(db, day(i));
    const eaten = list(db, at(day(6), "22:00"));
    expect(eaten.size).toBeGreaterThan(50);
    for (const l of [forgotten, noted]) {
      expect(short(l, eaten)).toEqual([]);
      expect(short(eaten, l)).toEqual([]);
    }
  }, 30_000);

  it("ce qui restera vraiment est retiré de la liste", () => {
    const db = copy();
    const [name, item] = [...list(db, SATURDAY)].find(([n]) => /^skyr/.test(n))!;
    addFoods(db, "9000 g de skyr", { weekStart: NEXT, today: SATURDAY.date, addedBy: "athlete" });
    expect(item.quantity).toBeGreaterThan(0);
    expect(list(db, SATURDAY).has(name)).toBe(false);
  }, 30_000);

  it("une journée jamais notée sort du frigo le lendemain à midi, comme si elle l'avait été ; une seule fois", () => {
    const db = copy();
    const before = fridge(db);
    settleFridge(db, at(day(1), "11:59"));
    expect(getSetting(db, "fridge_settled")).toBe(day(-1));
    expect(fridge(db)).toEqual(before);
    settleFridge(db, at(day(1), "12:00"));
    expect(getSetting(db, "fridge_settled")).toBe(day(0));
    expect(fridge(db)).toEqual(after(day(0)));
    settleFridge(db, at(day(1), "12:05"));
    expect(fridge(db)).toEqual(after(day(0)));
  }, 30_000);

  it.each(["oubliées", "notées", "d'avant la mise à jour"])("« Tout est acheté » coché le mercredi soir, journées %s : le batch et le début de semaine ont déjà pris leur part", (days) => {
    const thursday = (late: boolean) => {
      const db = copy();
      if (late) cartAll(db, WEEK, at(day(-1), "18:00"), false);
      for (let i = 0; i < 3; i++) {
        if (days === "notées") eat(db, day(i));
        if (days === "oubliées") settleFridge(db, at(day(i), "19:00"));
      }
      if (late) cartAll(db, WEEK, at(day(2), "22:00"), true);
      settleFridge(db, at(day(3), "12:00"));
      return listFridge(db).map((f) => `${f.name} ${Math.round(f.quantity!)}`).sort();
    };
    expect(thursday(true)).toEqual(thursday(false));
  }, 30_000);

  it("« Tout est cuisiné » sans avoir coché les courses : elles le sont ; une liste entamée garde ce qui n'a pas été acheté", () => {
    const [forgotten, started] = [copy(), copy()];
    toggleCart(started, NEXT, getWeek(started, NEXT)!.shopping.groups[0]!.items.find((i) => !i.pantry)!.key, SATURDAY);
    for (const db of [forgotten, started]) finishBatch(db, NEXT, at(day(6), "17:00"));
    expect([forgotten, started].map((db) => shoppingClosed(db, NEXT))).toEqual([true, false]);
    expect(getWeek(started, NEXT)!.shopping.checked).toHaveLength(1);
  }, 30_000);

  it("corrigée ensuite : « autre chose » rend la boîte du midi, l'annuler la reprend", () => {
    const db = copy();
    settleFridge(db, at(day(1), "12:00"));
    logMeal(db, day(0), "dejeuner", "hors_plan", at(day(1), "13:00"));
    expect(fridge(db)).not.toEqual(after(day(0)));
    expect(plannedUses(db, day(0), at(day(1), "13:00"))).toEqual([]);
    clearMealLog(db, day(0), "dejeuner");
    settleFridge(db, at(day(1), "13:05"));
    expect(getSetting(db, "fridge_settled")).toBe(day(0));
    expect(fridge(db)).toEqual(after(day(0)));
  }, 30_000);

  it("une boîte jamais notée n'est plus proposée le lendemain", () => {
    const db = copy();
    const box = readyFoods(db, at(day(0), "07:00")).find((f) => f.recipe.kind !== "base" && f.planned.some((m) => m.date === day(0)))!;
    const left = (now: LocalNow) => readyFoods(db, now).find((f) => f.id === box.id)?.left ?? 0;
    const eaten = box.planned.filter((m) => m.date === day(0)).length;
    expect(left(at(day(1), "07:00"))).toBe(box.left - eaten);
  }, 30_000);

  it("la viande d'un dîner passé n'est plus « à cuisiner » ; un aliment noté depuis n'est pas pris pour ce dîner", () => {
    const db = copy();
    const { date } = dinner(db, (name) => meatCutsOf(name).length > 0);
    const meat = (now: LocalNow) => rawInFridge(db, now).flatMap((f) => f.sources).reduce((n, s) => n + (s.unit === "g" ? s.quantity! : 0), 0);
    expect(meat(at(date, "22:30"))).toBeLessThan(meat(at(date, "18:00")));
    const morning = at(addDays(date, 1), "08:00");
    clearFridge(db);
    addFoods(db, "900 g de courgettes, 900 g de carottes, 900 g de crevettes, 900 g de skyr", { weekStart: WEEK, today: morning.date, addedBy: "athlete" });
    expect(passedUses(db, morning)).toEqual([]);
  }, 30_000);
});

describe("ce qui n'a pas été mangé comme prévu", () => {
  it("« autre chose » au dîner : la famille a mangé le plat, il n'en reste rien ; resto en famille : tout reste", () => {
    const db = copy();
    const { date } = dinner(db);
    const [before, evening] = [fridge(db), at(date, "20:00")];
    logMeal(db, date, "diner", "valide", evening);
    const eaten = fridge(db);
    logMeal(db, date, "diner", "hors_plan", evening);
    const family = fridge(db);
    expect(family).not.toEqual(before);
    // Au plus, son entrée ou ses noix sont restées.
    expect([...family].filter(([id, q]) => q !== (eaten.get(id) ?? 0)).length).toBeLessThanOrEqual(2);
    setDinnerOut(db, date, { who: "famille", dish: null, movedTo: null, replaced: null });
    logMeal(db, date, "diner", "hors_plan", evening);
    expect(fridge(db)).toEqual(before);
  }, 30_000);

  it("plat raté : ses ingrédients ne comptent plus, la liste suivante les rachète au besoin", () => {
    const db = copy();
    const { date, recipeId } = dinner(db);
    const before = fridge(db);
    const lost = () => [...before].filter(([id, q]) => (fridge(db).get(id) ?? 0) < q).map(([id]) => id);
    loseDish(db, date, "diner", recipeId, at(date, "19:00"));
    const first = lost();
    expect(first.length).toBeGreaterThan(0);
    // Le plat de secours rate aussi : ce que le premier a pris reste perdu.
    loseDish(db, date, "diner", listRecipes(db).find((r) => r.slug === "plaque-poulet-legumes-rotis")!.id, at(date, "19:30"));
    expect(lost()).toEqual(expect.arrayContaining(first));
    // Une boîte déjà cuisinée n'est pas perdue pour autant.
    const box = readyFoods(db, at(day(0), "07:00")).find((f) => f.recipe.kind !== "base" && f.planned.length > 0)!;
    const now = fridge(db);
    loseDish(db, box.planned[0]!.date, box.planned[0]!.slot, box.recipe.id, at(day(0), "19:00"));
    expect(fridge(db)).toEqual(now);
  }, 30_000);

  it("en déplacement : le dîner de la famille compte, pas ses repas à elle", () => {
    const db = copy();
    setWorkMode(db, day(3), "travel");
    const now = at(day(3), "09:00");
    const intakes = unnoted(db, day(3), day(3), now);
    expect(intakes.find((i) => i.key === "diner")!.recipeId).toBe(getWeek(db, WEEK)!.menu[day(3)]!.diner.recipeId);
    expect(intakes.filter((i) => i.key !== "diner").every((i) => i.recipeId === null)).toBe(true);
    const uses = (dinner: boolean) => plannedUses(db, day(3), now, (i) => i.date === day(3) && (i.key === "diner") === dinner);
    expect(uses(false)).toEqual([]);
    expect(uses(true).length).toBeGreaterThan(0);
  }, 30_000);
});

describe("les bons aliments pour le bon repas", () => {
  it("les noix que le plan ajoute sortent aussi du frigo", () => {
    const db = copy();
    setCartFood(db, WEEK, "essai", { name: "cerneaux de noix", quantity: 1000, unit: "g" }, { today: day(-2), addedBy: "athlete" });
    const planned = loadMealPlan(db, day(0), at(day(0), "21:00")).intakes.reduce((n, i) => n + (i.fat?.nutsG ?? 0), 0);
    expect(planned).toBeGreaterThan(0);
    eat(db, day(0));
    expect(listFridge(db).find((f) => f.cart?.key === "essai")!.quantity).toBe(1000 - planned);
  }, 30_000);

  it("chaque semaine mange d'abord ce qu'elle a acheté, jamais ce qui l'est pour la suivante", () => {
    const db = copy();
    const name = "flocons d'avoine";
    setCartFood(db, WEEK, "essai", { name, quantity: 5000, unit: "g" }, { today: day(-2), addedBy: "athlete" });
    setCartFood(db, NEXT, "essai", { name, quantity: 5000, unit: "g" }, { today: day(5), addedBy: "athlete" });
    const left = (week: IsoDate) => listFridge(db).find((f) => f.cart?.week === week && f.cart.key === "essai")!.quantity;
    for (let i = 0; i < 7; i++) eat(db, day(i));
    expect(left(NEXT)).toBe(5000);
    const kept = left(WEEK);
    for (let i = 7; i < 14; i++) eat(db, day(i));
    expect(left(NEXT)).toBeLessThan(5000);
    expect(left(WEEK)).toBe(kept);
  }, 30_000);
});

describe("personne ne fait l'inventaire du frigo", () => {
  const bought = { today: day(-2), addedBy: "athlete" } as const;
  /** Un article de la liste suivante, avec la quantité que le frigo ne couvre pas. */
  const wanted = (ok: (name: string, i: { quantity: number; unit: "g" | "ml" | "piece" }) => boolean) => [...list(copy(), SATURDAY)].find(([name, i]) => ok(name, i))!;

  it("un petit paquet acheté pour 10 g n'est pas redemandé la semaine suivante ; « j'en ai déjà » compte le paquet aussi", () => {
    const [name, { unit }] = wanted((n, i) => i.quantity <= (packSize(n, i.unit) ?? 0) / 2);
    const db = copy();
    setCartFood(db, WEEK, "essai", { name, quantity: 10, unit }, bought);
    expect(list(db, SATURDAY).has(name)).toBe(false);

    const home = copy();
    const row = () => listFridge(home).find((f) => f.cart?.week === NEXT);
    toggleCart(home, NEXT, shoppingKey(name, unit), SATURDAY, "home");
    expect(row()?.quantity).toBe(packSize(name, unit));
    // Toujours sur la liste, rangé « à la maison ».
    expect(list(home, SATURDAY).has(name)).toBe(true);
    toggleCart(home, NEXT, shoppingKey(name, unit), SATURDAY, "home");
    expect(row()).toBeUndefined();
    // Un produit frais à la maison : on ne sait pas combien, la liste suivante le redemandera.
    const [fresh, item] = wanted((n) => /^skyr/.test(n));
    toggleCart(home, NEXT, shoppingKey(fresh, item.unit), SATURDAY, "home");
    expect(row()).toBeUndefined();
  }, 30_000);

  it("une miette n'est ni montrée ni retirée de la liste ; ce qui fait un repas, si", () => {
    const [name, item] = wanted((n) => /^skyr/.test(n));
    const left = (grams: number) => {
      const db = copy();
      setCartFood(db, WEEK, "essai", { name: "skyr 0 %", quantity: 500, unit: "g" }, bought);
      const { id } = listFridge(db).find((f) => f.cart?.key === "essai")!;
      setMealUses(db, day(-1), "essai", [{ itemId: id, quantity: 500 - grams }]);
      return { shown: shownFridge(db, SATURDAY).some((f) => f.id === id), saved: item.quantity - (list(db, SATURDAY).get(name)?.quantity ?? 0) };
    };
    expect(left(40)).toEqual({ shown: false, saved: 0 });
    expect(left(200)).toEqual({ shown: true, saved: 200 });
  }, 30_000);

  it("un reste frais ne compte que jusqu'à la semaine qui suit la sienne ; un surgelé, tant qu'il en reste", () => {
    const [name, item] = wanted((n) => /^skyr/.test(n));
    const saved = (week: IsoDate) => {
      const db = copy();
      setCartFood(db, week, "essai", { name: "skyr 0 %", quantity: 300, unit: "g" }, { ...bought, today: addDays(week, -2) });
      return item.quantity - (list(db, SATURDAY).get(name)?.quantity ?? 0);
    };
    expect([saved(WEEK), saved(day(-7))]).toEqual([300, 0]);
    const db = copy();
    for (const [key, food] of [["frais", "skyr 0 %"], ["surgele", "framboises surgelées"]] as const) setCartFood(db, day(-14), key, { name: food, quantity: 300, unit: "g" }, { ...bought, today: day(-16) });
    const shown = shownFridge(db, SATURDAY).flatMap((f) => (f.cart?.week === day(-14) ? [f.cart.key] : []));
    expect(shown).toEqual(["surgele"]);
    // Noté à la main : il reste jusqu'à ce qu'on le retire.
    addFoods(db, "framboises", { weekStart: day(-14), today: day(-16), addedBy: "athlete" });
    expect(shownFridge(db, SATURDAY).some((f) => f.name === "framboises")).toBe(true);
  }, 30_000);
});
