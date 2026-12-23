import { describe, expect, it } from "vitest";
import {
  congratulation, DEFAULT_REWARDS, formatRewards, intakeReminders, intakeRemindersToSend, isComeback, isSessionIntake, MANTRAS, mantraThemes, mealStreak,
  nextReward, parseCustomMantras, parseRewards, pickMantra, remainingToday, remindersToSend, rewardAt, sessionReminders, sportBreak, sportMissing, sportStreak, stakeFor, stakeLines,
  sessionPointLine, type SportDay, type StreakDay,
} from "./motivation";
import { computeDayPlan } from "./dayPlan";
import { planInput } from "./fixtures.test-utils";
import { addDays } from "./time";
import { evaluateSessions } from "./sessions";
import { wo } from "./fixtures.test-utils";

const OFFICE = { isOfficeDay: true, hasSession: true };
const HOME = { isOfficeDay: false, hasSession: false };

describe("mantras", () => {
  it("liste fournie : chaque thème est servi, textes uniques, le mantra de l'Athlète y figure", () => {
    for (const t of ["travail", "seance", "poids", "nutrition", "recuperation", "ironman"] as const)
      expect(MANTRAS.filter((m) => m.theme === t).length).toBeGreaterThanOrEqual(4);
    expect(new Set(MANTRAS.map((m) => m.text)).size).toBe(MANTRAS.length);
    expect(MANTRAS.some((m) => m.text === "Mon travail me permet de m'entraîner pour un Ironman.")).toBe(true);
  });

  it("thème « poids » : jamais de restriction alimentaire (priorité à la disponibilité énergétique)", () => {
    for (const m of MANTRAS.filter((x) => x.theme === "poids")) expect(m.text).not.toMatch(/manger moins|priv(e|é)-toi|sauter un repas|calories? en moins|régime/i);
  });

  it("déterministe : même date et même moment → même mantra ; deux jours de suite → mantras différents", () => {
    expect(pickMantra("2026-12-02", "matin", OFFICE)).toEqual(pickMantra("2026-12-02", "matin", OFFICE));
    for (let i = 0; i < 60; i++) {
      const d = addDays("2026-12-01", i);
      for (const moment of ["matin", "seance", "soir"] as const)
        expect(pickMantra(d, moment, OFFICE).text).not.toBe(pickMantra(addDays(d, 1), moment, OFFICE).text);
    }
  });

  it("le thème suit le contexte : boulot un jour de Bureau, séance / poids avant une séance, nutrition / récupération le soir", () => {
    expect(mantraThemes("matin", OFFICE)).toContain("travail");
    expect(mantraThemes("matin", HOME)).not.toContain("travail");
    expect(mantraThemes("seance", OFFICE)).toEqual(expect.arrayContaining(["seance", "poids"]));
    expect(mantraThemes("soir", OFFICE)).toEqual(["nutrition", "recuperation"]);
    const seen = new Set(Array.from({ length: 30 }, (_, i) => pickMantra(addDays("2026-12-01", i), "seance", OFFICE).theme));
    expect([...seen].sort()).toEqual(["poids", "seance", "travail"]);
  });

  it("mantras personnels : un jour sur deux le matin et avant les séances, jamais le soir", () => {
    const perso = ["Mon mantra à moi", "Un autre"];
    const picks = Array.from({ length: 8 }, (_, i) => pickMantra(addDays("2026-12-01", i), "matin", OFFICE, perso));
    expect(picks.filter((m) => m.theme === "perso")).toHaveLength(4);
    expect(new Set(picks.filter((m) => m.theme === "perso").map((m) => m.text)).size).toBe(2);
    for (let i = 0; i < 8; i++) expect(pickMantra(addDays("2026-12-01", i), "soir", OFFICE, perso).theme).not.toBe("perso");
  });

  it("saisie des mantras personnels : une ligne = un mantra, sans doublon ni ligne vide, bornée", () => {
    expect(parseCustomMantras("  Je   fonce \n\nJe fonce\nab\nMon boulot paie mon dossard\r\n")).toEqual(["Je fonce", "Mon boulot paie mon dossard"]);
    expect(parseCustomMantras(Array.from({ length: 60 }, (_, i) => `mantra ${i}`).join("\n"))).toHaveLength(40);
    expect(parseCustomMantras("x".repeat(500))[0]).toHaveLength(200);
  });
});

