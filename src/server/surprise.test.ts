import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { surpriseChoices } from "@/domain/surprise";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { wellness, workouts } from "./db/schema";
import { setSetting } from "./db/settings";
import { dishName } from "@/domain/plate";
import { mealLogsFor, setWorkMode } from "./services/day";
import { loadEaTrend } from "./services/ea";
import { generateWeek, getWeek, recipesForDate } from "./services/menu";
import { putRescue } from "./services/repair";
import { loadMotivation } from "./services/motivation";
import { listRecipes } from "./services/recipes";
import { closeDay, loadSteps } from "./services/steps";
import { answerSurprise, easeIfTired, velocityFallback } from "./surprise";
import { loadSurpriseNote, saveSurpriseNote } from "./surpriseNote";
import { loadContext } from "./telegram/context";
import { conjointMessage } from "./telegram/messages";
import type { Notifier } from "./telegram/notifier";
import { addDays } from "@/domain/time";

const D = "2026-12-08"; // mardi, Bureau
const at = (time: string) => ({ date: D, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  const { db } = h;
  loadSeedIfEmpty(db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(db, "2026-12-07", { date: "2026-12-01", time: "10:00" });
  const id = db.insert(workouts).values({ eventId: "m", date: D, startTime: "12:30", title: "Muscu", discipline: "strength", durationMin: 40 }).returning().get().id;
  const ids = (time: string) => {
    const c = loadContext(db, D, at(time));
    return surpriseChoices(c.plan, c.tomorrowPlan, at(time)).map((x) => x.id);
  };
  return { db, id, ids, answer: (choice: string, time = "11:00") => answerSurprise(db, null, at(time), choice) };
}

const line = (rest: string) => `[velocity] type=dure ${rest}`;
/** Séance de 12 h 30, nuit dans le rouge (sauf `bad: false`), et le réglage « Qui allège mes séances ? ». */
function coached(by: "velocity" | "fuelme", description: string | null = line(""), bad = true) {
  const s = setup();
  const describe = (d: string | null, patch: Partial<typeof workouts.$inferInsert> = {}) => void s.db.update(workouts).set({ description: d, ...patch }).where(eq(workouts.id, s.id)).run();
  describe(description);
  setSetting(s.db, "session_easing", by);
  const rows = Array.from({ length: 7 }, (_, k) => ({ date: addDays(D, k - 7), hrv: 60, restingHr: 50, sleepSecs: 7.5 * 3600 }));
  s.db.insert(wellness).values([...rows, bad ? { date: D, hrv: 35, restingHr: 51, sleepSecs: 4.5 * 3600 } : { date: D, hrv: 60, restingHr: 50, sleepSecs: 7.5 * 3600 }]).run();
  const plan = (time = "07:00") => loadContext(s.db, D, at(time)).plan;
  return { ...s, describe, plan, session: () => plan().sessions.find((e) => e.workout.id === String(s.id))!.workout };
}

/** Au dîner de ce soir : un plat du batch, ou un autre. */
function dinnerTonight(db: ReturnType<typeof setup>["db"], slug = "filet-mignon-basse-temp-moutarde") {
  putRescue(db, D, "diner", listRecipes(db).find((r) => r.slug === slug)!.id, at("08:00"));
  return recipesForDate(db, D).diner!;
}

describe("un imprévu ?", () => {
  it("séance annulée puis rétablie : la réponse dit ce qui change, sans balise", async () => {
    const { db, id, ids, answer } = setup();
    expect(ids("11:00")).toContain(`zap:${id}`);
    const res = await answer(`zap:${id}`);
    expect(res).toMatchObject({ ok: true });
    expect(JSON.stringify(res)).toContain("« Muscu »");
    expect(JSON.stringify(res)).not.toMatch(/<|&lt;/);
    expect(loadContext(db, D, at("11:01")).plan.sessions.find((e) => e.workout.id === String(id))!.workout.status).toBe("skipped");
    expect(ids("11:01")).toContain(`unzap:${id}`);
    expect(await answer(`zap:${id}`)).toMatchObject({ ok: false });
    expect(await answer(`unzap:${id}`)).toMatchObject({ ok: true });
    expect(ids("11:02")).toContain(`zap:${id}`);
  });
  it("autre chose que prévu : le repas est noté, et la suite est écrite", async () => {
    const { db, answer } = setup();
    const res = await answer("off:copieux:dejeuner", "13:00");
    expect(res).toMatchObject({ ok: true, title: "Déjeuner : copieux, c'est noté" });
    expect(res.ok && res.lines.length).toBeGreaterThan(0);
    expect(mealLogsFor(db, D).get("dejeuner")).toBe("hors_plan");
    expect(await answer("off:leger:extra", "17:00")).toMatchObject({ ok: true, title: "Extra : léger, c'est noté" });
  });
  it("faim, à plat, lieu et transport du jour", async () => {
    const { db, answer } = setup();
    expect(await answer("feel:faim")).toEqual({ ok: true, title: "Tu as faim", lines: ["Ajoute 150 g de skyr et un fruit maintenant."] });
    expect(await answer("commute:voiture")).toMatchObject({ ok: true, title: "Tu y vas en voiture" });
    expect(loadContext(db, D, at("11:00")).plan.commute).toBe("voiture");
    expect(await answer("office:deplacement")).toMatchObject({ ok: true, title: "Tu es en déplacement aujourd'hui" });
    expect(loadContext(db, D, at("11:00")).plan.isTravelDay).toBe(true);
    expect(await answer("office:tt")).toMatchObject({ ok: true });
    expect(await answer("commute:velotaf")).toMatchObject({ ok: false }); // plus un jour de Bureau
  });
  it("séance à une autre heure : le reste de la journée se recale ; revenir à l'heure d'avant", async () => {
    const { db, id, answer } = setup();
    const res = await answer(`move:${id}:1800`);
    expect(res).toMatchObject({ ok: true, title: "« Muscu » à 18 h" });
    expect(res.ok && res.lines[0]).toBe("Déjeuner à 12 h 30, collation à 16 h, dîner à 19 h 30.");
    const kinds = () => loadContext(db, D, at("11:00")).plan.intakes.map((i) => i.kind);
    // Jour de bureau, le sac est déjà fait : aucun shaker en plus.
    expect(kinds()).toEqual(["petit_dejeuner", "dejeuner", "collation", "diner"]);
    expect(await answer(`move:${id}:1230`)).toMatchObject({ ok: true });
    expect(kinds()).toContain("tampon_seance");
    expect(await answer(`move:${id}:0800`)).toMatchObject({ ok: false });
  });
  it("déjeuner à 14 h 30 : la collation suit, le dîner garde son heure", async () => {
    const { answer } = setup();
    expect(await answer("late:dejeuner:1430", "12:40")).toEqual({ ok: true, title: "Déjeuner à 14 h 30", lines: ["Collation à 17 h, dîner à 19 h 30."] });
    // Trop tôt pour le dire : pas encore l'heure de déjeuner.
    expect(await answer("late:dejeuner:1430", "09:00")).toMatchObject({ ok: false });
  });
  it("petit-déjeuner oublié : maintenant s'il est tôt, sinon réparti ; il ne casse rien", async () => {
    const early = setup();
    expect(await early.answer("skip:petit_dejeuner", "09:30")).toMatchObject({ ok: true, title: "Prends ton petit-déjeuner maintenant" });
    expect(loadContext(early.db, D, at("09:30")).plan.intakes[0]).toMatchObject({ kind: "petit_dejeuner", time: "09:30" });
    const { db, answer } = setup();
    expect(await answer("skip:petit_dejeuner", "11:10")).toMatchObject({ ok: true, lines: ["Au déjeuner, puis à la collation, ajoute la moitié de ton petit-déjeuner."] });
    const added = loadContext(db, D, at("11:11")).plan.intakes.filter((i) => i.added).map((i) => i.kind);
    expect(added).toEqual(["dejeuner", "collation"]);
    expect(await answer("skip:petit_dejeuner", "11:12")).toMatchObject({ ok: false });
    // La journée suivie compte ce qui a été ajouté, et le petit-déjeuner n'est pas un repas libre.
    closeDay(db, D, at("20:30"));
    const normal = setup();
    closeDay(normal.db, D, at("20:30"));
    const intake = (d: typeof db) => loadEaTrend(d, "2026-12-09").days.find((x) => x.date === D)!.intakeKcal;
    expect(Math.abs(intake(db) - intake(normal.db))).toBeLessThan(200);
    expect(loadMotivation(db, at("20:31")).freeMeals?.used ?? 0).toBe(0);
  });
  it("plat raté : le kit du placard, puis à emporter ; au bureau, ce qui s'achète à côté", async () => {
    const { db, answer } = setup();
    expect(await answer("ko:diner", "18:45")).toEqual({ ok: true, title: "À la place : Semoule express et crevettes poêlées, 5 min", lines: ["La recette est dans ta consigne."] });
    expect(recipesForDate(db, D).diner?.sos_kind).toBe("placard_5min");
    expect(await answer("ko:diner", "18:50")).toEqual({ ok: true, title: "Dîner à emporter", lines: ["Viande ou poisson, des légumes, un féculent."] });
    expect(mealLogsFor(db, D).get("diner")).toBe("hors_plan");
    const office = setup();
    expect(await office.answer("ko:dejeuner", "12:00")).toMatchObject({ ok: true, title: "À la place : Jambon, skyr aux herbes et wrap semi-complet, 3 min" });
    const lunch = loadSteps(office.db, D, at("12:00")).steps.find((s) => s.id === "prise:dejeuner")!;
    expect(lunch.lines.map((l) => l.text).join(" ")).toContain("Achète près du bureau : 160 g de jambon");
  });
  it("resto en famille : le repas est noté, rien à préparer, et le plat a sa place ; on peut revenir en arrière", async () => {
    const { db, answer } = setup();
    const dish = dinnerTonight(db);
    const menu = () => JSON.stringify(Object.values(getWeek(db, "2026-12-07")!.menu).map((m) => [m.dejeuner.recipeId, m.diner.recipeId]));
    const before = menu();
    const res = await answer("out:famille", "17:00");
    expect(res).toMatchObject({ ok: true, title: "Resto ce soir, c'est noté" });
    expect(res.ok && res.lines[0]).toBe("Viande ou poisson, des légumes, un féculent.");
    expect(res.ok && res.lines[1]).toContain(dishName(dish.title));
    expect(recipesForDate(db, D).diner).toBeUndefined();
    const steps = loadSteps(db, D, at("17:00")).steps;
    expect(steps.find((s) => s.id === "prise:diner")).toMatchObject({ title: "Au resto", logKeys: [] });
    expect(steps.some((s) => s.id === "cuisine:diner")).toBe(false);
    expect(await answer("out:seule", "17:05")).toMatchObject({ ok: false });
    expect(await answer("out:non", "17:10")).toMatchObject({ ok: true, title: "Tu dînes à la maison" });
    expect(menu()).toBe(before);
    expect(mealLogsFor(db, D).size).toBe(0);
  });
  it("resto sans la famille : le dîner de la maison reste, le conjoint s'en occupe ; la boîte de demain est faite depuis le batch", async () => {
    const { db, answer } = setup();
    const dish = dinnerTonight(db);
    setWorkMode(db, addDays(D, 1), "office");
    putRescue(db, addDays(D, 1), "dejeuner", dish.id, at("08:00"));
    expect(await answer("out:seule", "17:00")).toMatchObject({ ok: true });
    expect(recipesForDate(db, D).diner?.id).toBe(dish.id);
    expect(loadContext(db, D, at("17:00")).card).toMatchObject({ athleteAway: "resto", familyOut: false, keepBox: null });
  });
  it("resto sans la famille, et le plat cuisiné ce soir est sa boîte de demain : le conjoint en garde sa part", async () => {
    const { db, answer } = setup();
    const dish = dinnerTonight(db, "sos-kit-placard-5min");
    setWorkMode(db, addDays(D, 1), "office");
    putRescue(db, addDays(D, 1), "dejeuner", dish.id, at("08:00"));
    const res = await answer("out:seule", "17:00");
    expect(res.ok && res.lines.at(-1)).toBe("Ton conjoint te garde une portion pour ta boîte de demain.");
    expect(conjointMessage(loadContext(db, D, at("17:00")).card, D).text).toMatch(/Avant de servir, mets .+ du plat de côté : c'est sa boîte de demain\./);
  });
  it("très mauvaise nuit : la version facile, un dîner plus copieux ; la séance complète reste possible", async () => {
    const { db, id, answer } = setup();
    const session = () => loadContext(db, D, at("07:00")).plan.sessions.find((e) => e.workout.id === String(id))!.workout;
    const res = await answer("night", "07:00");
    expect(res).toMatchObject({ ok: true, title: "Mauvaise nuit : journée plus douce" });
    expect(res.ok && res.lines[0]).toBe("« Muscu » : 25 min au lieu de 40, charges légères, moitié des séries.");
    expect(res.ok && res.lines).toContain("Rien à rattraper.");
    expect(session()).toMatchObject({ durationMin: 25, eased: { durationMin: 40 } });
    expect(await answer(`full:${id}`, "07:05")).toMatchObject({ ok: true, title: "« Muscu » en entier" });
    expect(session()).toMatchObject({ durationMin: 40 });
    expect(await answer(`full:${id}`, "07:06")).toMatchObject({ ok: false });
  });
  it("données du matin dans le rouge : la séance s'allège toute seule, une fois, avec un message ; la complète reste un choix", async () => {
    const { db, id, answer } = setup();
    const session = () => loadContext(db, D, at("06:30")).plan.sessions.find((e) => e.workout.id === String(id))!.workout;
    const sent: { chatId: string; text: string; buttons: string[] }[] = [];
    const n: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void sent.push({ chatId, text: msg.text, buttons: (msg.keyboard?.inline_keyboard ?? []).flat().map((b) => ("callback_data" in b ? b.callback_data! : "")) }) } };
    const night = (sleepSecs: number, hrv: number) => {
      const rows = Array.from({ length: 7 }, (_, k) => ({ date: addDays(D, k - 7), hrv: 60, restingHr: 50, sleepSecs: 7.5 * 3600 }));
      db.delete(wellness).run();
      db.insert(wellness).values([...rows, { date: D, hrv, restingHr: 51, sleepSecs }]).run();
    };
    // Une nuit courte seule ne suffit pas ; avant 5 h, la nuit n'est pas finie.
    night(4.5 * 3600, 60);
    expect(await easeIfTired(db, n, at("06:30"))).toBe(false);
    night(4.5 * 3600, 35);
    expect(await easeIfTired(db, n, at("04:30"))).toBe(false);
    expect(await easeIfTired(db, n, at("12:40"))).toBe(false);
    expect(session()).toMatchObject({ durationMin: 40 });
    expect(await easeIfTired(db, n, at("06:30"))).toBe(true);
    expect(session()).toMatchObject({ durationMin: 25, eased: { durationMin: 40 } });
    expect(sent).toMatchObject([{ chatId: "1", buttons: [`full:${id}:${D}`] }]);
    expect(sent[0]!.text).toContain("<b>Tu as mal récupéré cette nuit : séance plus douce</b>\n« Muscu » : 25 min au lieu de 40, charges légères, moitié des séries.\nRien à rattraper.");
    expect(loadSurpriseNote(db, at("06:45"))?.title).toBe("Tu as mal récupéré cette nuit : séance plus douce");
    expect(await easeIfTired(db, n, at("07:00"))).toBe(false);
    // Séance complète choisie : l'appli n'y revient plus.
    expect(await answer(`full:${id}`, "07:05")).toMatchObject({ ok: true });
    expect(await easeIfTired(db, n, at("07:30"))).toBe(false);
    expect(session()).toMatchObject({ durationMin: 40 });
    expect(sent).toHaveLength(1);
  });
  it("Fuelme allège (défaut) : une ligne de Velocity ne change rien, ni à la séance ni aux repas", async () => {
    for (const d of [line(""), line(`decision=complete date=${D}`), line(`decision=allegee date=${D} raison=recuperation prevu=40`)])
      for (const bad of [false, true]) {
        const [a, b] = [coached("fuelme", null, bad), coached("fuelme", d, bad)];
        const view = (s: typeof a) => ({ ...s.plan(), sessions: s.plan().sessions.map((e) => ({ ...e, workout: { ...e.workout, description: null } })) });
        expect(view(b)).toEqual(view(a));
        const sync = vi.fn(async () => undefined);
        expect(await velocityFallback(b.db, sync, null, () => at("11:47"))).toBe(false);
        expect(sync).not.toHaveBeenCalled();
        expect(await easeIfTired(b.db, null, at("06:30"))).toBe(bad);
      }
  });
  it("Velocity allège : sa décision est suivie, jamais une seconde fois, et sans mauvaise nuit vue ici le déficit s'arrête", async () => {
    const s = coached("velocity", line(`decision=allegee date=${D} raison=recuperation prevu=40`), false);
    s.describe(line(`decision=allegee date=${D} raison=recuperation prevu=40`), { title: "Renfo léger (allégé)", durationMin: 25 });
    expect(s.plan().targets.energy.deficitKcal).toEqual([0, 0]);
    expect(s.ids("07:00")).not.toContain("night");
    expect(JSON.stringify(loadSteps(s.db, D, at("07:00")))).toContain("Séance allégée par Velocity");
    expect(await easeIfTired(s.db, null, at("12:00"))).toBe(false);
    expect(s.session()).toMatchObject({ title: "Renfo léger (allégé)", durationMin: 25 });
  });
  it("Velocity garde la séance (normale ou complète) : Fuelme n'y touche pas, sauf « Très mauvaise nuit »", async () => {
    for (const d of ["normale", "complete"]) {
      const s = coached("velocity", line(`decision=${d} date=${D}`));
      expect(await easeIfTired(s.db, null, at("12:00"))).toBe(false);
      expect(s.session().durationMin).toBe(40);
      expect(await s.answer("night", "07:00")).toMatchObject({ ok: true });
      expect(s.session()).toMatchObject({ durationMin: 25, eased: { durationMin: 40 } });
      expect(await s.answer(`full:${s.id}`, "07:05")).toMatchObject({ ok: true });
      expect(s.session().durationMin).toBe(40);
    }
  });
  it("Velocity muet : 45 min avant, intervals.icu est relu une fois, puis Fuelme allège", async () => {
    const s = coached("velocity");
    const sync = vi.fn(async () => undefined);
    const tick = (time: string) => velocityFallback(s.db, sync, null, () => at(time));
    // 12 h 30 : rien tant que Velocity peut encore décider.
    for (const time of ["06:30", "11:30", "11:43"]) {
      expect(await easeIfTired(s.db, null, at(time))).toBe(false);
      expect(await tick(time)).toBe(false);
    }
    expect(sync).not.toHaveBeenCalled();
    expect(await tick("11:48")).toBe(true);
    expect(await tick("11:53")).toBe(false);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(s.session()).toMatchObject({ durationMin: 25, eased: { durationMin: 40 } });
    // Velocity revient et rétablit la séance en entier : elle l'est aussi ici.
    s.describe(line(`decision=complete date=${D}`));
    expect(s.session().durationMin).toBe(40);
  });
  it("Velocity muet, mais sa décision arrive à la relecture, ou la nuit est bonne : Fuelme n'allège pas", async () => {
    const s = coached("velocity");
    expect(await velocityFallback(s.db, async () => s.describe(line(`decision=normale date=${D}`)), null, () => at("11:48"))).toBe(false);
    expect(s.session().durationMin).toBe(40);
    const good = coached("velocity", line(""), false);
    expect(await velocityFallback(good.db, async () => undefined, null, () => at("11:48"))).toBe(false);
    expect(good.session().durationMin).toBe(40);
  });
  it("choix inconnu ou périmé : rien ne change", async () => {
    const { db, id, answer } = setup();
    for (const bad of ["", "zap:999", "off:enorme:diner", "off:leger:tampon", "feel:ok", "office:lune", "reveil", "out", "out:non", `move:${id}`, `move:${id}:9999`, "late:diner:2030", "ko:collation"]) expect(await answer(bad), bad).toMatchObject({ ok: false });
    expect(mealLogsFor(db, D).size).toBe(0);
  });
  it("la réponse reste une heure sur l'accueil, le jour même", () => {
    const { db } = setup();
    expect(loadSurpriseNote(db, at("11:00"))).toBeNull();
    saveSurpriseNote(db, at("11:00"), { title: "Tu as faim", lines: ["Ajoute 150 g de skyr."] });
    expect(loadSurpriseNote(db, at("11:59"))?.title).toBe("Tu as faim");
    expect(loadSurpriseNote(db, at("12:00"))).toBeNull();
    expect(loadSurpriseNote(db, { date: "2026-12-09", time: "11:10" })).toBeNull();
  });
});
