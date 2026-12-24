import { describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { workouts } from "../db/schema";
import { setSetting } from "../db/settings";
import { DEFAULT_SEASON } from "@/domain/season";
import { goalFor, loadDayPlan } from "../plan";
import type { OutgoingMessage } from "../telegram/format";
import type { Notifier } from "../telegram/notifier";
import { runNotifications } from "../telegram/runner";
import { logMeal, setMovementStatus, zapWorkout } from "./day";
import { generateWeek } from "./menu";
import { DEFAULT_REWARDS } from "@/domain/motivation";
import { saveMeasure } from "./body";
import { earnedRewards, loadLaunch, loadMotivation, mantraFor, motivationLines, toggleLaunchCheck } from "./motivation";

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
    expect(loadMotivation(db, now).meals).toMatchObject({ current: 2, todayDone: false });
    // Lundi 7 : 1 jour de sport cette semaine (dimanche 6 compte pour la semaine d'avant).
    expect(loadMotivation(db, now).sport).toMatchObject({ todayDone: false, week: { done: 1, target: 4 } });

    // Aujourd'hui : 3 prises suivies + 1 Hors-plan → la journée ne compte pas (encore), la série tient.
    for (const s of ["petit_dejeuner", "dejeuner", "collation"] as const) logMeal(db, TODAY, s, "valide", now);
    logMeal(db, TODAY, "diner", "hors_plan", now);
    expect(loadMotivation(db, now).meals).toMatchObject({ current: 2, todayDone: false });
    logMeal(db, TODAY, "diner", "valide", now);
    expect(loadMotivation(db, now).meals).toMatchObject({ current: 3, todayDone: true, milestone: 3 });
    // Les félicitations ne sont plus glissées dans les messages : elles partent à part, une fois la série complétée.
    expect(motivationLines(db, loadDayPlan(db, TODAY, now), now, "soir").some((l) => l.startsWith("🏅"))).toBe(false);
  });

  it("course à pied prévue mais pas faite : la journée de sport n'est pas comptée (constat : série à 2 sans rien faire)", () => {
    const { db } = setup();
    for (const offset of [-2, -1]) {
      const d = addDays(TODAY, offset);
      db.insert(workouts).values({ eventId: `p${offset}`, date: d, startTime: "18:00", title: "Footing", discipline: "run", durationMin: 45, tssPlanned: 40, status: "planned" }).run();
    }
    expect(loadMotivation(db, at("09:00")).sport.week.done).toBe(0);
    // Réalisées : le jour compte.
    db.update(workouts).set({ status: "completed" }).run();
    expect(loadMotivation(db, at("09:00")).sport.week.done).toBe(1);
  });

  const session = (db: ReturnType<typeof setup>["db"], id: string, date: string, status: "planned" | "completed") =>
    db.insert(workouts).values({ eventId: id, date, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 40, status }).run();

  it("une séance ou le mouvement suffit ; ni séance prévue, ni vélotaf ; sans effet sur la série « Repas »", () => {
    const { db } = setup();
    const SUN = "2026-12-13";
    session(db, "a", "2026-12-07", "completed"); // séance sans mouvement
    setMovementStatus(db, "2026-12-08", "done"); // mouvement sans séance
    session(db, "b", "2026-12-09", "planned");
    db.insert(workouts).values({ eventId: "v", date: "2026-12-10", startTime: "08:00", title: "Vélotaf", discipline: "ride", durationMin: 25, tssPlanned: 10, status: "completed" }).run();
    const m = loadMotivation(db, at("21:00", SUN));
    expect(m.sport.week).toEqual({ done: 2, target: 4, reached: false });
    expect(m.meals.current).toBe(0);
    expect(m.freeMeals).toBeNull();
  });

  it("objectifs de la semaine : journées à 4 prises et pesées, du lundi à aujourd'hui, réglables", () => {
    const { db } = setup();
    const weigh = (date: string, weightKg: number) => expect(saveMeasure(db, { date, weightKg, waistCm: null, hipsCm: null })).toEqual({ ok: true });
    weigh(addDays(TODAY, -2), 74); // dimanche : semaine d'avant
    weigh(addDays(TODAY, -1), 74.2);
    for (const s of MAIN) logMeal(db, addDays(TODAY, -1), s, "valide", at("21:00", addDays(TODAY, -1)));
    expect(loadMotivation(db, at("21:00")).week.map((g) => [g.id, g.done, g.target])).toEqual([["completeDays", 1, 5], ["weighIns", 1, 3]]);
    setSetting(db, "week_targets", { completeDays: 1, weighIns: 4 });
    expect(loadMotivation(db, at("21:00")).week.map((g) => g.reached)).toEqual([true, false]);
  });
});