const TODAY = "2026-12-10"; // jeudi : la semaine en cours commence à -3 (lundi 7 décembre)
const day = (offset: number, mealsOnPlan = 4): StreakDay => ({ date: addDays(TODAY, offset), mealsOnPlan });
const meals = (...days: StreakDay[]) => mealStreak(days, TODAY);

describe("série « Repas » (4 prises validées)", () => {
  it("joker : le premier jour manqué de la semaine ne compte pas mais ne casse rien, le deuxième remet à zéro", () => {
    expect(meals(day(-4, 2), day(-3), day(-2), day(-1), day(0))).toMatchObject({ current: 4, best: 4, todayDone: true, jokerDate: null });
    expect(meals(day(-3), day(-2), day(-1, 3), day(0))).toMatchObject({ current: 3, best: 3, jokerDate: addDays(TODAY, -1) });
    expect(meals(day(-3), day(-2, 3), day(-1, 3), day(0))).toMatchObject({ current: 1, best: 1, jokerDate: null });
  });

  it("joker : un nouveau chaque lundi ; pas annoncé quand il n'y avait pas de série à protéger", () => {
    // Dimanche manqué (semaine d'avant), puis mardi manqué : deux semaines, deux jokers.
    expect(meals(day(-6), day(-5), day(-4, 3), day(-3), day(-2, 3), day(-1), day(0))).toMatchObject({ current: 5, jokerDate: addDays(TODAY, -2) });
    expect(meals(day(-3, 3), day(-2), day(-1), day(0))).toMatchObject({ current: 3, jokerDate: null });
  });

  it("aujourd'hui ne casse jamais la série tant que la journée n'est pas finie", () => {
    expect(meals(day(-2), day(-1), day(0, 1))).toMatchObject({ current: 2, todayDone: false, milestone: null });
    // Même quand le joker de la semaine est déjà utilisé.
    expect(meals(day(-3), day(-2), day(-1, 0), day(0, 0))).toMatchObject({ current: 2 });
  });

  it("paliers : signalés seulement le jour où la série est complétée, jamais avant ni le lendemain", () => {
    expect(meals(day(-2), day(-1), day(0)).milestone).toBe(3);
    expect(meals(day(-2), day(-1), day(0, 3)).milestone).toBeNull();
    expect(congratulation(meals(day(-2), day(-1), day(0, 3)), DEFAULT_REWARDS)).toBeNull();
    expect(meals(day(-3), day(-2), day(-1), day(0, 0)).milestone).toBeNull();
    expect(meals(day(-3), day(-2), day(-1), day(0)).milestone).toBeNull();
  });

  it("retour : 4 prises le lendemain d'un jour manqué seulement", () => {
    expect(isComeback([day(-2), day(-1, 3), day(0)], TODAY)).toBe(true);
    expect(isComeback([day(-2), day(-1, 3), day(0, 3)], TODAY)).toBe(false);
    expect(isComeback([day(-2), day(-1), day(0)], TODAY)).toBe(false);
    expect(isComeback([day(-1, 3), day(0)], TODAY)).toBe(false); // toute première journée réussie
  });
});

describe("série « Sport » (à part)", () => {
  const sport = (offset: number, p: Partial<SportDay> = {}): SportDay => ({ date: addDays(TODAY, offset), sessionsPlanned: 1, sessionsDone: 1, movementDone: true, ...p });

  it("séances prévues faites et mouvement ; un jour sans séance compte avec le mouvement ; joker comme les repas", () => {
    const days = [sport(-3, { sessionsPlanned: 0, sessionsDone: 0 }), sport(-2), sport(-1, { movementDone: false }), sport(0)];
    expect(sportStreak(days, TODAY)).toMatchObject({ current: 3, milestone: 3, jokerDate: addDays(TODAY, -1), openEnded: true });
    const twice = [sport(-3), sport(-2, { sessionsPlanned: 2 }), sport(-1, { movementDone: false }), sport(0)];
    expect(sportStreak(twice, TODAY)).toMatchObject({ current: 1, openEnded: false });
  });

  it("repos justifié (récupération basse) : la séance pas faite ne casse rien et n'utilise pas le joker", () => {
    expect(sportStreak([sport(-2), sport(-1, { sessionsDone: 0, restJustified: true }), sport(0)], TODAY)).toMatchObject({ current: 3, jokerDate: null });
  });
});

