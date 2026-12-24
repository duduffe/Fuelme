import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { listSosRecipes } from "../db/recipes";
import { setOfficeDay } from "../services/day";
import { loadBag, packBagItem } from "../services/bag";
import { generateWeek } from "../services/menu";
import { unzapWithAlerts, zapWithAlerts } from "./alerts";
import type { OutgoingMessage } from "./format";
import { morningBrief, sosMessage, zappable } from "./messages";
import { loadContext } from "./context";
import type { Notifier } from "./notifier";
import { runNotifications } from "./runner";

const TODAY = "2026-12-08"; // mardi (Bureau par défaut)
const at = (time: string, date = TODAY) => ({ date, time });

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  generateWeek(h.db, "2026-12-07", at("18:00", "2026-12-04"));
  const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
  const notifier: Notifier = {
    chatIds: { athlete: "111", conjoint: "222" },
    transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) },
  };
  return { db: h.db, outbox, notifier };
}

describe("notifications planifiées", () => {
  it("06h15 : brief Athlète avec prises, plats, sac bureau et boutons", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ eventId: "e1", date: TODAY, startTime: "12:15", title: "Muscu", discipline: "strength", durationMin: 45 }).run();
    expect(await runNotifications(db, notifier, at("06:15"))).toEqual(["athlete_morning", "athlete_bag"]);
    const { chatId, msg } = outbox[0]!;
    expect(chatId).toBe("111");
    expect(msg.text).toContain("🟡 <b>Jour Jaune musculation</b> · ");
    expect(msg.text).toContain("Filet mignon basse température");
    // Check-list du sac dans son propre message, juste après.
    expect(outbox[1]!.msg.text).toContain("🎒 <b>Mon sac</b>");
    expect(outbox[1]!.msg.text).toContain("☐ Boîte du déjeuner : Filet mignon");
    expect(msg.keyboard?.inline_keyboard.slice(-3).map((r) => r.map((b) => b.callback_data))).toEqual([[`more:${TODAY}`, `bag:show:${TODAY}`], [`zap:d:${TODAY}`], [`office:tt:${TODAY}`, `commute:voiture:${TODAY}`]]);
    expect(msg.keyboard?.inline_keyboard[0]?.[0]?.text).toBe("☐ Petit-déj");
    // Court : lisible sans faire défiler longtemps sur iPhone.
    expect(msg.text.length).toBeLessThan(1000);
  });

  it("une seule fois par jour, même si le serveur tourne en boucle", async () => {
    const { db, outbox, notifier } = setup();
    await runNotifications(db, notifier, at("06:15"));
    await runNotifications(db, notifier, at("06:16"));
    expect(outbox).toHaveLength(2);
  });

  it("sac bouclé la veille : pas de message du sac le matin ; plat changé depuis : il redevient à prendre", async () => {
    const { db, outbox, notifier } = setup();
    const eve = at("19:00", "2026-12-07");
    for (const i of loadBag(db, TODAY, eve)) expect(packBagItem(db, TODAY, i.key, true, eve)).toBe(true);
    expect(await runNotifications(db, notifier, at("06:15"))).toEqual(["athlete_morning"]);
    await runNotifications(db, notifier, at("06:16"));
    expect(outbox).toHaveLength(1);
    const { weeklyMenus } = await import("../db/schema");
    db.delete(weeklyMenus).run();
    expect(loadBag(db, TODAY, at("06:20")).find((i) => i.key === "dejeuner")?.packed).toBe(false);
    expect(loadBag(db, TODAY, at("06:20")).find((i) => i.key === "electrolytes")?.packed).toBe(true);
  });

  it("redémarrage à 18h20 : 17h30 Conjoint et 18h00 Athlète rattrapés, pas le brief de 06h15", async () => {
    const { db, outbox, notifier } = setup();
    expect(await runNotifications(db, notifier, at("18:20"))).toEqual(["conjoint_evening", "athlete_evening"]);
    expect(outbox.map((o) => o.chatId)).toEqual(["222", "111"]);
    expect(outbox[0]!.msg.text).toContain("<b>Assiette de l'Athlète</b>");
    expect(outbox[1]!.msg.text).toContain("<b>Demain</b>");
  });

  it("marche de 11 h les jours sans séance ni vélotaf, avec boutons Fait / Zappé", async () => {
    const { db, outbox, notifier } = setup();
    setOfficeDay(db, TODAY, false);
    expect(await runNotifications(db, notifier, at("11:00"))).toEqual(["athlete_movement"]);
    expect(outbox[0]!.msg.text).toBe("🚶 <b>Va marcher 30 min</b>");
    expect(outbox[0]!.msg.keyboard?.inline_keyboard[0]?.map((b) => b.callback_data)).toEqual([`chk:on:${TODAY}:mouvement`, `move:skip:${TODAY}`]);
  });

  it("envoi en échec → non marqué, réessayé à la minute suivante", async () => {
    const { db, notifier } = setup();
    const failing: Notifier = { ...notifier, transport: { send: async () => { throw new Error("réseau"); } } };
    expect(await runNotifications(db, failing, at("06:15"))).toEqual([]);
    expect(await runNotifications(db, notifier, at("06:16"))).toEqual(["athlete_morning", "athlete_bag"]);
  });

  it("chat non configuré : rien n'est envoyé", async () => {
    const { db } = setup();
    expect(await runNotifications(db, null, at("06:15"))).toEqual([]);
  });
});

