import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { recipes } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { addChickenBase } from "../test-catalog.test-utils";
import { weekHeader } from "./batchMove";
import { doneInBatch, loadBatch, partNow, startBatch, undoInBatch } from "./batchRun";
import { cookedDays, cookedKey, type CookingPart } from "./cooked";
import { cartAll, finishBatch, toggleSkipped } from "./fridgeSync";
import { chooseMeal, generateWeek, getWeek, liveWeek, recipesForDate, starchSources } from "./menu";
import { listRecipes } from "./recipes";
import { closingText, loadSteps, markStep } from "./steps";
import { loadWeekTasks } from "./weekTasks";

const WEEK = "2027-01-04";
const SUNDAY: LocalNow = { date: "2027-01-03", time: "14:30" };
const WEDNESDAY: LocalNow = { date: "2027-01-06", time: "17:30" };
const T0 = Date.UTC(2027, 0, 3, 13, 30);
const [FILET, MUFFINS] = ["filet-mignon-basse-temp-moutarde", "muffins-sales-jambon-brocoli"] as const;

/** Un filet mignon et ses légumes, des muffins, des patates douces : 7 étapes. */
function sunday() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(h.db, WEEK, { date: "2027-01-01", time: "18:00" });
  const db = h.db;
  let [ms, now, part]: [number, LocalNow, CookingPart] = [T0, SUNDAY, "batch"];
  const live = () => loadBatch(db, WEEK, now, ms, part)!.live;
  return {
    db, live,
    /** Mercredi soir : la suite. */
    wednesday: () => void ([ms, now, part] = [Date.UTC(2027, 0, 6, 16, 30), WEDNESDAY, "midweek"]),
    wait: (min: number) => void (ms += min * 60_000),
    tap: (id: string) => doneInBatch(db, WEEK, id, now, ms),
    start: () => startBatch(db, WEEK, now, ms, part),
    undo: () => undoInBatch(db, WEEK, now, ms),
    idOf: (slug: string) => listRecipes(db).find((r) => r.slug === slug)!.id,
    timers: () => getSetting(db, "cook_timers").map((t) => [t.title, (t.endsAt - T0) / 60_000]),
    /** Suit l'écran jusqu'au bout, à l'heure dite. */
    follow(steps = 200) {
      for (let i = 0, l = live()!; i < steps && !l.finished; i++, l = live()!) {
        if (l.due[0]) this.tap(l.due[0].id);
        else if (l.waitUntil) ms = Math.min(l.waitUntil, l.coming[0]?.at ?? Infinity);
        else {
          this.wait(l.step!.activeMin);
          this.tap(l.step!.id);
        }
      }
    },
  };
}