describe("plan de saison : repas libres et lancement", () => {
  const eat = (db: ReturnType<typeof setup>["db"], d: string, other?: "normal" | "copieux") => {
    for (const s of MAIN) logMeal(db, d, s, s === "diner" && other ? "hors_plan" : "valide", at("21:00", d), other);
  };

  it("repas libres : la journée compte ; un copieux par semaine ; au-delà, l'écart est seulement noté", () => {
    const { db } = setup();
    eat(db, "2027-01-18", "copieux");
    eat(db, "2027-01-19", "copieux"); // deuxième copieux : jour pardonné
    eat(db, "2027-01-20", "normal");
    let m = loadMotivation(db, at("21:30", "2027-01-20"));
    expect(m.meals).toMatchObject({ current: 2, jokerDate: "2027-01-19", todayDone: true });
    expect(m.freeMeals).toEqual({ used: 2, allowed: 2, copieuxUsed: true });
    expect(m.offPlanToday).toBe(false);
    eat(db, "2027-01-21", "normal");
    m = loadMotivation(db, at("21:30", "2027-01-21"));
    expect(m.offPlanToday).toBe(true);
    // Le compteur repart le lundi.
    expect(loadMotivation(db, at("08:00", "2027-01-25")).freeMeals).toEqual({ used: 0, allowed: 2, copieuxUsed: false });
  });

  it("lancement : règles à cocher, 1 repas libre, bilan dès le 7ᵉ jour et gardé une semaine", () => {
    const { db } = setup();
    expect(loadLaunch(db, "2027-01-03")).toBeNull();
    expect(toggleLaunchCheck(db, "2027-01-03", "bouger")).toBe(false);
    eat(db, "2027-01-04", "copieux");
    toggleLaunchCheck(db, "2027-01-04", "sans_alcool");
    toggleLaunchCheck(db, "2027-01-04", "bouger");
    expect(loadLaunch(db, "2027-01-04")).toEqual({ day: 1, complete: true, checks: ["sans_alcool", "bouger"], review: [] });
    toggleLaunchCheck(db, "2027-01-04", "sans_alcool");
    expect(loadLaunch(db, "2027-01-04")!.checks).toEqual(["bouger"]);
    expect(loadMotivation(db, at("21:00", "2027-01-04")).freeMeals).toEqual({ used: 1, allowed: 1, copieuxUsed: true });
    for (let i = 0; i < 7; i++) saveMeasure(db, { date: addDays("2027-01-04", i), weightKg: 82 - i * 0.2, waistCm: null, hipsCm: null });
    expect(loadLaunch(db, "2027-01-10")).toMatchObject({ day: 7, review: ["Journées à 4 prises : 1 sur 7", "Jours où tu as bougé : 1 sur 7", "Poids moyen : −0,8 kg, dont une bonne part d'eau"] });
    expect(loadLaunch(db, "2027-01-20")).toMatchObject({ day: null });
    expect(loadLaunch(db, "2027-01-20")!.review[0]).toBe("Journées à 4 prises : 1 sur 14");
    expect(loadLaunch(db, "2027-01-25")).toBeNull();
  });

  it("déficit : un cran dès le lancement, plus aucun après le 25 avril, reprise le 7 juin", () => {
    const { db } = setup();
    const goal = (d: string) => loadDayPlan(db, d, at("05:00", d));
    const off = (d: string) => goal(d).targets.energy.goal.reasons.includes("saison");
    expect(goalFor(db, "2027-01-03", at("05:00", "2027-01-03")).deficitSteps).toBe(0);
    expect(goalFor(db, "2027-01-04", at("05:00", "2027-01-04")).deficitSteps).toBe(1);
    expect(["2027-04-25", "2027-04-26", "2027-05-22", "2027-06-06", "2027-06-07"].map(off)).toEqual([false, true, true, true, false]);
    expect(goal("2027-04-26").targets.energy.deficitKcal).toEqual([0, 0]);
    setSetting(db, "season_plan", { ...DEFAULT_SEASON, enabled: false });
    expect(off("2027-05-10")).toBe(false);
    expect(goalFor(db, "2027-01-04", at("05:00", "2027-01-04")).deficitSteps).toBe(0);
  });
});

