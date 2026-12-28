import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { listSosRecipes } from "../db/recipes";
import { loadBag, packBagItem } from "../services/bag";
import { setOfficeDay } from "../services/day";
import { generateWeek } from "../services/menu";
import { closeDay, loadSteps, markStep } from "../services/steps";
import { listWorkoutsBetween } from "../db/workouts";
import { answerSurprise } from "../surprise";
import { moveWithAlerts, unzapWithAlerts, zapWithAlerts } from "./alerts";
import type { OutgoingMessage } from "./format";
import { surpriseChoices, zappable } from "@/domain/surprise";
import { fromMinutes, toMinutes } from "@/domain/time";
import { conjointMessage, sosMessage } from "./messages";
import { dayStepsMessage, stepMessage, surpriseGroupMessage, surpriseMessage, surprisePickMessage, thenNextLines } from "./stepMessages";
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

const muscu = (db: ReturnType<typeof setup>["db"]) =>
  db.insert(workouts).values({ eventId: "e1", date: TODAY, startTime: "12:15", title: "Musculation", discipline: "strength", durationMin: 45 }).returning().get().id;
const buttons = (m: OutgoingMessage) => m.keyboard?.inline_keyboard.flat().map((b) => b.callback_data);

describe("un message par consigne", () => {
  it("la journée entière, à l'heure dite, une seule fois chacune", async () => {
    const { db, outbox, notifier } = setup();
    const id = muscu(db);
    const expected = [
      "07:15 step:trajet:aller", "08:20 step:prise:petit_dejeuner", "11:35 step:prise:tampon_seance", `12:10 step:seance:${id}`, "13:00 step:prise:dejeuner",
      "16:30 step:prise:collation", "17:30 conjoint_evening", "18:45 step:trajet:retour", "19:30 step:prise:diner", "20:00 step:soir",
    ];
    // Toutes les demi-heures, et la minute d'avant, l'heure dite et la minute d'après de chaque message.
    const minutes = new Set([...Array.from({ length: 30 }, (_, k) => 6 * 60 + 30 * k), ...expected.flatMap((e) => [-1, 0, 1].map((d) => toMinutes(e.slice(0, 5)) + d))]);
    const got: string[] = [];
    for (const time of [...minutes].sort((a, b) => a - b).map(fromMinutes))
      for (let twice = 0; twice < 2; twice++) got.push(...(await runNotifications(db, notifier, at(time))).map((x) => `${time} ${x}`));
    expect(got).toEqual(expected);
    const lunch = outbox.find((o) => o.msg.text.includes("Déjeuner"))!;
    expect(lunch.chatId).toBe("111");
    expect(lunch.msg.text).toMatch(/^<b>13 h · Déjeuner<\/b>\n100 g de carottes râpées avec 1 c\. à soupe d'huile de colza\.\nTa boîte : Filet mignon basse température, .*, avec \d+ g de patate douce rôtie\.\nPour réchauffer : Tranches couvertes, 2 min au micro-ondes\.$/);
    // Rien à cocher : un seul bouton, sauf le soir et pour la veille.
    expect(buttons(lunch.msg)).toEqual([`surprise:${TODAY}`]);
    expect(buttons(outbox[0]!.msg)).toEqual(["step:done:2026-12-07:soir", `surprise:${TODAY}`]);
    expect(buttons(outbox.at(-1)!.msg)).toEqual([`step:done:${TODAY}:soir`, `care:add:${TODAY}`, `surprise:${TODAY}`]);
    // Les preuves : une question, une fois par jour, dans le message du soir seulement.
    expect(outbox.filter((o) => o.msg.text.includes("Un petit geste pour toi")).map((o) => o.msg)).toEqual([outbox.at(-1)!.msg]);
    expect(outbox.at(-1)!.msg.text).toContain("Puis touche « Journée suivie ».");
    // Un mantra dans la journée, au départ de la séance.
    expect(outbox.filter((o) => o.msg.text.includes("💬")).map((o) => o.msg.text.split("\n")[0])).toEqual(["<b>12 h 10 · Pars à la muscu</b>"]);
    for (const o of outbox) expect(o.msg.text.length).toBeLessThan(900);
  });

  it("jamais pendant une séance : ce qui est dû attend la fin", async () => {
    const { db, outbox, notifier } = setup();
    muscu(db);
    // Serveur redémarré en pleine séance : ni départ en retard, ni rien d'autre.
    expect(await runNotifications(db, notifier, at("12:40"))).toEqual([]);
    expect(await runNotifications(db, notifier, at("13:00"))).toEqual(["step:prise:dejeuner"]);
    expect(outbox).toHaveLength(1);
  });

  it("jour à la maison sans séance : le petit-déjeuner d'abord, la marche à 11 h", async () => {
    const { db, outbox, notifier } = setup();
    setOfficeDay(db, TODAY, false);
    expect(await runNotifications(db, notifier, at("06:15"))).toEqual([]);
    expect(await runNotifications(db, notifier, at("11:00"))).toEqual(["step:marche"]);
    expect(outbox[0]!.msg.text).toBe("<b>11 h · Va marcher 30 min</b>");
  });

  it("consigne déjà faite, ou journée déjà validée : pas de message pour rien", async () => {
    const { db, outbox, notifier } = setup();
    markStep(db, TODAY, "prise:collation", at("16:00"));
    closeDay(db, "2026-12-07", at("07:00"));
    expect(await runNotifications(db, notifier, at("16:30"))).toEqual([]);
    expect(await runNotifications(db, notifier, at("18:45"))).toEqual(["conjoint_evening", "step:trajet:retour"]);
    // Hier est validé : plus de bouton pour hier.
    expect(buttons(outbox.at(-1)!.msg)).toEqual([`surprise:${TODAY}`]);
  });

  it("redémarrage à 18 h 20 : la carte du conjoint est rattrapée, les vieilles consignes sont oubliées", async () => {
    const { db, outbox, notifier } = setup();
    expect(await runNotifications(db, notifier, at("18:20"))).toEqual(["conjoint_evening"]);
    expect(outbox.map((o) => o.chatId)).toEqual(["222"]);
    expect(outbox[0]!.msg.text).toContain("<b>Assiette de l'Athlète</b>");
    expect(await runNotifications(db, notifier, at("18:45"))).toEqual(["step:trajet:retour"]);
  });

  it("envoi en échec → rien n'est marqué, réessayé à la minute suivante", async () => {
    const { db, notifier } = setup();
    const failing: Notifier = { ...notifier, transport: { send: async () => { throw new Error("réseau"); } } };
    expect(await runNotifications(db, failing, at("07:15"))).toEqual([]);
    expect(await runNotifications(db, notifier, at("07:16"))).toEqual(["step:trajet:aller"]);
  });

  it("chat non configuré : rien n'est envoyé", async () => {
    const { db } = setup();
    expect(await runNotifications(db, null, at("07:15"))).toEqual([]);
  });

  it("sac bouclé la veille ; plat changé depuis : il redevient à prendre", async () => {
    const { db } = setup();
    const eve = at("19:00", "2026-12-07");
    for (const i of loadBag(db, TODAY, eve)) expect(packBagItem(db, TODAY, i.key, true, eve)).toBe(true);
    const { weeklyMenus } = await import("../db/schema");
    db.delete(weeklyMenus).run();
    expect(loadBag(db, TODAY, at("06:20")).find((i) => i.key === "dejeuner")?.packed).toBe(false);
    expect(loadBag(db, TODAY, at("06:20")).find((i) => i.key === "electrolytes")?.packed).toBe(true);
  });
});

describe("zap + alertes", () => {
  const vo2Tomorrow = (db: ReturnType<typeof setup>["db"]) =>
    db.insert(workouts).values({ eventId: "t", date: "2026-12-09", startTime: "06:00", title: "VO2 5x4", discipline: "ride", durationMin: 60, tssPlanned: 70 }).returning().get().id;

  it("séance de demain matin annulée avant 17 h 30 : le dîner de ce soir s'allège, rien pour le Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    const res = await zapWithAlerts(db, notifier, id, at("16:00"));
    expect(res).toMatchObject({ ok: true, conjointAlerted: false, title: "C'est noté : pas de « VO2 5x4 » demain" });
    expect(outbox).toEqual([]);
    expect(res.ok && res.lines).toEqual([expect.stringMatching(/^Ce soir : 110 g de .+ au lieu de 280 g\.$/), "Demain est déjà à jour.", "Rien à rattraper."]);
  });

  it("muscu pas faite : la même samedi à 11 h, une seule fois ; finalement faite, le samedi se libère", async () => {
    const { db, notifier } = setup();
    const id = muscu(db);
    const saturday = () => listWorkoutsBetween(db, "2026-12-12", "2026-12-12").map((w) => `${w.startTime} ${w.title} ${w.durationMin}`);
    const res = await zapWithAlerts(db, notifier, id, at("14:00"));
    expect(res.ok && res.lines[0]).toBe("Elle passe à samedi, 11 h.");
    expect(res.ok && res.lines).not.toContain("Rien à rattraper.");
    expect(saturday()).toEqual(["11:00 Musculation 45"]);
    await unzapWithAlerts(db, notifier, id, at("14:05"));
    expect(saturday()).toEqual([]);
    await zapWithAlerts(db, notifier, id, at("14:10"));
    expect(saturday()).toHaveLength(1);
    // Celle du samedi, manquée à son tour, ne se rattrape plus.
    const moved = Number(listWorkoutsBetween(db, "2026-12-12", "2026-12-12")[0]!.id);
    const again = await zapWithAlerts(db, notifier, moved, at("12:30", "2026-12-12"));
    expect(again.ok && again.lines).toContain("Rien à rattraper.");
  });

  it("séance déplacée : la suite de la journée, avec ses heures ; le Conjoint est prévenu si le dîner change", async () => {
    const { db, outbox, notifier } = setup();
    const id = muscu(db);
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    const res = await moveWithAlerts(db, notifier, id, "18:00", at("11:00"));
    expect(res).toMatchObject({ ok: true, title: "« Musculation » à 18 h" });
    expect(res.ok && res.lines[0]).toMatch(/^.*[Dd]éjeuner à 12 h 30, collation à 16 h.*, dîner à 19 h 30\.$/);
    expect(await moveWithAlerts(db, notifier, id, "09:00", at("11:00"))).toEqual({ ok: false, error: "Cette heure est déjà passée" });
  });

  it("zap après la carte de 17h30 qui change le dîner : alerte Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    const res = await zapWithAlerts(db, notifier, id, at("18:10"));
    expect(res).toMatchObject({ ok: true, conjointAlerted: true });
    expect(outbox.map((o) => o.chatId)).toEqual(["222"]);
    expect(outbox[0]!.msg.text).toContain("⚠️ Dîner modifié");
  });

  it("annuler le zap après l'alerte : le Conjoint est re-prévenu ; un ancien bouton ne ré-arme rien", async () => {
    const { db, outbox, notifier } = setup();
    const id = vo2Tomorrow(db);
    await runNotifications(db, notifier, at("17:30"));
    await zapWithAlerts(db, notifier, id, at("18:00"));
    expect(await zapWithAlerts(db, notifier, id, at("19:30"))).toEqual({ ok: false, error: "Séance déjà zappée" });
    outbox.length = 0;
    const undo = await unzapWithAlerts(db, notifier, id, at("18:10"));
    expect(undo).toMatchObject({ ok: true, conjointAlerted: true, title: "C'est noté : tu fais « VO2 5x4 » demain" });
    expect(undo.ok && undo.lines[0]).toMatch(/^Ce soir : 280 g de .+ au lieu de 110 g\.$/);
    expect(undo.ok && undo.lines.at(-1)).toBe("Ton conjoint est prévenu : le dîner change.");
    expect(outbox.map((o) => o.chatId)).toEqual(["222"]);
    expect(outbox[0]!.msg.text).toContain("280 g");
  });

  it("zap qui ne change pas le dîner : pas d'alerte Conjoint", async () => {
    const { db, outbox, notifier } = setup();
    const id = db.insert(workouts).values({ eventId: "m", date: TODAY, startTime: "12:15", title: "Gainage", discipline: "strength", durationMin: 20 }).returning().get().id;
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    expect(await zapWithAlerts(db, notifier, id, at("17:40"))).toMatchObject({ ok: true, conjointAlerted: false });
    expect(outbox).toHaveLength(0);
  });

  it("séance réalisée : refus", async () => {
    const { db, notifier } = setup();
    const id = db.insert(workouts).values({ activityId: "a", date: TODAY, startTime: "06:00", title: "Fait", discipline: "run", durationMin: 40, status: "completed" }).returning().get().id;
    expect(await zapWithAlerts(db, notifier, id, at("10:00"))).toEqual({ ok: false, error: "Séance déjà réalisée" });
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

  it("titres et recettes échappés ; recette repliée ; trop longue pour un message, elle reste dans l'appli", () => {
    const step = { id: "prise:diner", kind: "prise" as const, time: "19:30", until: "20:00", title: "Dîner <5 min> & co", logKeys: ["diner"], lines: [{ text: "Riz & poulet.", how: ["Il te faut : 200 g de riz.", "Cuire <10 min>."] }] };
    expect(stepMessage(step, TODAY).text).toBe("<b>19 h 30 · Dîner &lt;5 min&gt; &amp; co</b>\nRiz &amp; poulet.\n<blockquote expandable>Il te faut : 200 g de riz.\nCuire &lt;10 min&gt;.</blockquote>");
    const long = stepMessage({ ...step, lines: [{ text: "Riz.", how: ["x".repeat(5000)] }] }, TODAY).text;
    expect(long).toBe("<b>19 h 30 · Dîner &lt;5 min&gt; &amp; co</b>\nRiz.");
  });

  it("/today : toute la journée, sans case ; après un imprévu, la consigne en cours ou la suivante", () => {
    const { db } = setup();
    muscu(db);
    const day = loadSteps(db, TODAY, at("07:00"));
    const msg = dayStepsMessage(day, "Bureau");
    expect(msg.text).toContain("📋 <b>Ta journée</b> · mar. 8/12\nBureau");
    expect(msg.text.match(/<b>\d+ h/g)).toHaveLength(day.steps.length);
    expect(buttons(msg)).toEqual([`surprise:${TODAY}`]);
    expect(thenNextLines(day, "10:00")[1]).toBe("<b>Ensuite · 11 h 35 · Bois ton shaker avant ta séance</b>");
    expect(thenNextLines(day, "13:05")[1]).toBe("<b>Maintenant · 13 h · Déjeuner</b>");
  });

  it("« Un imprévu ? » : une ligne par situation, selon la journée", () => {
    const { db } = setup();
    const id = muscu(db);
    const c = loadContext(db, TODAY, at("10:00"));
    const input = (time: string) => [c.plan, c.tomorrowPlan, at(time), {}] as const;
    const rows = (m: OutgoingMessage) => m.keyboard!.inline_keyboard.flat();
    // D'abord de quoi il s'agit : quatre lignes au plus.
    expect(rows(surpriseMessage(...input("10:00"))).map((b) => [b.text, b.callback_data])).toEqual([
      ["Ma séance", `sgroup:0:${TODAY}`], ["Mon repas", `sgroup:1:${TODAY}`], ["Ma forme", `sgroup:3:${TODAY}`], ["Mon lieu de travail", `sgroup:4:${TODAY}`],
    ]);
    const session = surpriseGroupMessage("Ma séance", ...input("10:00"));
    expect(rows(session).map((b) => b.callback_data)).toEqual([`zap:${id}`, `spick:move:${id}:${TODAY}`, `surprise:${TODAY}`]);
    expect(rows(session)[0]!.text).toBe("Séance annulée : Musculation, 12 h 15");
    expect(rows(surpriseGroupMessage("Mon lieu de travail", ...input("10:00"))).map((b) => b.callback_data)).toEqual([`office:tt:${TODAY}`, `commute:voiture:${TODAY}`, `office:conges:${TODAY}`, `office:deplacement:${TODAY}`, `surprise:${TODAY}`]);
    // L'heure, quatre par ligne.
    const pick = surprisePickMessage(surpriseChoices(...input("10:00")).find((x) => x.id === `move:${id}`)!, TODAY);
    expect(pick.text).toBe("<b>Séance à une autre heure : Musculation</b>\nÀ quelle heure ?");
    expect(pick.keyboard!.inline_keyboard[0]!.map((b) => [b.text, b.callback_data])[1]).toEqual(["12 h", `move:${id}:1200:${TODAY}`]);
    // Le week-end : ni bureau ni trajet, et pas de séance à annuler.
    const sat = loadContext(db, "2026-12-12", at("10:00", "2026-12-12"));
    expect(rows(surpriseMessage(sat.plan, sat.tomorrowPlan, at("10:00", "2026-12-12"), {})).map((b) => b.text)).toEqual(["Mon repas", "Ma forme"]);
  });

  it("resto en famille : pas de carte de 17 h 30 ; finalement à la maison, elle part", async () => {
    const { db, outbox, notifier } = setup();
    await answerSurprise(db, notifier, at("16:00"), "out:famille");
    expect(await runNotifications(db, notifier, at("17:30"))).not.toContain("conjoint_evening");
    await answerSurprise(db, notifier, at("17:40"), "out:non");
    outbox.length = 0;
    expect(await runNotifications(db, notifier, at("17:41"))).toContain("conjoint_evening");
    expect(outbox.find((o) => o.chatId === "222")!.msg.text).toContain("Dîner de ce soir");
  });

  it("/sos : les 3 fiches dans l'ordre placard, batch express, bureau", () => {
    const { db } = setup();
    const text = sosMessage(listSosRecipes(db)).text;
    expect(text.indexOf("Kit placard")).toBeLessThan(text.indexOf("Batch express"));
    expect(text.indexOf("Batch express")).toBeLessThan(text.indexOf("Secours bureau"));
  });
});

describe("carte du conjoint : qui finit le dîner", () => {
  it("soir de bureau : c'est lui, à l'heure dite, avec les étapes ; à la maison, il n'a rien à faire", async () => {
    const { buildConjointCard } = await import("@/domain/conjoint");
    const { computeDayPlan } = await import("@/domain/dayPlan");
    const { planInput } = await import("@/domain/fixtures.test-utils");
    const plat = {
      title: "Poulet sauce tomate", reheat_steps: null, crudites: false, cooked_veg_swap: null, storage: null, batch_cooking: false, steps_md: "1. Réchauffer la sauce.",
      prep_active_min: 10, temps_cuisson_autonome_min: 0, lego: { starch_options: ["riz_basmati" as const], instructions: "" }, ingredients: [{ name: "poulet rôti", quantity: 380, unit: "g" as const, store: "ferme_collonges" as const, scope: "famille" as const, pantry: false, base: "b" }],
    };
    const text = (office: boolean) => {
      const plan = computeDayPlan(planInput({ office: { yesterday: false, today: office, tomorrow: false } }));
      return conjointMessage(buildConjointCard({ plan, dinner: plat, tomorrow: {} }), plan.date).text;
    };
    expect(text(true)).toContain("🍳 À 19 h 20, finis le dîner : 10 min, avec les boîtes du batch.\nIl te faut : 380 g de poulet rôti.\nRéchauffer la sauce.");
    expect(text(false)).toContain("🍳 L'Athlète s'occupe du dîner (10 min) : rien à faire.");
    expect(text(false)).not.toContain("Réchauffer la sauce");
  });
});