describe("le batch en cours, gardé sur le serveur", () => {
  it("commencé une seule fois ; chaque étape se touche une seule fois, même sur deux téléphones", () => {
    const b = sunday();
    expect(b.live()).toBeNull();
    expect(b.tap("starch#patate_douce")).toBe(false);
    b.start();
    b.wait(5);
    b.start();
    expect(getSetting(b.db, "batch_run")!.startedAt).toBe(T0);
    expect(b.live()).toMatchObject({ n: 1, total: 7, step: { id: "starch#patate_douce" } });
    expect([b.tap("starch#patate_douce"), b.tap("starch#patate_douce"), b.tap("inconnu")]).toEqual([true, false, false]);
    expect(b.live()).toMatchObject({ n: 2 });
  });

  it("les rappels suivent les heures réelles, et se remplacent à chaque étape", () => {
    const b = sunday();
    b.start();
    b.wait(8);
    b.tap("starch#patate_douce");
    expect(b.timers()).toEqual([["C'est cuit : patate douce", 33]]);
    b.wait(15);
    b.tap(b.live()!.step!.id);
    expect(b.timers()).toHaveLength(2);
    b.undo();
    expect(b.timers()).toEqual([["C'est cuit : patate douce", 33]]);
    b.wait(12);
    expect(b.live()!.due.map((e) => e.id)).toEqual(["starch#patate_douce!fin"]);
    b.tap("starch#patate_douce!plus");
    expect(b.timers()).toEqual([["C'est cuit : patate douce", 40]]);
  });

  it("suivi jusqu'au bout : tout est cuisiné, la journée le sait ; « Revenir » rouvre la dernière étape", () => {
    const b = sunday();
    const step = () => { const day = loadSteps(b.db, SUNDAY.date, SUNDAY); const s = day.steps.find((x) => x.kind === "batch")!; return { label: s.link!.label, text: s.lines[0]!.text, done: day.done.has(s.id) }; };
    expect(step()).toMatchObject({ label: "Commencer, une étape à la fois", done: false });
    b.start();
    b.follow(2);
    expect(step()).toEqual({ label: "Reprendre le batch", text: `Tu en es à l'étape ${b.live()!.n} sur 7.`, done: false });
    b.follow();
    expect(b.live()).toMatchObject({ finished: true, step: null });
    const cooked = cookedDays(b.db, WEEK);
    expect([FILET, MUFFINS].map((s) => cooked.has(cookedKey(b.idOf(s), "batch")))).toEqual([true, true]);
    expect(getSetting(b.db, "batch_done_week")).toBe(WEEK);
    expect(step().done).toBe(true);
    b.undo();
    expect(b.live()).toMatchObject({ n: 7, finished: false });
  });

  it("le féculent cuit pour un repas reste le sien si le plat change : rien à recuire, rien à racheter", () => {
    const b = sunday();
    const starches = () => ({ lundi: recipesForDate(b.db, WEEK).diner!.lego.starch_options[0], batch: liveWeek(b.db, WEEK, SUNDAY)!.batch.starches!.map((s) => s.starch) });
    const change = (kind: "quinoa" | "semoule") => b.db.update(recipes).set({ lego: { starch_options: [kind], instructions: "" } }).where(eq(recipes.slug, FILET)).run();
    change("quinoa");
    expect(starches()).toEqual({ lundi: "quinoa", batch: ["quinoa"] });
    finishBatch(b.db, WEEK, SUNDAY);
    change("semoule");
    expect(starches()).toEqual({ lundi: "quinoa", batch: ["quinoa"] });
  });

  it("à partir du jeudi, les sachets sont au congélateur ; ceux d'une semaine finie sont oubliés au batch suivant", () => {
    const b = sunday();
    setSetting(b.db, "starch_bags", { "2027-01-02:diner": "semoule", "2027-01-03:diner": "semoule", "2027-01-06:diner": "quinoa", "2027-01-07:diner": "quinoa" });
    expect([...starchSources(b.db)]).toEqual([["2027-01-02:diner", "congelateur"], ["2027-01-03:diner", "congelateur"], ["2027-01-06:diner", "frigo"], ["2027-01-07:diner", "congelateur"]]);
    finishBatch(b.db, WEEK, SUNDAY);
    // Le dîner de ce soir garde le sien.
    expect(getSetting(b.db, "starch_bags")).toEqual({ "2027-01-03:diner": "semoule", "2027-01-04:diner": "patate_douce", "2027-01-05:dejeuner": "patate_douce" });
  });

  it("« Fais sans ce plat » : ses étapes disparaissent, le reste continue", () => {
    const b = sunday();
    b.start();
    b.follow(1);
    toggleSkipped(b.db, WEEK, b.idOf(MUFFINS), SUNDAY);
    expect(b.live()).toMatchObject({ n: 2, total: 5 });
    b.follow();
    expect(b.live()!.finished).toBe(true);
    expect(cookedDays(b.db, WEEK).has(cookedKey(b.idOf(MUFFINS), "batch"))).toBe(false);
  });

  it("« Tout est cuisiné » touché ailleurs referme le déroulé", () => {
    const b = sunday();
    b.start();
    b.follow(1);
    finishBatch(b.db, WEEK, SUNDAY);
    expect(b.live()).toBeNull();
  });
});

