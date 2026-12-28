import { describe, expect, it, vi } from "vitest";
import { athleteAgendaIsFresh, clearAthleteCalendar, syncAthleteCalendar } from "./athleteCalendar";
import { openDb, runMigrations } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { loadPresence } from "./partner";
import { isOfficeDay, loadDayPlan, officeDayInfo } from "./plan";
import { setOfficeDay } from "./services/day";
import { modeLabel } from "./telegram/messages";

const TZ = "Europe/Paris";
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const feed = (...events: string[]) =>
  ["BEGIN:VCALENDAR", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.split("\n"), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const fakeFetch = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;
const FEED = feed(
  // Lundi 7 : bureau par défaut → télétravail (journée entière)
  "UID:a\nDTSTART;VALUE=DATE:20261207\nDTEND;VALUE=DATE:20261208\nSUMMARY:Télétravail",
  // Mercredi 9 : « TT » minuté au titre exact
  "UID:b\nDTSTART;TZID=Europe/Paris:20261209T090000\nDTEND;TZID=Europe/Paris:20261209T170000\nSUMMARY:TT",
  // Samedi 12 : présentiel exceptionnel
  "UID:c\nDTSTART;VALUE=DATE:20261212\nDTEND;VALUE=DATE:20261213\nSUMMARY:Présentiel",
  // Jeudi 10 : « Visite site client » minuté → ignoré
  "UID:d\nDTSTART;TZID=Europe/Paris:20261210T140000\nDTEND;TZID=Europe/Paris:20261210T160000\nSUMMARY:Visite site client",
);

describe("Bureau / Télétravail depuis ATHLETE_ICAL_URL", () => {
  it("l'agenda remplace les jours par défaut ; le reste suit les Réglages", async () => {
    const db = fresh();
    expect(await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED))).toMatchObject({ ok: true });
    expect(officeDayInfo(db, "2026-12-07")).toMatchObject({ mode: "remote", office: false, source: "agenda", reason: "« Télétravail »", uncertain: false });
    expect(isOfficeDay(db, "2026-12-09")).toBe(false);
    expect(isOfficeDay(db, "2026-12-12")).toBe(true);
    expect(officeDayInfo(db, "2026-12-10")).toMatchObject({ office: true, source: "defaut" });
    expect(officeDayInfo(db, "2026-12-13")).toMatchObject({ office: false, source: "defaut" });
  });

  it("le plan du jour et la présence du conjoint suivent l'agenda (pas de vélotaf, déjeuner ensemble)", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    const plan = loadDayPlan(db, "2026-12-07", { date: "2026-12-07", time: "05:00" });
    expect(plan.isOfficeDay).toBe(false);
    expect(plan.intakes.find((i) => i.kind === "dejeuner")?.officeFriendlyRequired).toBe(false);
    expect(loadPresence(db, "2026-12-07").dejeuner).toMatchObject({ present: true, source: "defaut" });
    expect(loadPresence(db, "2026-12-08").dejeuner).toMatchObject({ present: false, source: "bureau" });
  });

  it("Congés : même journée qu'en Télétravail, petit-déjeuner à 9 h 30 ; une bascule manuelle l'emporte", async () => {
    const dayPlan = async (title: string) => {
      const db = fresh();
      await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(feed(`UID:v\nDTSTART;VALUE=DATE:20261207\nDTEND;VALUE=DATE:20261212\nSUMMARY:${title}`)));
      return { db, plan: loadDayPlan(db, "2026-12-08", { date: "2026-12-07", time: "05:00" }) };
    };
    const { db, plan } = await dayPlan("Congés");
    const { isLeaveDay, ...rest } = plan;
    expect(isLeaveDay).toBe(true);
    const home = (await dayPlan("Télétravail")).plan;
    const times = (p: typeof plan) => p.intakes.map((i) => `${i.kind} ${i.time}`);
    expect(times(home)[0]).toBe("petit_dejeuner 07:50");
    expect(times(plan)).toEqual(["petit_dejeuner 09:30", ...times(home).slice(1)]);
    const untimed = (i: (typeof plan.intakes)[number]) => ({ ...i, time: null });
    expect({ ...rest, intakes: rest.intakes.map(untimed) }).toEqual({ ...home, intakes: home.intakes.map(untimed) });
    expect(modeLabel(plan)).toBe("Congés 🏖");
    setOfficeDay(db, "2026-12-08", false);
    expect(modeLabel(loadDayPlan(db, "2026-12-08", { date: "2026-12-07", time: "05:00" }))).toBe("Télétravail 🏠");
  });

  it("bascule manuelle prioritaire ; « Auto » rend la main à l'agenda", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    setOfficeDay(db, "2026-12-07", true);
    expect(officeDayInfo(db, "2026-12-07")).toMatchObject({ office: true, source: "manuel" });
    setOfficeDay(db, "2026-12-07", null);
    expect(officeDayInfo(db, "2026-12-07")).toMatchObject({ office: false, source: "agenda" });
  });

  it("agenda périmé ou en échec → jours par défaut ; lien retiré → événements effacés", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    expect(athleteAgendaIsFresh(db, Date.now() + 7 * 3_600_000)).toBe(false);
    const s = getSetting(db, "athlete_sync_status")!;
    setSetting(db, "athlete_sync_status", { ...s, at: new Date(Date.now() - 7 * 3_600_000).toISOString() });
    expect(officeDayInfo(db, "2026-12-07")).toMatchObject({ office: true, source: "defaut" });
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch("nope", 500));
    expect(officeDayInfo(db, "2026-12-07").source).toBe("defaut");
    clearAthleteCalendar(db);
    expect(getSetting(db, "athlete_sync_status")).toBeNull();
  });

  it("agenda en échec : Bureau par défaut non confirmé → le conjoint reste au déjeuner (verrou actif)", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch("nope", 503));
    expect(officeDayInfo(db, "2026-12-08")).toMatchObject({ office: true, source: "defaut", uncertain: true });
    expect(loadPresence(db, "2026-12-08").dejeuner.present).toBe(true);
    // Sans ATHLETE_ICAL_URL : règle Bureau habituelle.
    clearAthleteCalendar(db);
    expect(loadPresence(db, "2026-12-08").dejeuner).toMatchObject({ present: false, source: "bureau" });
  });

  it("URL secrète jamais dans le message d'erreur", async () => {
    const db = fresh();
    const failing = vi.fn(async () => { throw new Error("fetch failed for https://calendar.google.com/secret/abc.ics"); }) as unknown as typeof fetch;
    const s = await syncAthleteCalendar(db, "https://calendar.google.com/secret/abc.ics", "2026-12-07", TZ, failing);
    expect(s).toMatchObject({ ok: false });
    expect(s?.message).not.toContain("secret");
  });

  it("mots-clés personnalisés dans les Réglages", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(feed("UID:x\nDTSTART;VALUE=DATE:20261208\nDTEND;VALUE=DATE:20261209\nSUMMARY:Home office")));
    expect(isOfficeDay(db, "2026-12-08")).toBe(true);
    setSetting(db, "athlete_remote_keywords", ["home office"]);
    expect(isOfficeDay(db, "2026-12-08")).toBe(false);
  });
});
