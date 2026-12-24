import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { recipes } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { doneInBatch, loadBatch, startBatch, undoInBatch } from "./batchRun";
import { cookedDays, cookedKey } from "./cooked";
import { finishBatch, toggleSkipped } from "./fridgeSync";
import { generateWeek, liveWeek, recipesForDate, starchSources } from "./menu";
import { listRecipes } from "./recipes";
import { loadSteps } from "./steps";

const WEEK = "2027-01-04";
const SUNDAY: LocalNow = { date: "2027-01-03", time: "14:30" };
const T0 = Date.UTC(2027, 0, 3, 13, 30);
const [FILET, MUFFINS] = ["filet-mignon-basse-temp-moutarde", "muffins-sales-jambon-brocoli"] as const;

/** Un filet mignon et ses légumes, des muffins, des patates douces : 7 étapes. */
function sunday() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(h.db, WEEK, { date: "2027-01-01", time: "18:00" });
  const db = h.db;
  let ms = T0;
  const live = () => loadBatch(db, WEEK, SUNDAY, ms)!.live;
  return {
    db, live,
    wait: (min: number) => void (ms += min * 60_000),
    tap: (id: string) => doneInBatch(db, WEEK, id, SUNDAY, ms),
    start: () => startBatch(db, WEEK, SUNDAY, ms),
    undo: () => undoInBatch(db, WEEK, SUNDAY, ms),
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
    expect([...starchSources(b.db)]).toEqual([["2027-01-02:diner", "congelateur"], ["2027-01-03:diner", "congelateur"], ["2027-01-07:diner", "congelateur"]]);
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