describe("la suite du mercredi", () => {
  const [BASE, FRIDAY] = ["base-poulet-roti-nature", "2027-01-08"];
  /** Un dîner de vendredi se finit avec du poulet déjà cuit : le dimanche dépasse l'objectif, il se cuit mercredi. */
  function week() {
    const b = sunday();
    setSetting(b.db, "batch_work_max_min", 45);
    addChickenBase(b.db);
    expect(chooseMeal(b.db, WEEK, FRIDAY, "diner", b.idOf("poulet-tomate-assemblage"), SUNDAY)).toMatchObject({ batch: { midweek: { items: [{ slug: BASE, dates: [FRIDAY] }] } } });
    return b;
  }
  const midweek = (b: ReturnType<typeof sunday>) => liveWeek(b.db, WEEK, WEDNESDAY)!.batch.midweek?.items.map((m) => m.slug) ?? [];
  const evening = (b: ReturnType<typeof sunday>) => { const day = loadSteps(b.db, WEDNESDAY.date, WEDNESDAY); const s = day.steps.find((x) => x.id === "batch:mercredi"); return s && { ...s, done: day.done.has(s.id) }; };

  it("une étape à la fois, comme le dimanche ; au bout, le poulet est cuisiné et la consigne du jour est faite", () => {
    const b = week();
    // Tant que le batch du dimanche n'est pas fait, la page le montre, lui.
    expect(partNow(b.db, WEEK, WEDNESDAY)).toBe("batch");
    b.start();
    b.follow();
    expect([partNow(b.db, WEEK, SUNDAY), partNow(b.db, WEEK, WEDNESDAY)]).toEqual(["batch", "midweek"]);
    expect(evening(b)).toMatchObject({ time: "17:30", title: "Cuis la suite de la semaine", lines: [{ text: "Poulet rôti nature, pour vendredi." }, {}], link: { href: `/batch?w=${WEEK}` }, done: false });
    b.wednesday();
    b.start();
    expect(b.live()).toMatchObject({ n: 1, total: 2, step: { id: `${BASE}#0` } });
    expect(evening(b)).toMatchObject({ link: { label: "Reprendre la suite de la semaine" }, lines: [{ text: "Tu en es à l'étape 1 sur 2." }] });
    b.follow();
    expect(b.live()).toMatchObject({ finished: true });
    expect(cookedDays(b.db, WEEK).has(cookedKey(b.idOf(BASE), "midweek"))).toBe(true);
    expect(evening(b)!.done).toBe(true);
    // « Revenir » rouvre la dernière étape, et le dimanche reste fini.
    b.undo();
    expect(b.live()).toMatchObject({ n: 2, finished: false });
    expect([evening(b)!.done, getSetting(b.db, "batch_done_week")]).toEqual([false, WEEK]);
  });

  it("« Tout est cuisiné » depuis la journée suffit ; jeudi, la page ne la propose plus", () => {
    const b = week();
    finishBatch(b.db, WEEK, SUNDAY);
    expect(closingText(b.db, loadSteps(b.db, WEDNESDAY.date, WEDNESDAY))).toMatch(/si tu as .*cuit la suite de la semaine\.$/);
    const hint = () => weekHeader(b.db, WEEK, getWeek(b.db, WEEK), WEDNESDAY).hint;
    expect(hint()).toBe("Reste la suite du batch, ce soir.");
    expect(markStep(b.db, WEDNESDAY.date, "batch:mercredi", WEDNESDAY)).toBe(true);
    expect(evening(b)!.done).toBe(true);
    expect(hint()).toMatch(/^Tout est prêt/);
    expect(partNow(b.db, WEEK, { date: "2027-01-07", time: "18:00" })).toBe("batch");
    // Pas faite : elle attend jusqu'au dimanche.
    const late = week();
    finishBatch(late.db, WEEK, SUNDAY);
    expect([partNow(late.db, WEEK, { date: "2027-01-10", time: "10:00" }), partNow(late.db, WEEK, { date: "2027-01-11", time: "10:00" })]).toEqual(["midweek", "batch"]);
  });

  it("les courses faites, c'est décidé : sa viande va au congélateur et le partage ne bouge plus ; rouvertes, plus rien ne l'est", () => {
    const b = week();
    const saturday = { date: "2027-01-02", time: "11:30" };
    cartAll(b.db, WEEK, saturday, true);
    setSetting(b.db, "batch_work_max_min", 300);
    expect([midweek(b), getWeek(b.db, WEEK)!.batch.midweek?.items.map((m) => m.slug)]).toEqual([[BASE], [BASE]]);
    expect(loadWeekTasks(b.db, saturday.date, saturday)!.trip!.freeze).toContainEqual(expect.stringMatching(/^[\d,]+ k?g de filets de poulet fermier \(mercredi\)$/));
    // Le batch commencé par erreur n'y change rien.
    b.start();
    b.undo();
    expect(midweek(b)).toEqual([BASE]);
    cartAll(b.db, WEEK, saturday, false);
    expect(midweek(b)).toEqual([]);
  });

  it("réglage désactivé, ou dimanche dans l'objectif : tout se cuit le dimanche", () => {
    const b = week();
    setSetting(b.db, "midweek_batch", false);
    expect(midweek(b)).toEqual([]);
    setSetting(b.db, "midweek_batch", true);
    expect(midweek(b)).toEqual([BASE]);
    setSetting(b.db, "batch_work_max_min", 300);
    expect(midweek(b)).toEqual([]);
    expect(evening(b)).toBeUndefined();
  });

  it("courses pas notées : décidé en commençant le batch, oublié s'il est commencé par erreur", () => {
    const b = week();
    b.start();
    setSetting(b.db, "batch_work_max_min", 300);
    expect(midweek(b)).toEqual([BASE]);
    b.undo();
    expect(midweek(b)).toEqual([]);
  });
});
