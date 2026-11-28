import { describe, expect, it } from "vitest";
import { absencesFor, expandEvents, parseIcs, partnerPresence, PARTNER_RULES, type IcsDate, type ToLocal } from "./partner";

const pad = (n: number) => String(n).padStart(2, "0");
/** Hiver : UTC+1 ; Europe/Paris et heures flottantes = heure locale. */
const toLocal: ToLocal = (v: IcsDate) => {
  const date = `${v.y}-${pad(v.m)}-${pad(v.d)}`;
  if (v.kind === "date") return { date, time: null };
  if (v.kind === "utc") {
    const t = new Date(Date.UTC(v.y, v.m - 1, v.d, v.h + 1, v.mi));
    return { date: t.toISOString().slice(0, 10), time: t.toISOString().slice(11, 16) };
  }
  return { date, time: `${pad(v.h)}:${pad(v.mi)}` };
};

const ics = (...events: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.trim().split("\n").map((l) => (l.startsWith("  ") ? l : l.trim())), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const KW = PARTNER_RULES.defaultKeywords;
const events = (text: string) => expandEvents(parseIcs(text), "2026-11-30", "2026-12-13", toLocal);

describe("lecture iCal", () => {
  it("événement simple (fuseau Paris), UTC, journée entière, lignes repliées et texte échappé", () => {
    const e = events(ics(
      "UID:1\nDTSTART;TZID=Europe/Paris:20261201T190000\nDTEND;TZID=Europe/Paris:20261201T230000\nSUMMARY:Soirée\\, resto avec Paul",
      "UID:2\nDTSTART:20261202T110000Z\nDTEND:20261202T130000Z\nSUMMARY:Déjeuner client",
      "UID:3\nDTSTART;VALUE=DATE:20261205\nDTEND;VALUE=DATE:20261207\nSUMMARY:Voyage Lyon\n  et Grenoble",
    ));
    expect(e).toEqual([
      { uid: "1", summary: "Soirée, resto avec Paul", start: { date: "2026-12-01", time: "19:00" }, end: { date: "2026-12-01", time: "23:00" } },
      { uid: "2", summary: "Déjeuner client", start: { date: "2026-12-02", time: "12:00" }, end: { date: "2026-12-02", time: "14:00" } },
      { uid: "3", summary: "Voyage Lyon et Grenoble", start: { date: "2026-12-05", time: null }, end: { date: "2026-12-07", time: null } },
    ]);
  });

  it("récurrence hebdomadaire BYDAY + EXDATE + occurrence modifiée + annulée", () => {
    const e = events(ics(
      "UID:r\nDTSTART;TZID=Europe/Paris:20261130T120000\nDTEND;TZID=Europe/Paris:20261130T140000\nRRULE:FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20261210T230000Z\nEXDATE;TZID=Europe/Paris:20261203T120000\nSUMMARY:Bureau",
      "UID:r\nRECURRENCE-ID;TZID=Europe/Paris:20261207T120000\nDTSTART;TZID=Europe/Paris:20261207T090000\nDTEND;TZID=Europe/Paris:20261207T100000\nSUMMARY:Bureau (matin)",
      "UID:x\nDTSTART;TZID=Europe/Paris:20261208T190000\nDTEND;TZID=Europe/Paris:20261208T220000\nSTATUS:CANCELLED\nSUMMARY:Soirée annulée",
    ));
    expect(e.map((x) => `${x.start.date} ${x.start.time}-${x.end.time} ${x.summary}`).sort()).toEqual([
      "2026-11-30 12:00-14:00 Bureau",
      "2026-12-07 09:00-10:00 Bureau (matin)",
      "2026-12-10 12:00-14:00 Bureau",
    ]);
  });

  it("récurrence quotidienne avec COUNT et INTERVAL", () => {
    const e = events(ics("UID:d\nDTSTART;TZID=Europe/Paris:20261130T190000\nDURATION:PT2H\nRRULE:FREQ=DAILY;INTERVAL=2;COUNT=3\nSUMMARY:Absent"));
    expect(e.map((x) => [x.start.date, x.end.time])).toEqual([["2026-11-30", "21:00"], ["2026-12-02", "21:00"], ["2026-12-04", "21:00"]]);
  });
});

describe("absences par mots-clés", () => {
  const evs = events(ics(
    "UID:1\nDTSTART;TZID=Europe/Paris:20261201T193000\nDTEND;TZID=Europe/Paris:20261201T230000\nSUMMARY:SOIRÉE foot",
    "UID:2\nDTSTART;TZID=Europe/Paris:20261202T120000\nDTEND;TZID=Europe/Paris:20261202T133000\nSUMMARY:Rendez-vous dentiste",
    "UID:3\nDTSTART;TZID=Europe/Paris:20261203T090000\nDTEND;TZID=Europe/Paris:20261203T180000\nSUMMARY:Bureau",
    "UID:4\nDTSTART;VALUE=DATE:20261205\nDTEND;VALUE=DATE:20261207\nSUMMARY:Déplacement Paris",
    "UID:5\nDTSTART;TZID=Europe/Paris:20261208T180000\nDTEND;TZID=Europe/Paris:20261209T120000\nSUMMARY:Voyage",
  ));
  it.each([
    ["2026-12-01", { dejeuner: null, diner: "SOIRÉE foot" }],
    ["2026-12-02", { dejeuner: null, diner: null }],
    ["2026-12-03", { dejeuner: "Bureau", diner: null }],
    ["2026-12-05", { dejeuner: "Déplacement Paris", diner: "Déplacement Paris" }],
    ["2026-12-06", { dejeuner: "Déplacement Paris", diner: "Déplacement Paris" }],
    ["2026-12-07", { dejeuner: null, diner: null }],
    ["2026-12-08", { dejeuner: null, diner: "Voyage" }],
    ["2026-12-09", { dejeuner: "Voyage", diner: null }],
  ] as const)("%s", (date, expected) => {
    expect(absencesFor(date, evs, KW)).toEqual(expected);
  });
  it("mot-clé insensible à la casse et aux accents, mot entier", () => {
    const e = events(ics("UID:1\nDTSTART;TZID=Europe/Paris:20261201T120000\nDTEND;TZID=Europe/Paris:20261201T130000\nSUMMARY:Exterieur chantier"));
    expect(absencesFor("2026-12-01", e, KW).dejeuner).toBe("Exterieur chantier");
    const f = events(ics("UID:1\nDTSTART;TZID=Europe/Paris:20261201T120000\nDTEND;TZID=Europe/Paris:20261201T130000\nSUMMARY:Bureautique formation"));
    expect(absencesFor("2026-12-01", f, KW).dejeuner).toBeNull();
  });
});

describe("présence du conjoint par créneau", () => {
  const base = { date: "2026-12-01", isOfficeDay: false, override: null, absence: null, lunchDefault: { weekday: false, weekend: true } };
  it("petit-déjeuner et collation : jamais ensemble", () => {
    expect(partnerPresence({ ...base, slot: "petit_dejeuner" }).present).toBe(false);
    expect(partnerPresence({ ...base, slot: "collation", override: true }).present).toBe(false);
  });
  it("déjeuner : Bureau → seule ; télétravail semaine / week-end → réglage par défaut", () => {
    expect(partnerPresence({ ...base, slot: "dejeuner", isOfficeDay: true })).toMatchObject({ present: false, source: "bureau" });
    expect(partnerPresence({ ...base, slot: "dejeuner" })).toMatchObject({ present: false, source: "defaut" });
    expect(partnerPresence({ ...base, slot: "dejeuner", date: "2026-12-05" })).toMatchObject({ present: true, source: "defaut" });
  });
  it("dîner : ensemble par défaut, sauf absence agenda ; le choix manuel prime", () => {
    expect(partnerPresence({ ...base, slot: "diner" })).toMatchObject({ present: true, source: "defaut" });
    expect(partnerPresence({ ...base, slot: "diner", absence: "Soirée foot" })).toMatchObject({ present: false, source: "agenda", reason: "Agenda : « Soirée foot »" });
    expect(partnerPresence({ ...base, slot: "diner", absence: "Soirée foot", override: true })).toMatchObject({ present: true, source: "manuel" });
    expect(partnerPresence({ ...base, slot: "dejeuner", isOfficeDay: true, override: true })).toMatchObject({ present: true, source: "manuel" });
  });
});
