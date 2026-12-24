import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needsBatch } from "@/domain/batchMove";
import { EVENING_RULES } from "@/domain/evening";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { getSetting, setSetting } from "../db/settings";
import { setWorkMode } from "./day";
import { batchStartsToday, batchUnsure, moveBatch, pendingBatch, weekHeader } from "./batchMove";
import { loadBatch } from "./batchRun";
import { batchDay } from "./batchState";
import { cartAll, finishBatch } from "./fridgeSync";
import { generateWeek, getWeek, liveWeek, menuDays, recipesForDate, refreshWeek, starchSources } from "./menu";
import { listRecipes } from "./recipes";
import { loadSteps } from "./steps";
import { answerSurprise } from "../surprise";

const WEEK = "2027-01-04";
const SATURDAY = "2027-01-02";
const SUNDAY = "2027-01-03";
const at = (date: IsoDate, time: string): LocalNow => ({ date, time });

// Vrai catalogue, semaine type (bureau lundi, mardi et jeudi) : un seul calcul de menu, chaque essai repart de là.
const h = openDb(":memory:");
runMigrations(h, "./drizzle");
loadSeedIfEmpty(h.db, "seed_recipes.json");
const { db } = h;
for (const k of [0, 1, 3]) setWorkMode(db, addDays(WEEK, k), "office");
generateWeek(db, WEEK, at("2027-01-01", "18:00"));
cartAll(db, WEEK, at(SATURDAY, "12:00"), true);
beforeEach(() => void h.sqlite.exec("BEGIN"));
afterEach(() => void h.sqlite.exec("ROLLBACK"));

const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
const mains = () => Object.entries(getWeek(db, WEEK)!.menu).sort().flatMap(([date, d]) => (["dejeuner", "diner"] as const).map((slot) => ({ date, slot, r: byId.get(d[slot].recipeId!)! })));
const slotIds = (now: LocalNow) => pendingBatch(db, now)?.slots.map((s) => `${s.date.slice(8)} ${s.time}`) ?? null;
const move = (now: LocalNow, date: IsoDate) => { const p = pendingBatch(db, now)!; return moveBatch(db, now, p, p.slots.find((s) => s.date === date)!); };
const cookedNames = () => loadBatch(db, WEEK, at(WEEK, "12:00"), 0)!.stored.batch.dishes!.filter((d) => d.batch !== false).flatMap((d) => d.ingredients.map((i) => i.name));