describe("série « Sport » expliquée", () => {
  const sport = (offset: number, p: Partial<SportDay> = {}): SportDay => ({ date: addDays(TODAY, offset), sessionsPlanned: 1, sessionsDone: 1, movementDone: true, ...p });

  it("dit ce qui manque à la journée", () => {
    expect(sportMissing(sport(0))).toEqual([]);
    expect(sportMissing(sport(0, { sessionsDone: 0 }))).toEqual(["1 séance"]);
    expect(sportMissing(sport(0, { sessionsPlanned: 3, movementDone: false }))).toEqual(["2 séances", "le mouvement du jour"]);
    expect(sportMissing(sport(0, { sessionsDone: 0, sessionsSkipped: 1 }))).toEqual(["1 séance zappée"]);
    expect(sportMissing(sport(0, { sessionsDone: 0, restJustified: true, movementDone: false }))).toEqual(["le mouvement du jour"]);
    expect(sportMissing(sport(0, { sessionsDone: 0, off: true }))).toEqual([]);
  });

  it("série à zéro : les deux derniers jours manqués ; rien tant qu'elle court", () => {
    const missed = [sport(-3), sport(-2, { movementDone: false }), sport(-1, { sessionsDone: 0 }), sport(0, { sessionsDone: 0 })];
    expect(sportBreak(missed, TODAY)).toEqual([
      { date: addDays(TODAY, -2), missing: ["le mouvement du jour"] },
      { date: addDays(TODAY, -1), missing: ["1 séance"] },
    ]);
    expect(sportBreak([sport(-2), sport(-1, { movementDone: false }), sport(0)], TODAY)).toEqual([]);
  });
});

describe("jokers gagnés au sport", () => {
  // Semaine du lundi 21 décembre (début des points) ; aujourd'hui : dimanche 27.
  const SUN = "2026-12-27";
  const week = (missed: number[]) => Array.from({ length: 14 }, (_, i) => ({ date: addDays("2026-12-14", i), mealsOnPlan: missed.includes(i - 7) ? 2 : 4 }));
  const at = (...offsets: number[]) => offsets.map((o) => addDays("2026-12-21", o));
  const run = (missed: number[], sessions: string[]) => mealStreak(week(missed), SUN, DEFAULT_REWARDS, sessions);

  it("3 séances faites = 1 joker, qui couvre le 2e jour manqué de la semaine", () => {
    expect(run([1, 4], at(0, 2, 3))).toMatchObject({ current: 12, jokerDate: at(1)[0], earned: { available: 0, points: 0, usedOn: at(4) } });
    // Deux séances seulement : pas de joker en plus, la série repart et les points restent.
    expect(run([1, 4], at(0, 2))).toMatchObject({ current: 2, earned: { available: 0, points: 2, usedOn: [] } });
    // Une séance faite après le jour manqué ne le rattrape pas.
    expect(run([1, 4], at(0, 2, 5))).toMatchObject({ current: 2, earned: { available: 1 } });
  });

  it("le joker de la semaine sert d'abord ; 2 jokers en réserve au plus ; rien avant le 21 décembre", () => {
    expect(run([5], at(0, 1, 2))).toMatchObject({ jokerDate: at(5)[0], earned: { available: 1, usedOn: [] } });
    expect(run([], at(0, 0, 1, 1, 2, 2, 3, 3)).earned).toEqual({ available: 2, points: 0, usedOn: [] });
    expect(run([], at(-3, -2, -1)).earned).toEqual({ available: 0, points: 0, usedOn: [] });
  });

  it("annonce avant une séance", () => {
    expect(sessionPointLine({ available: 0, points: 0, usedOn: [] })).toBe("🃏 Séance faite = 1 point (1/3 vers un joker)");
    expect(sessionPointLine({ available: 1, points: 2, usedOn: [] })).toBe("🃏 Séance faite = 1 joker gagné");
    expect(sessionPointLine({ available: 2, points: 0, usedOn: [] })).toBeNull();
  });
});