describe("zap + alertes", () => {
  const vo2Tomorrow = (db: ReturnType<typeof setup>["db"]) =>
    db.insert(workouts).values({ eventId: "t", date: "2026-12-09", startTime: "06:00", title: "VO2 5x4", discipline: "ride", durationMin: 60, tssPlanned: 70 }).returning().get().id;

  it("zap de demain matin avant 17h30 : alerte Athlète (J-1 annulé), pas d'alerte Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    const res = await zapWithAlerts(db, notifier, id, at("16:00"), { notifyAthlete: true });
    expect(res).toMatchObject({ ok: true, conjointAlerted: false });
    expect(outbox.map((o) => o.chatId)).toEqual(["111"]);
    expect(outbox[0]!.msg.text).toContain("Ce soir : anticipation J-1 annulée, dîner 280 g → <b>110 g</b>");
    expect(outbox[0]!.msg.text).toContain("zappée</b> (demain)");
  });

  it("zap après la carte de 17h30 qui change le dîner : alerte Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    const res = await zapWithAlerts(db, notifier, id, at("18:10"), { notifyAthlete: false });
    expect(res).toMatchObject({ ok: true, conjointAlerted: true });
    expect(outbox.map((o) => o.chatId)).toEqual(["222"]);
    expect(outbox[0]!.msg.text).toContain("⚠️ Dîner modifié");
  });

  it("annuler le zap après l'alerte : le Conjoint est re-prévenu ; un ancien bouton ne ré-arme rien", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    await runNotifications(db, notifier, at("17:30"));
    await zapWithAlerts(db, notifier, id, at("18:00"), { notifyAthlete: false });
    expect(await zapWithAlerts(db, notifier, id, at("19:30"), { notifyAthlete: false })).toEqual({ ok: false, error: "Séance déjà zappée" });
    outbox.length = 0;
    const undo = await unzapWithAlerts(db, notifier, id, at("18:10"), { notifyAthlete: true });
    expect(undo).toMatchObject({ ok: true, conjointAlerted: true });
    expect(outbox.map((o) => o.chatId)).toEqual(["111", "222"]);
    expect(outbox[0]!.msg.text).toContain("rétablie");
    expect(outbox[0]!.msg.text).toContain("anticipation J-1 rétablie");
    expect(outbox[1]!.msg.text).toContain("280 g");
  });

  it("zap qui ne change pas le dîner : pas d'alerte Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = db.insert(workouts).values({ eventId: "m", date: TODAY, startTime: "12:15", title: "Gainage", discipline: "strength", durationMin: 20 }).returning().get().id;
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    expect(await zapWithAlerts(db, notifier, id, at("17:40"), { notifyAthlete: false })).toMatchObject({ ok: true, conjointAlerted: false });
    expect(outbox).toHaveLength(0);
  });

  it("séance réalisée : refus", async () => {
    const { db, notifier } = setup();
    const id = db.insert(workouts).values({ activityId: "a", date: TODAY, startTime: "06:00", title: "Fait", discipline: "run", durationMin: 40, status: "completed" }).returning().get().id;
    expect(await zapWithAlerts(db, notifier, id, at("10:00"), { notifyAthlete: true })).toEqual({ ok: false, error: "Séance déjà réalisée" });
  });
});

