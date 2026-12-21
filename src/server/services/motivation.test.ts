import { describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import type { OutgoingMessage } from "../telegram/format";
import type { Notifier } from "../telegram/notifier";
import { runNotifications } from "../telegram/runner";
import { logMeal, setMovementStatus, zapWorkout } from "./day";
import { generateWeek } from "./menu";
import { DEFAULT_REWARDS } from "@/domain/motivation";
import { earnedRewards, loadMotivation, loadStreaks, mantraFor, motivationLines } from "./motivation";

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
const MAIN = ["petit_dejeuner", "dejeuner", "collation", "diner"] as const;

describe("séries de réussites depuis la base", () => {
  it("4 prises validées, séances réalisées et mouvement fait allongent les séries ; un Hors-plan ne compte pas", () => {
    const { db } = setup();
    for (const offset of [-2, -1]) {
      const d = addDays(TODAY, offset);
      for (const s of MAIN) logMeal(db, d, s, "valide", at("21:00", d));
      setMovementStatus(db, d, "done");
      db.insert(workouts).values({ eventId: `e${offset}`, date: d, startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40, status: "completed" }).run();
    }
    const now = at("09:00");
    const by = Object.fromEntries(loadStreaks(db, now).map((s) => [s.id, s]));
    expect(by.prises).toMatchObject({ current: 2, todayDone: false });
    expect(by.seances).toMatchObject({ current: 2, unit: "séance" });
    expect(by.mouvement!.current).toBeGreaterThanOrEqual(2);

    // Aujourd'hui : 3 prises suivies + 1 Hors-plan → la journée ne compte pas (encore), la série tient.
    for (const s of ["petit_dejeuner", "dejeuner", "collation"] as const) logMeal(db, TODAY, s, "valide", now);
    logMeal(db, TODAY, "diner", "hors_plan", now);
    expect(loadStreaks(db, now).find((s) => s.id === "prises")).toMatchObject({ current: 2, todayDone: false });
    logMeal(db, TODAY, "diner", "valide", now);
    expect(loadStreaks(db, now).find((s) => s.id === "prises")).toMatchObject({ current: 3, todayDone: true, milestone: 3 });
    // Les félicitations ne sont plus glissées dans les messages : elles partent à part, une fois la série complétée.
    expect(motivationLines(db, loadDayPlan(db, TODAY, now), now, "soir").some((l) => l.startsWith("🏅"))).toBe(false);
  });

  it("course à pied prévue mais pas faite : le mouvement du jour n'est pas compté (constat : série à 2 sans rien faire)", () => {
    const { db } = setup();
    for (const offset of [-2, -1]) {
      const d = addDays(TODAY, offset);
      db.insert(workouts).values({ eventId: `p${offset}`, date: d, startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40, status: "planned" }).run();
    }
    expect(loadStreaks(db, at("09:00")).find((s) => s.id === "mouvement")!.current).toBe(0);
    // Réalisée la veille : le footing couvre le mouvement, la série reprend.
    db.insert(workouts).values({ eventId: null, date: addDays(TODAY, -1), startTime: "18:05", title: "Course à pied", discipline: "run", durationMin: 42, tssPlanned: null, status: "completed" }).run();
    expect(loadStreaks(db, at("09:00")).find((s) => s.id === "mouvement")!.current).toBe(1);
  });

  it("séance prévue hier et pas faite : la série de séances repart de zéro", () => {
    const { db } = setup();
    db.insert(workouts).values({ eventId: "a", date: addDays(TODAY, -2), startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 40, status: "completed" }).run();
    db.insert(workouts).values({ eventId: "b", date: addDays(TODAY, -1), startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40 }).run();
    expect(loadStreaks(db, at("09:00")).find((s) => s.id === "seances")!.current).toBe(0);
  });
});

describe("mantras", () => {
  it("jour de Bureau : mantra boulot ou Ironman le matin ; désactivable ; mantras personnels pris en compte", () => {
    const { db } = setup();
    const plan = loadDayPlan(db, TODAY, at("06:00"));
    expect(["travail", "ironman", "nutrition"]).toContain(mantraFor(db, plan, "matin")!.theme);
    setSetting(db, "custom_mantras", ["Mon boulot paie mon dossard"]);
    const picks = [0, 1].map((i) => mantraFor(db, loadDayPlan(db, addDays(TODAY, i), at("06:00")), "matin")!);
    expect(picks.filter((m) => m.theme === "perso").map((m) => m.text)).toEqual(["Mon boulot paie mon dossard"]);
    setSetting(db, "mantras_enabled", false);
    expect(mantraFor(db, plan, "matin")).toBeNull();
    expect(motivationLines(db, plan, at("06:00"), "matin").some((l) => l.startsWith("💬"))).toBe(false);
  });
});

describe("rappel de séance sur Telegram", () => {
  it("une heure avant, une seule fois, avec un mantra ; plus rien une fois la séance commencée", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(db, notifier, at("19:29"));
    const before = outbox.length;
    await runNotifications(db, notifier, at("19:30"));
    const reminders = () => outbox.filter((o) => o.msg.text.startsWith("⏰"));
    expect(outbox.length).toBe(before + 1);
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0]!.chatId).toBe("111");
    expect(reminders()[0]!.msg.text).toContain("<b>Dans 1 h : Natation seuils</b>");
    expect(reminders()[0]!.msg.text).toContain("20:30 · 1 h");
    expect(reminders()[0]!.msg.text).toContain("💬 « ");
    await runNotifications(db, notifier, at("19:45"));
    expect(reminders()).toHaveLength(1);
  });

  it("serveur redémarré après le début de la séance : pas de rappel ; délai à 0 : aucun rappel", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(db, notifier, at("20:31"));
    expect(outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
    const other = setup();
    setSetting(other.db, "session_reminder_min", 0);
    other.db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 }).run();
    await runNotifications(other.db, other.notifier, at("19:45"));
    expect(other.outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
  });

  it("séance réalisée ou zappée : pas de rappel", async () => {
    const { db, outbox, notifier } = setup();
    const id = db.insert(workouts).values({ eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation", discipline: "swim", durationMin: 60, tssPlanned: 55 }).returning().get().id;
    expect(zapWorkout(db, id, at("12:00"))).toEqual({ ok: true });
    db.insert(workouts).values({ activityId: "a2", date: TODAY, startTime: "20:40", title: "Footing", discipline: "run", durationMin: 30, tssPlanned: 30, status: "completed" }).run();
    await runNotifications(db, notifier, at("19:45"));
    expect(outbox.some((o) => o.msg.text.startsWith("⏰"))).toBe(false);
  });
});