describe("retour après un jour manqué", () => {
  const complete = (db: ReturnType<typeof setup>["db"], d: string) => {
    for (const s of MAIN) logMeal(db, d, s, "valide", at("21:00", d));
    setMovementStatus(db, d, "done");
  };
  const comebacks = (outbox: { chatId: string; msg: OutgoingMessage }[]) => outbox.filter((o) => o.msg.text.includes("Bravo pour le retour"));

  it("un seul message, à l'Athlète, une fois la journée complète", async () => {
    const { db, outbox, notifier } = setup();
    complete(db, addDays(TODAY, -5));
    await runNotifications(db, notifier, at("20:55"));
    expect(comebacks(outbox)).toHaveLength(0);
    complete(db, TODAY);
    await runNotifications(db, notifier, at("21:00"));
    await runNotifications(db, notifier, at("21:01"));
    expect(comebacks(outbox).map((o) => o.chatId)).toEqual(["111"]);
    expect(loadMotivation(db, at("21:01")).comeback).toBe(true);
  });

  it("pas en plus d'une félicitation de série le même jour", async () => {
    const { db, outbox, notifier } = setup();
    // Deux journées complètes, hier manqué (joker), aujourd'hui complète : palier de 3 jours.
    for (const o of [-3, -2, 0]) complete(db, addDays(TODAY, o));
    await runNotifications(db, notifier, at("21:00"));
    await runNotifications(db, notifier, at("21:01"));
    expect(outbox.filter((o) => o.msg.text.includes("Série complétée"))).toHaveLength(1);
    expect(comebacks(outbox)).toHaveLength(0);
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
    expect(brief).toContain(`🎁 Tes 4 prises aujourd'hui = ${DEFAULT_REWARDS[0]!.reward}`);
    // Le calcul complet de l'enjeu est derrière « Détail ».
    expect(motivationLines(db, loadDayPlan(db, TODAY, at("06:15")), at("06:15"), "matin").join("\n")).toContain("(4 prises à valider) = série de 3 jours complétée → 🎁 ");
    expect(brief).not.toContain("🏅");
    expect(loadMotivation(db, at("06:15")).stake).toMatchObject({ reach: 3, todayDone: false, today: DEFAULT_REWARDS[0] });
  });

  it("rien tant que la journée n'est pas complète ; puis un seul message avec le plaisir gagné, noté pour le tableau de bord", async () => {
    const { db, outbox, notifier } = setup();
    twoCompleteDays(db);
    const congrats = () => outbox.filter((o) => o.msg.text.includes("Série complétée — Repas"));
    for (const s of ["petit_dejeuner", "dejeuner", "collation"] as const) logMeal(db, TODAY, s, "valide", at("16:40"));
    setMovementStatus(db, TODAY, "done");
    await runNotifications(db, notifier, at("16:45"));
    expect(congrats()).toHaveLength(0);
    expect(earnedRewards(db, TODAY)).toEqual([]);

    logMeal(db, TODAY, "diner", "valide", at("20:00"));
    await runNotifications(db, notifier, at("20:01"));
    expect(congrats()).toHaveLength(1);
    const text = congrats()[0]!.msg.text;
    expect(congrats()[0]!.chatId).toBe("111");
    expect(text).toContain("🏅 <b>Série complétée — Repas : 3 jours !</b>");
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
