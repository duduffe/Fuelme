import { describe, expect, it } from "vitest";
import {
  computeStreaks, congratulation, congratulationsDue, DEFAULT_REWARDS, formatRewards, intakeReminders, intakeRemindersToSend, isSessionIntake, MANTRAS, mantraThemes,
  nextReward, parseCustomMantras, parseRewards, pickMantra, remainingToday, remindersToSend, rewardAt, sessionReminders, stakeFor, stakeLines, streakLine,
  type StreakDay,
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

const TODAY = "2026-12-10";
const day = (offset: number, p: Partial<StreakDay> = {}): StreakDay => ({
  date: addDays(TODAY, offset), mealsOnPlan: 4, sessionsPlanned: 1, sessionsDone: 1, movementDone: true, ...p,
});
const get = (days: StreakDay[], id: string) => computeStreaks(days, TODAY).find((s) => s.id === id)!;

describe("séries de réussites", () => {
  it("compte les jours consécutifs ; un jour passé raté remet à zéro", () => {
    const days = [day(-4, { mealsOnPlan: 2 }), day(-3), day(-2), day(-1), day(0)];
    expect(get(days, "prises")).toMatchObject({ current: 4, best: 4, todayDone: true, unit: "jour" });
    expect(get([day(-3), day(-2), day(-1, { mealsOnPlan: 3 }), day(0)], "prises")).toMatchObject({ current: 1, best: 2 });
  });

  it("aujourd'hui ne casse jamais la série tant que la journée n'est pas finie", () => {
    const s = get([day(-2), day(-1), day(0, { mealsOnPlan: 1, movementDone: false, sessionsDone: 0 })], "prises");
    expect(s).toMatchObject({ current: 2, todayDone: false, milestone: null });
    expect(get([day(-2), day(-1), day(0, { movementDone: false })], "mouvement")).toMatchObject({ current: 2, todayDone: false });
  });

  it("séances : comptées en séances, jour sans séance neutre, séance manquée ou zappée → zéro", () => {
    const days = [day(-4, { sessionsPlanned: 2, sessionsDone: 2 }), day(-3, { sessionsPlanned: 0, sessionsDone: 0 }), day(-2), day(-1), day(0, { sessionsPlanned: 2, sessionsDone: 1 })];
    expect(get(days, "seances")).toMatchObject({ current: 5, unit: "séance", todayDone: false, milestone: 5 });
    expect(get([day(-2), day(-1, { sessionsPlanned: 2, sessionsDone: 1 }), day(0)], "seances")).toMatchObject({ current: 1, best: 1 });
    expect(get([day(-1), day(0, { sessionsPlanned: 0, sessionsDone: 0 })], "seances")).toMatchObject({ current: 1, todayDone: false });
  });

  it("paliers : signalés seulement le jour où la série est complétée, jamais avant ni le lendemain", () => {
    const three = [day(-2), day(-1), day(0)];
    expect(get(three, "prises").milestone).toBe(3);
    expect(congratulation(get(three, "prises"), DEFAULT_REWARDS)).toEqual({ title: "4 prises à 40 g : 3 jours d'affilée !", reward: null, next: null });
    // Journée pas encore complète : rien à féliciter, même à un jour du palier.
    expect(get([day(-2), day(-1), day(0, { mealsOnPlan: 3 })], "prises").milestone).toBeNull();
    expect(congratulation(get([day(-2), day(-1), day(0, { mealsOnPlan: 3 })], "journee"), DEFAULT_REWARDS)).toBeNull();
    expect(get([day(-3), day(-2), day(-1), day(0, { mealsOnPlan: 0 })], "prises").milestone).toBeNull();
    expect(get([day(-3), day(-2), day(-1), day(0)], "prises").milestone).toBeNull();
  });

  it("ligne de résumé : seulement les séries d'au moins 2", () => {
    expect(streakLine(computeStreaks([day(-1), day(0)], TODAY))).toBe(
      "Journées complètes : 2 jours · 4 prises à 40 g : 2 jours · Séances faites : 2 séances · Mouvement du jour : 2 jours",
    );
    expect(streakLine(computeStreaks([day(0, { mealsOnPlan: 0, sessionsDone: 0, movementDone: false })], TODAY))).toBeNull();
  });

  it("série jamais interrompue sur la période : signalée (le chargeur regarde alors plus loin)", () => {
    expect(get([day(-1), day(0)], "journee").openEnded).toBe(true);
    expect(get([day(-2, { movementDone: false }), day(-1), day(0)], "journee").openEnded).toBe(false);
  });
});

describe("journées complètes et plaisirs à gagner", () => {
  it("journée complète = 4 prises + séances prévues faites + mouvement ; un jour sans séance compte", () => {
    const days = [day(-3, { sessionsPlanned: 0, sessionsDone: 0 }), day(-2), day(-1, { movementDone: false }), day(0)];
    expect(get(days, "journee")).toMatchObject({ current: 1, best: 2, todayDone: true });
    expect(get([day(-1), day(0, { sessionsPlanned: 2, sessionsDone: 1 })], "journee")).toMatchObject({ current: 1, todayDone: false });
    expect(remainingToday(day(0, { mealsOnPlan: 2, sessionsPlanned: 1, sessionsDone: 0, movementDone: false }))).toEqual(["2 prises à valider", "1 séance", "le mouvement du jour"]);
    expect(remainingToday(day(0))).toEqual([]);
  });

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

  it("palier gagné le jour où la journée complète fait atteindre 7 jours, avec le prochain plaisir", () => {
    const week = [-6, -5, -4, -3, -2, -1].map((o) => day(o));
    const pending = get([...week, day(0, { mealsOnPlan: 3 })], "journee");
    expect(pending).toMatchObject({ current: 6, milestone: null, todayDone: false });
    const done = get([...week, day(0)], "journee");
    expect(done).toMatchObject({ current: 7, milestone: 7 });
    expect(congratulation(done, DEFAULT_REWARDS)).toEqual({
      title: "Journées complètes : 7 jours d'affilée !", reward: DEFAULT_REWARDS[2]!.reward, next: DEFAULT_REWARDS[3],
    });
    // Paliers personnalisés.
    expect(computeStreaks([day(-1), day(0)], TODAY, [{ at: 2, reward: "Sieste" }]).find((s) => s.id === "journee")!.milestone).toBe(2);
  });

  it("un seul message : prises et mouvement ne sont pas félicités à part quand la journée complète vise le même palier", () => {
    const two = [day(-2), day(-1)];
    // 4 prises validées, mouvement pas encore fait : la journée (3 jours) n'est pas finie → on attend.
    expect(congratulationsDue(computeStreaks([...two, day(0, { movementDone: false })], TODAY)).map((s) => s.id)).toEqual(["seances"]);
    // Journée finie : la série « Journées complètes » porte les félicitations.
    expect(congratulationsDue(computeStreaks([...two, day(0)], TODAY)).map((s) => s.id)).toEqual(["journee", "seances"]);
    // Série de prises plus longue que celle des journées complètes : félicitée pour elle-même.
    const longer = [day(-2, { movementDone: false }), day(-1, { movementDone: false }), day(0, { movementDone: false })];
    expect(congratulationsDue(computeStreaks(longer, TODAY)).map((s) => s.id)).toEqual(["prises", "seances"]);
  });

  it("enjeu du jour : « si je fais bien ma journée, je complète la série et je gagne X »", () => {
    const week = [-6, -5, -4, -3, -2, -1].map((o) => day(o));
    const today = day(0, { mealsOnPlan: 1, sessionsDone: 0, movementDone: false });
    const stake = stakeFor(get([...week, today], "journee"), DEFAULT_REWARDS);
    expect(stake).toMatchObject({ reach: 7, todayDone: false, today: DEFAULT_REWARDS[2], next: { at: 10, inDays: 4 } });
    expect(stakeLines(stake, remainingToday(today))).toEqual([
      `🎯 Journée complète aujourd'hui (3 prises à valider, 1 séance, le mouvement du jour) = série de 7 jours complétée → 🎁 ${DEFAULT_REWARDS[2]!.reward}`,
    ]);
    // Pas de palier aujourd'hui : on annonce le prochain plaisir et la distance.
    const early = stakeFor(get([day(-1), today], "journee"), DEFAULT_REWARDS);
    expect(early).toMatchObject({ reach: 2, today: null, next: { at: 3, inDays: 2 } });
    expect(stakeLines(early, ["1 séance"])).toEqual([
      "🎯 Journée complète aujourd'hui (1 séance) = 2 jours d'affilée",
      `🎁 Encore 2 journées complètes pour gagner : ${DEFAULT_REWARDS[0]!.reward}`,
    ]);
    // Journée déjà complète : plus rien à annoncer.
    expect(stakeLines(stakeFor(get([...week, day(0)], "journee"), DEFAULT_REWARDS), [])).toEqual([]);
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