describe("plaisirs à gagner (série « Repas »)", () => {
  it("plaisirs par défaut : goûts et exclusions de l'Athlète, paliers 3 / 5 / 7 / 10 / 14 / 21 / 30, puis tous les 30 jours", () => {
    expect(DEFAULT_REWARDS.map((r) => r.at)).toEqual([3, 5, 7, 10, 14, 21, 30]);
    for (const r of DEFAULT_REWARDS) expect(r.reward).not.toMatch(/poisson|saumon|veau|agneau|mouton|gâteau|dessert|chocolat|pizza|burger|glace|apéro|vin\b|massage|spa\b|manucure|tenue|shopping/i);
    expect(rewardAt(DEFAULT_REWARDS, 7)?.reward).toBe(DEFAULT_REWARDS[2]!.reward);
    expect(rewardAt(DEFAULT_REWARDS, 8)).toBeNull();
    expect(rewardAt(DEFAULT_REWARDS, 60)).toEqual({ at: 60, reward: DEFAULT_REWARDS[6]!.reward });
    expect(nextReward(DEFAULT_REWARDS, 7)?.at).toBe(10);
    expect(nextReward(DEFAULT_REWARDS, 30)?.at).toBe(60);
  });

  it("saisie des plaisirs : « jours : plaisir », triés, doublon = dernier gagne, lignes invalides ignorées", () => {
    const parsed = parseRewards("7 : Soirée film\n3 jours - Bain chaud\nn'importe quoi\n0 : rien\n7 : Soirée série\n400 : trop loin");
    expect(parsed).toEqual([{ at: 3, reward: "Bain chaud" }, { at: 7, reward: "Soirée série" }]);
    expect(parseRewards(formatRewards(DEFAULT_REWARDS))).toEqual(DEFAULT_REWARDS);
  });

  it("palier gagné le jour où les 4 prises font atteindre 7 jours, avec le prochain plaisir", () => {
    const week = [-6, -5, -4, -3, -2, -1].map((o) => day(o));
    expect(meals(...week, day(0, 3))).toMatchObject({ current: 6, milestone: null, todayDone: false });
    const done = meals(...week, day(0));
    expect(done).toMatchObject({ current: 7, milestone: 7 });
    expect(congratulation(done, DEFAULT_REWARDS)).toEqual({ title: "Repas : 7 jours !", reward: DEFAULT_REWARDS[2]!.reward, next: DEFAULT_REWARDS[3] });
    // Paliers personnalisés.
    expect(mealStreak([day(-1), day(0)], TODAY, [{ at: 2, reward: "Sieste" }]).milestone).toBe(2);
  });

  it("enjeu du jour : « si je fais bien ma journée, je complète la série et je gagne X »", () => {
    const week = [-6, -5, -4, -3, -2, -1].map((o) => day(o));
    const today = day(0, 1);
    const stake = stakeFor(meals(...week, today), DEFAULT_REWARDS);
    expect(stake).toMatchObject({ reach: 7, todayDone: false, today: DEFAULT_REWARDS[2], next: { at: 10, inDays: 4 } });
    expect(stakeLines(stake, remainingToday(today))).toEqual([
      `🎯 Tes 4 prises aujourd'hui (3 prises à valider) = série de 7 jours complétée → 🎁 ${DEFAULT_REWARDS[2]!.reward}`,
    ]);
    // Pas de palier aujourd'hui : on annonce le prochain plaisir et la distance.
    const early = stakeFor(meals(day(-1), today), DEFAULT_REWARDS);
    expect(early).toMatchObject({ reach: 2, today: null, next: { at: 3, inDays: 2 } });
    expect(stakeLines(early, ["3 prises à valider"])).toEqual([
      "🎯 Tes 4 prises aujourd'hui (3 prises à valider) = 2 jours de série",
      `🎁 Encore 2 jours à 4 prises pour gagner : ${DEFAULT_REWARDS[0]!.reward}`,
    ]);
    // Journée déjà complète : plus rien à annoncer.
    expect(stakeLines(stakeFor(meals(...week, day(0)), DEFAULT_REWARDS), [])).toEqual([]);
  });
});