describe("batch pas fait", () => {
  it("ses autres moments, jusqu'à ce que la viande ne tienne plus ; fait, il ne se déplace plus", () => {
    expect(slotIds(at(SUNDAY, "15:00"))).toEqual(["03 17:00", "04 19:10", "05 19:10"]);
    expect(pendingBatch(db, at(SUNDAY, "09:00"))!.late).toBe(false);
    expect(pendingBatch(db, at(SUNDAY, "15:00"))!.late).toBe(true);
    expect(slotIds(at("2027-01-06", "08:00"))).toEqual([]);
    expect(slotIds(at("2027-01-08", "08:00"))).toBeNull();
    finishBatch(db, WEEK, at(SUNDAY, "17:00"));
    expect(slotIds(at(SUNDAY, "17:05"))).toBeNull();
  });

  it("trop long pour un soir de bureau : tout à l'heure, ou le premier soir à la maison", () => {
    setSetting(db, "evening_kitchen", { ...EVENING_RULES, noCookWeekdays: [], officeHomeAt: "21:00" });
    setWorkMode(db, "2027-01-06", "remote");
    expect(slotIds(at(SUNDAY, "15:00"))).toEqual(["03 17:00", "06 17:30"]);
    expect(slotIds(at(WEEK, "08:00"))).toEqual(["06 17:30"]);
  });

  it("d'ici là, plus un seul repas ne compte sur lui ; ensuite, rien ne bouge", () => {
    const before = mains();
    const { repairs } = move(at(SUNDAY, "20:30"), "2027-01-05");
    const after = mains();
    expect(batchDay(db, WEEK)).toBe("2027-01-05");
    expect(after.filter((m) => m.date <= "2027-01-05" && needsBatch(m.r))).toEqual([]);
    expect(repairs.length).toBeGreaterThan(0);
    expect(repairs.every((r) => r.why === "batch" || r.why === "menu")).toBe(true);
    // Le soir du batch, un dîner de cinq minutes ; les courses sont faites : on échange, ou le secours, sans rien racheter.
    if (before.some((m) => m.date === "2027-01-05" && m.slot === "diner" && needsBatch(m.r))) expect(after.find((m) => m.date === "2027-01-05" && m.slot === "diner")!.r.sos_kind).toBe("placard_5min");
    const known = new Set(before.map((m) => m.r.id));
    expect(after.every((m) => known.has(m.r.id) || m.r.sos_kind)).toBe(true);
    // Ce qui est acheté pour une personne n'en nourrit pas quatre : l'échange se fait entre repas du même nombre de convives.
    const plates = new Map(menuDays(db, WEEK, at(SUNDAY, "20:30")).map((d) => [d.date, d.meatPlates!]));
    const swapped = repairs.filter((r) => !byId.get(r.after)!.sos_kind);
    expect(swapped.length).toBeGreaterThan(0);
    for (const r of swapped)
      expect(before.some((m) => m.r.id === r.after && Math.abs(plates.get(m.date)![m.slot]! - plates.get(r.date)![r.slot]!) <= 0.5), JSON.stringify(r)).toBe(true);
  });

  it("il ne cuisine que la suite : les plats, les boîtes et les féculents d'avant ce soir-là n'y sont plus", () => {
    move(at(SUNDAY, "20:30"), "2027-01-05");
    const { batch } = liveWeek(db, WEEK, at(WEEK, "12:00"))!;
    const left = new Set(mains().filter((m) => m.date > "2027-01-05").map((m) => m.r.slug));
    const cooked = batch.dishes!.filter((d) => d.batch !== false && !d.base).map((d) => d.slug);
    expect(cooked.length).toBeGreaterThan(0);
    expect(cooked.filter((s) => byId.get(listRecipes(db).find((r) => r.slug === s)!.id)!.slots.some((x) => x === "dejeuner" || x === "diner") && !left.has(s))).toEqual([]);
    // Jusque-là, le féculent d'une cuisson du jour cuit avec elle.
    expect([...starchSources(db)].filter(([, from]) => from === "a_cuire").every(([key]) => key.slice(0, 10) <= "2027-01-05")).toBe(true);
    // Le frigo se compte depuis mardi : mercredi et jeudi, rien à sortir la veille.
    for (const date of ["2027-01-06", "2027-01-07"]) for (const r of Object.values(recipesForDate(db, date))) if (r && r.batch_cooking !== false) expect(r.storage?.thaw_lead_h ?? 0, `${date} ${r.slug}`).toBe(0);
  });

  it("la viande hachée se congèle dès dimanche ; celle que ce batch ne cuisine plus n'est pas décongelée pour lui", () => {
    const names = [...new Set(cookedNames())].filter((n) => /hach/.test(n));
    const { freeze, leftover } = move(at(SUNDAY, "20:30"), "2027-01-05");
    const used = new Set(cookedNames());
    for (const n of names) expect(used.has(n) ? freeze : leftover.join(" ")).toContain(n);
    const { frozen } = getSetting(db, "batch_moved")!;
    expect(frozen.every((f) => used.has(f.name) && f.on === SUNDAY)).toBe(true);
    const eve = loadSteps(db, WEEK, at(WEEK, "20:00")).steps.at(-1)!.lines.map((l) => l.text);
    expect(eve.some((l) => l.startsWith("Sors du congélateur et mets au frigo, pour le batch"))).toBe(frozen.length > 0);
    expect(eve.at(-1)).toMatch(/^Demain à 19 h 10 : le batch, /);
  });

  it("à partir du mercredi, il fait aussi ce qui attendait ce soir-là", () => {
    // Aux courses, le poulet du jeudi a été laissé au mercredi.
    setSetting(db, "midweek_decided", { [WEEK]: ["base-poulet-roti-nature"] });
    refreshWeek(db, WEEK, at(WEEK, "06:00"));
    const batch = () => liveWeek(db, WEEK, at(WEEK, "06:00"))!.batch;
    const wednesday = () => loadSteps(db, "2027-01-06", at("2027-01-06", "08:00")).steps.map((s) => s.id);
    expect(batch().midweek!.items.map((i) => i.slug)).toEqual(["base-poulet-roti-nature"]);
    expect(wednesday()).toContain("batch:mercredi");
    move(at(WEEK, "07:00"), "2027-01-06");
    expect(batch().midweek).toBeUndefined();
    expect(batch().dishes!.map((d) => d.slug)).toContain("base-poulet-roti-nature");
    expect(getSetting(db, "batch_moved")!.frozen.map((f) => f.name)).toContain("filets de poulet");
    expect(wednesday()).not.toContain("batch:mercredi");
  });

  it("la réponse dit jusqu'à quand, ce qu'on mange d'ici là, un repas par ligne, et ce qui se congèle", async () => {
    const res = await answerSurprise(db, null, at(SUNDAY, "20:30"), "batch:2027-01-05:1910");
    expect(res).toMatchObject({ ok: true, title: "Batch mardi à 19 h 10" });
    if (!res.ok) return;
    expect(res.lines[0]).toMatch(/^Tu cuisines jusqu'à \d+ h( \d+)?(, puis .*)?\.$/);
    expect(res.lines.slice(1).every((l) => /^(Demain|Mardi) (midi|soir) : « .* » à la place de « .* »\.$/.test(l) || /^Sors du congélateur|^Mets au congélateur maintenant, pour (le batch|une autre semaine) : /.test(l))).toBe(true);
    expect(await answerSurprise(db, null, at(SUNDAY, "20:31"), "batch:2027-01-05:1910")).toMatchObject({ ok: false });
  });

  it("le lendemain sans rien de noté : la page demande ; « Je commence » ce jour-là compte comme un batch de ce jour-là", () => {
    const monday = at(WEEK, "20:05");
    expect(batchUnsure(db, WEEK, at(SUNDAY, "21:00"))).toBe(false);
    expect(batchUnsure(db, WEEK, monday)).toBe(true);
    expect(weekHeader(db, WEEK, getWeek(db, WEEK), monday).hint).toBe("Reste à noter : le batch de dimanche.");
    batchStartsToday(db, WEEK, monday);
    expect(batchDay(db, WEEK)).toBe(WEEK);
    expect(weekHeader(db, WEEK, getWeek(db, WEEK), monday).hint).toBe("Courses faites. Aujourd'hui à 20 h 05 : le batch.");
    finishBatch(db, WEEK, at(WEEK, "22:30"));
    expect(batchUnsure(db, WEEK, at("2027-01-05", "08:00"))).toBe(false);
    // Le dimanche, « Je commence » ne déplace rien.
    setSetting(db, "batch_moved", null);
    batchStartsToday(db, WEEK, at(SUNDAY, "14:30"));
    expect(getSetting(db, "batch_moved")).toBeNull();
  });
});