/** Deux journées complètes passées (4 prises, mouvement, pas de séance). */
function twoCompleteDays(db: ReturnType<typeof setup>["db"]) {
  for (const offset of [-2, -1]) {
    const d = addDays(TODAY, offset);
    for (const s of MAIN) logMeal(db, d, s, "valide", at("21:00", d));
    setMovementStatus(db, d, "done");
  }
}

describe("plaisirs à gagner : annonce le matin, félicitations une fois la série complétée", () => {
  it("le brief du matin annonce l'enjeu : journée complète = série de 3 jours → plaisir", async () => {
    const { db, outbox, notifier } = setup();
    twoCompleteDays(db);
    await runNotifications(db, notifier, at("06:15"));
    const brief = outbox.find((o) => o.msg.text.includes("<b>À manger</b>"))!.msg.text;
    expect(brief).toContain(`🎁 Journée complète aujourd'hui = ${DEFAULT_REWARDS[0]!.reward}`);
    // Le calcul complet de l'enjeu est derrière « Détail ».
    expect(motivationLines(db, loadDayPlan(db, TODAY, at("06:15")), at("06:15"), "matin").join("\n")).toContain("(4 prises à valider, le mouvement du jour) = série de 3 jours complétée → 🎁 ");
    expect(brief).not.toContain("🏅");
    expect(loadMotivation(db, at("06:15")).stake).toMatchObject({ reach: 3, todayDone: false, today: DEFAULT_REWARDS[0] });
  });

  it("rien tant que la journée n'est pas complète ; puis un seul message avec le plaisir gagné, noté pour le tableau de bord", async () => {
    const { db, outbox, notifier } = setup();
    twoCompleteDays(db);
    const congrats = () => outbox.filter((o) => o.msg.text.includes("Série complétée — Journées complètes"));
    for (const s of ["petit_dejeuner", "dejeuner", "collation"] as const) logMeal(db, TODAY, s, "valide", at("16:40"));
    setMovementStatus(db, TODAY, "done");
    await runNotifications(db, notifier, at("16:45"));
    expect(congrats()).toHaveLength(0);
    // Le mouvement atteint 3 jours, mais c'est le palier visé par la journée complète : pas de message à part.
    expect(outbox.filter((o) => o.msg.text.includes("Série complétée")).length).toBe(0);
    expect(earnedRewards(db, TODAY)).toEqual([]);

    logMeal(db, TODAY, "diner", "valide", at("20:00"));
    await runNotifications(db, notifier, at("20:01"));
    expect(congrats()).toHaveLength(1);
    const text = congrats()[0]!.msg.text;
    expect(congrats()[0]!.chatId).toBe("111");
    expect(text).toContain("🏅 <b>Série complétée — Journées complètes : 3 jours d'affilée !</b>");
    expect(text).toContain(`🎁 Tu as gagné : <b>${DEFAULT_REWARDS[0]!.reward}</b>`);
    expect(text).toContain("Prochain plaisir à 5 jours");
    expect(earnedRewards(db, TODAY)).toEqual([{ date: TODAY, at: 3, reward: DEFAULT_REWARDS[0]!.reward }]);
    await runNotifications(db, notifier, at("20:02"));
    expect(congrats()).toHaveLength(1);
  });

  it("plaisirs personnalisés dans Réglages", async () => {
    const { db } = setup();
    twoCompleteDays(db);
    setSetting(db, "streak_rewards", [{ at: 3, reward: "Sauna" }]);
    expect(loadMotivation(db, at("06:15")).stake.today).toEqual({ at: 3, reward: "Sauna" });
  });
});