describe("messages", () => {
  it("séances zappables : aujourd'hui + demain matin seulement", () => {
    const { db } = setup();
    db.insert(workouts).values([
      { eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 },
      { eventId: "b", date: "2026-12-09", startTime: "06:00", title: "HT", discipline: "ride", durationMin: 60, tssPlanned: 50 },
      { eventId: "c", date: "2026-12-09", startTime: "18:00", title: "CAP soir", discipline: "run", durationMin: 45, tssPlanned: 40 },
    ]).run();
    const ctx = loadContext(db, TODAY, at("07:00"));
    expect(zappable(ctx.plan, ctx.tomorrowPlan).map((e) => e.workout.title)).toEqual(["Natation", "HT"]);
  });

  it("télétravail : pas de sac bureau ni de bouton Télétravail ; texte HTML échappé", () => {
    const { db } = setup();
    setOfficeDay(db, TODAY, false);
    db.insert(workouts).values({ eventId: "x", date: TODAY, startTime: "18:00", title: "Seuil <3x10> & co", discipline: "run", durationMin: 50, tssPlanned: 55 }).run();
    const ctx = loadContext(db, TODAY, at("06:15"));
    const msg = morningBrief(ctx.plan, ctx.recipes, true);
    expect(msg.text).not.toContain("🎒");
    expect(msg.text).toContain("Seuil &lt;3x10&gt; &amp; co");
    expect(msg.keyboard?.inline_keyboard.map((r) => r.map((b) => b.callback_data))).toEqual([[`more:${TODAY}`], [`zap:d:${TODAY}`]]);
  });

  it("/sos : les 3 fiches dans l'ordre placard, batch express, bureau", () => {
    const { db } = setup();
    const text = sosMessage(listSosRecipes(db)).text;
    expect(text.indexOf("Kit placard")).toBeLessThan(text.indexOf("Batch express"));
    expect(text.indexOf("Batch express")).toBeLessThan(text.indexOf("Secours bureau"));
  });
});

describe("étape 5 : tâches du soir dans le brief de 18h et la carte Conjoint", () => {
  it("dîner à finir, boîte de demain à assembler, dépassement du temps du soir ; carte : plat à finir avec ses bases", async () => {
    const { buildConjointCard } = await import("@/domain/conjoint");
    const { computeDayPlan } = await import("@/domain/dayPlan");
    const { planInput } = await import("@/domain/fixtures.test-utils");
    const { conjointMessage, eveningBrief } = await import("./messages");
    const plan = computeDayPlan(planInput());
    const tomorrow = { ...plan, isOfficeDay: true, isTravelDay: false };
    const plat = {
      title: "Poulet sauce tomate", reheat_steps: null, crudites: false, cooked_veg_swap: null, storage: null, batch_cooking: false,
      prep_active_min: 10, temps_cuisson_autonome_min: 0, lego: { starch_options: ["riz_basmati" as const], instructions: "" }, ingredients: [{ base: "b" }],
    };
    const card = buildConjointCard({ plan, dinner: plat, tomorrow: {}, baseTitles: new Map([["b", "Poulet rôti nature"]]) });
    const tonight = {
      tasks: [
        { kind: "diner" as const, text: "Dîner : finir « Poulet sauce tomate » avec « Poulet rôti nature » (≈ 10 min)", min: 10 },
        { kind: "boite" as const, text: "Assembler la boîte de demain : « Bœuf carottes » (≈ 15 min)", min: 15 },
        { kind: "minibatch" as const, text: "Mini-batch : cuire 900 g de « Poulet rôti nature » pour jeudi → dimanche (≈ 10 min)", min: 0 },
      ],
      totalMin: 25,
      minutes: 15,
    };
    const lunch = { title: "Bœuf carottes", lego: { starch_options: ["riz_basmati" as const], instructions: "" } } as never;
    const msg = eveningBrief(plan, tomorrow, card, { dejeuner: lunch }, [], tonight).text;
    expect(msg).toContain("🍳 Dîner : finir « Poulet sauce tomate » avec « Poulet rôti nature » (≈ 10 min)");
    expect(msg).toContain("⚠️ 25 min de cuisine pour 15 min disponibles");
    expect(msg).toContain("🥘 Mini-batch : cuire 900 g de « Poulet rôti nature » pour jeudi → dimanche");
    expect(msg).toMatch(/🍱 Boîte : Bœuf carottes.*\(à assembler ce soir, ≈ 15 min\)/);
    const conj = conjointMessage(card, plan.date).text;
    expect(conj).toContain("🍳 À finir ce soir (≈ 10 min) avec « Poulet rôti nature » préparé au batch.");
    // Le Conjoint ne voit ni la boîte bureau ni le temps du soir de l'Athlète.
    expect(conj).not.toContain("Boîte");
    expect(conj).not.toContain("min de cuisine pour");
    expect(conj).not.toContain("Mini-batch");
  });
});