describe("rappels de séance", () => {
  const sessions = evaluateSessions([
    wo({ id: "a", title: "Natation seuils", discipline: "swim", startTime: "18:00", durationMin: 60 }),
    wo({ id: "b", title: "Renforcement", discipline: "strength", startTime: "06:30", durationMin: 45, status: "completed" }),
    wo({ id: "c", title: "Footing", discipline: "run", startTime: null, durationMin: 40, timingOverride: "midi" }),
    wo({ id: "d", title: "Sortie zappée", discipline: "ride", startTime: "20:00", durationMin: 60, status: "skipped" }),
  ], false);

  const LEADS = { prepMin: 60, goMin: 5 };

  it("1 h avant puis 5 min avant chaque séance encore à faire ; rien pour les séances réalisées ou zappées ; 0 = étape désactivée", () => {
    const r = sessionReminders({ sessions }, LEADS);
    expect(r.filter((x) => x.stage === "prep").map((x) => x.title).sort()).toEqual(["Footing", "Natation seuils"]);
    expect(r).toHaveLength(4);
    expect(r.find((x) => x.title === "Natation seuils" && x.stage === "prep")).toMatchObject({ due: "17:00", start: "18:00", timed: true });
    expect(r.find((x) => x.title === "Natation seuils" && x.stage === "go")).toMatchObject({ due: "17:55", start: "18:00" });
    expect(r.find((x) => x.title === "Footing")!.timed).toBe(false);
    expect(sessionReminders({ sessions }, { prepMin: 0, goMin: 0 })).toEqual([]);
    expect(sessionReminders({ sessions }, { prepMin: 60, goMin: 0 }).every((x) => x.stage === "prep")).toBe(true);
  });

  it("envoi : chaque étape une seule fois, jamais après le début ; en retard, seul le « départ » part", () => {
    const r = sessionReminders({ sessions }, LEADS).filter((x) => x.title === "Natation seuils");
    const at = (time: string, sent: string[] = []) => remindersToSend(r, TODAY, { date: TODAY, time }, new Set(sent)).map((x) => x.stage);
    expect([at("16:59"), at("17:00"), at("17:45"), at("18:00")]).toEqual([[], ["prep"], ["prep"], []]);
    expect(at("17:10", [r.find((x) => x.stage === "prep")!.id])).toEqual([]);
    expect(at("17:55", [r.find((x) => x.stage === "prep")!.id])).toEqual(["go"]);
    expect(at("17:57")).toEqual(["go"]); // serveur redémarré tard : pas de « dans 1 h » à 3 min du départ
    expect(at("17:57", r.map((x) => x.id))).toEqual([]);
    expect(remindersToSend(r, TODAY, { date: addDays(TODAY, 1), time: "17:10" }, new Set())).toEqual([]);
  });
});

describe("rappel « quoi manger » avant une prise liée à une séance", () => {
  const plan = computeDayPlan(planInput({
    office: { yesterday: false, today: true, tomorrow: false },
    workouts: {
      yesterday: [], tomorrow: [],
      today: [
        wo({ id: "m", title: "Renforcement", discipline: "strength", startTime: "06:30", durationMin: 45 }),
        wo({ id: "h", title: "Home-Trainer", discipline: "ride", startTime: "18:00", durationMin: 60 }),
      ],
    },
  }));

  it("concerne les prises d'effort et les repas liés à une séance, pas un repas ordinaire", () => {
    expect(isSessionIntake({ kind: "tampon", postEffort: false, lowFat: false, notes: [] })).toBe(true);
    expect(isSessionIntake({ kind: "shaker", postEffort: true, lowFat: false, notes: [] })).toBe(true);
    expect(isSessionIntake({ kind: "diner", postEffort: true, lowFat: false, notes: [] })).toBe(true);
    expect(isSessionIntake({ kind: "collation", postEffort: false, lowFat: false, notes: ["Avancée à 16:00 : avant « Home-Trainer »"] })).toBe(true);
    expect(isSessionIntake({ kind: "dejeuner", postEffort: false, lowFat: false, notes: [] })).toBe(false);
    const kinds = intakeReminders(plan, 15).map((r) => r.intake.kind);
    expect(kinds).toContain("tampon");
    expect(kinds).toContain("shaker");
    expect(intakeReminders(plan, 0)).toEqual([]);
  });

  it("15 min avant la prise, une seule fois, pas si elle est déjà validée ni une fois l'heure passée", () => {
    const r = intakeReminders(plan, 15).filter((x) => x.intake.kind === "tampon");
    const time = r[0]!.intake.time;
    const [h, m] = time.split(":").map(Number) as [number, number];
    const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    const t = h * 60 + m;
    const at = (min: number, sent: string[] = [], logged: string[] = []) =>
      intakeRemindersToSend(r, TODAY, { date: TODAY, time: hhmm(min) }, new Set(sent), new Set(logged)).length;
    expect(r[0]!.due).toBe(hhmm(t - 15));
    expect([at(t - 16), at(t - 15), at(t), at(t + 1)]).toEqual([0, 1, 1, 0]);
    expect(at(t - 10, ["tampon"])).toBe(0);
    expect(at(t - 10, [], ["tampon"])).toBe(0);
  });
});
