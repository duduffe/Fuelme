import { describe, expect, it } from "vitest";
import type { Workout } from "./types";
import { DEFAULT_USUAL_SESSIONS, habitEvents, usualSessionsError, withUsualTimes, type KnownSession, type UsualSession } from "./usualSessions";

const w = (id: string, date: string, over: Partial<Workout> = {}): Workout => ({
  id, date, startTime: null, title: "Séance", discipline: "strength", durationMin: 40, tssPlanned: null, tssActual: null, status: "planned", ...over,
});
const MON = "2027-01-04";
const day = (n: number) => `2027-01-${String(3 + n).padStart(2, "0")}`;
const times = (list: Workout[], items: readonly UsualSession[] = DEFAULT_USUAL_SESSIONS) => withUsualTimes(list, items).map((x) => x.startTime);

describe("heure habituelle des séances sans heure", () => {
  it("chaque discipline prend son créneau du jour", () => {
    expect(times([
      w("1", MON, { title: "Musculation" }),
      w("2", day(3), { title: "Run Walk", discipline: "run" }),
      w("3", day(4), { title: "HIIT" }),
      w("4", day(5), { title: "Endurance", discipline: "ride" }),
    ])).toEqual(["12:30", "12:00", "07:45", "12:00"]);
  });

  it("une autre discipline prend le créneau du jour s'il est libre ; un jour sans créneau reste sans heure", () => {
    expect(times([w("1", day(3), { discipline: "ride" }), w("2", day(6), { discipline: "ride" })])).toEqual(["12:00", null]);
  });

  it("le créneau déjà pris n'est pas donné deux fois", () => {
    expect(times([w("1", MON, { startTime: "12:15" }), w("2", MON, { discipline: "run", title: "Course" })])).toEqual(["12:15", null]);
    // Une natation à l'heure du créneau : la séance sans heure n'est pas placée par-dessus.
    expect(times([w("1", MON, { startTime: "12:45", discipline: "swim" }), w("2", MON, { discipline: "run" })])).toEqual(["12:45", null]);
  });

  it("une heure d'intervals.icu, un moment choisi ou une séance réalisée ne changent pas ; une zappée laisse la place", () => {
    const list = withUsualTimes([w("1", MON, { startTime: "18:00" }), w("2", day(2), { timingOverride: "soir" })], DEFAULT_USUAL_SESSIONS);
    expect(list.map((x) => x.startTime)).toEqual(["18:00", null]);
    expect(times([w("1", MON, { status: "skipped" }), w("2", MON, { discipline: "ride" })])).toEqual(["12:30", "12:30"]);
  });

  it("jeudi : le HIIT à 7 h 45, la piscine à 18 h à partir de mars", () => {
    expect(times([w("1", "2027-03-11", { title: "Natation", discipline: "swim" }), w("2", "2027-03-11", { title: "HIIT court" })])).toEqual(["18:00", "07:45"]);
    expect(times([w("1", day(4), { title: "Natation", discipline: "swim" }), w("2", day(4), { title: "HIIT" })])).toEqual([null, "07:45"]);
  });
});

describe("séances habituelles quand intervals.icu ne dit rien", () => {
  const base = { items: DEFAULT_USUAL_SESSIONS, now: { date: MON, time: "07:00" }, to: day(7), planned: [] as KnownSession[], unplannedDone: [] as KnownSession[], skip: (_: string) => false, existing: new Set<string>() };
  const ids = (over: Partial<typeof base>) => habitEvents({ ...base, ...over }).map((e) => e.id.replace("habit:2027-01-", ""));
  const k = (date: string, discipline: KnownSession["discipline"], over: Partial<KnownSession> = {}): KnownSession => ({ date, discipline, title: "x", durationMin: 60, ...over });

  it("rien de prévu : toute la semaine habituelle, chaque séance à son heure", () => {
    expect(ids({})).toEqual(["04:muscu", "05:muscu", "06:marche_course", "07:hiit", "08:velo", "10:marche"]);
    expect(habitEvents(base)[2]).toMatchObject({ date: day(3), startTime: "12:00", title: "Marche/course", discipline: "run", durationMin: 75, load: null });
  });

  it("intervals.icu a le dernier mot sur les disciplines qu'il prévoit, jusqu'à sa dernière séance", () => {
    // Course mardi, vélo dimanche : rien d'ajouté en course ni en vélo ; la muscu, qu'il ne prévoit jamais, reste.
    expect(ids({ planned: [k(day(2), "run"), k(day(7), "ride")] })).toEqual(["04:muscu", "05:muscu", "07:hiit", "10:marche"]);
  });

  it("au-delà de sa dernière séance prévue, l'habitude prend le relais sans dépasser le nombre habituel", () => {
    expect(ids({ planned: [k(MON, "strength"), k(day(2), "strength")] })).toEqual(["06:marche_course", "07:hiit", "08:velo", "10:marche"]);
    // Le vélo de la semaine est déjà prévu mercredi : pas de second vélo vendredi.
    expect(ids({ planned: [k(day(3), "ride")] })).toEqual(["04:muscu", "05:muscu", "07:hiit", "10:marche"].toSpliced(2, 0, "06:marche_course"));
  });

  it("une séance faite un autre jour de la semaine n'est pas redemandée ; un vélotaf ou un petit tour ne comptent pas", () => {
    const thursday = { now: { date: day(5), time: "07:00" } };
    expect(ids({ ...thursday, unplannedDone: [k(day(4), "ride")] })).toEqual(["10:marche"]);
    expect(ids({ ...thursday, unplannedDone: [k(day(4), "ride", { commute: true }), k(day(4), "ride", { durationMin: 20 })] })).toEqual(["08:velo", "10:marche"]);
  });

  it("jamais dans le passé, ni en vacances ; celle d'aujourd'hui reste après son heure", () => {
    const tuesday = { now: { date: day(2), time: "13:00" } };
    expect(ids(tuesday)).toEqual(["06:marche_course", "07:hiit", "08:velo", "10:marche"]);
    expect(ids({ ...tuesday, existing: new Set(["habit:2027-01-05:muscu"]) })[0]).toBe("05:muscu");
    expect(ids({ skip: (d) => d <= day(5) })).toEqual(["10:marche"]);
  });

  it("une compétition lointaine ne fait pas taire les habitudes", () => {
    expect(ids({ planned: [k(day(7), "run", { isRace: true })] })).toHaveLength(6);
  });
});

describe("contrôle à l'enregistrement", () => {
  const s = (over: Partial<UsualSession>): UsualSession => ({ weekday: 1, kind: "muscu", time: "12:30", durationMin: 40, from: null, ...over });
  it("deux séances ne se chevauchent pas, la même n'est pas notée deux fois", () => {
    expect(usualSessionsError(DEFAULT_USUAL_SESSIONS)).toBeNull();
    expect(usualSessionsError([s({}), s({ kind: "velo", time: "13:00" })])).toBe("lundi : muscu et vélo se chevauchent.");
    expect(usualSessionsError([s({}), s({ time: "18:00" })])).toBe("lundi : muscu est notée deux fois.");
    expect(usualSessionsError([s({}), s({ weekday: 2 })])).toBeNull();
  });
});