describe("rappels autour d'une séance", () => {
  const session = { eventId: "s1", date: TODAY, startTime: "20:30", title: "Natation seuils", discipline: "swim", durationMin: 60, tssPlanned: 55 } as const;

  it("5 min avant : « c'est l'heure », une seule fois, après le rappel d'une heure", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ ...session }).run();
    await runNotifications(db, notifier, at("19:30"));
    await runNotifications(db, notifier, at("20:25"));
    await runNotifications(db, notifier, at("20:26"));
    const go = outbox.filter((o) => o.msg.text.startsWith("🚀"));
    expect(outbox.filter((o) => o.msg.text.startsWith("⏰"))).toHaveLength(1);
    expect(go).toHaveLength(1);
    expect(go[0]!.msg.text).toContain("<b>C'est l'heure : Natation seuils</b>");
    expect(go[0]!.msg.text).toContain("Départ dans 5 min");
  });

  it("15 min avant une prise liée à la séance : quoi manger ; pas de rappel si elle est déjà validée ; réglable à 0", async () => {
    const { db, outbox, notifier } = setup();
    db.insert(workouts).values({ ...session, eventId: "m1", startTime: "06:30", title: "Renforcement", discipline: "strength", durationMin: 45, tssPlanned: 0 }).run();
    const plan = loadDayPlan(db, TODAY, at("05:00"));
    const tampon = plan.intakes.find((i) => i.kind === "tampon")!;
    const [h, m] = tampon.time.split(":").map(Number) as [number, number];
    const before = (min: number) => { const t = h * 60 + m - min; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
    const food = () => outbox.filter((o) => o.msg.text.startsWith("🍽"));
    await runNotifications(db, notifier, at(before(16)));
    expect(food()).toHaveLength(0);
    await runNotifications(db, notifier, at(before(15)));
    await runNotifications(db, notifier, at(before(14)));
    expect(food()).toHaveLength(1);
    expect(food()[0]!.msg.text).toContain(`<b>${tampon.time} · Tampon avant la séance</b>`);
    expect(food()[0]!.msg.text).toContain("30 g de glucides");

    const other = setup();
    other.db.insert(workouts).values({ ...session, eventId: "m1", startTime: "06:30", title: "Renforcement", discipline: "strength", durationMin: 45, tssPlanned: 0 }).run();
    logMeal(other.db, TODAY, "tampon", "valide", at(before(20)));
    await runNotifications(other.db, other.notifier, at(before(10)));
    expect(other.outbox.some((o) => o.msg.text.startsWith("🍽"))).toBe(false);

    const off = setup();
    off.db.insert(workouts).values({ ...session, eventId: "m1", startTime: "06:30", title: "Renforcement", discipline: "strength", durationMin: 45, tssPlanned: 0 }).run();
    setSetting(off.db, "intake_reminder_min", 0);
    await runNotifications(off.db, off.notifier, at(before(10)));
    expect(off.outbox.some((o) => o.msg.text.startsWith("🍽"))).toBe(false);
  });
});

describe("Conjoint : seulement le plat à préparer et le retour tardif de l'Athlète", () => {
  it("toute une journée avec séance du soir : rappels, mantras et félicitations vont à l'Athlète ; le Conjoint ne reçoit que sa carte", async () => {
    const { db, outbox, notifier } = setup();
    // Série en cours (2 journées complètes) + séance du soir qui repousse le dîner.
    for (const offset of [-2, -1]) {
      const d = addDays(TODAY, offset);
      for (const s of MAIN) logMeal(db, d, s, "valide", at("21:00", d));
      setMovementStatus(db, d, "done");
    }
    db.insert(workouts).values({ eventId: "soir", date: TODAY, startTime: "18:45", title: "Natation seuils", discipline: "swim", durationMin: 75, tssPlanned: 60, status: "planned" }).run();
    for (const time of ["06:20", "12:00", "16:50", "17:35", "17:46", "18:05", "18:41", "19:00"]) await runNotifications(db, notifier, at(time));
    // Journée bouclée : félicitations (à l'Athlète seulement).
    db.update(workouts).set({ status: "completed" }).run();
    for (const s of MAIN) logMeal(db, TODAY, s, "valide", at("21:00"));
    setMovementStatus(db, TODAY, "done");
    await runNotifications(db, notifier, at("21:05"));

    const toAthlete = outbox.filter((o) => o.chatId === "111").map((o) => o.msg.text);
    const toConjoint = outbox.filter((o) => o.chatId === "222").map((o) => o.msg.text);
    expect(toAthlete.some((t) => t.includes("C'est l'heure"))).toBe(true);
    expect(toAthlete.some((t) => t.includes("🏅"))).toBe(true);
    // Conjoint : une seule carte, celle du dîner, avec le retour tardif.
    expect(toConjoint).toHaveLength(1);
    expect(toConjoint[0]).toContain("Dîner de ce soir");
    expect(toConjoint[0]).toContain("Rentre tard (");
    expect(toConjoint[0]).toContain("« Natation seuils »");
    for (const banned of ["C'est l'heure", "Dans 1 h", "🏅", "🎁", "🎯", "série", "Série", "mantra", "Ironman", "🚀", "⏰ Dans"]) expect(toConjoint[0], banned).not.toContain(banned);
  });
});
