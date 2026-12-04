import { describe, expect, it } from "vitest";
import { absencesFor, agendaSignals, expandEvents, parseIcs, partnerPresence, shiftOf, PARTNER_RULES, type IcsDate, type ToLocal } from "./partner";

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

  it("lieu (LOCATION) conservé, échappements retirés ; absent quand il n'est pas renseigné", () => {
    const e = events(ics(
      "UID:j\nDTSTART;TZID=Europe/Paris:20261202T173000\nDTEND;TZID=Europe/Paris:20261202T183000\nSUMMARY:Judo\nLOCATION:Dojo\\, 69400 Villefranche-sur-Saône",
      "UID:k\nDTSTART;TZID=Europe/Paris:20261202T170000\nDTEND;TZID=Europe/Paris:20261202T180000\nSUMMARY:Foot\nLOCATION:",
    ));
    expect(e.map((x) => [x.summary, x.location])).toEqual([["Judo", "Dojo, 69400 Villefranche-sur-Saône"], ["Foot", undefined]]);
    expect("location" in e[1]!).toBe(false);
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

describe("relecture jalon 5 : lecture iCal", () => {
  it("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR : pas d'occurrence le week-end", () => {
    const e = events(ics("UID:b\nDTSTART;TZID=Europe/Paris:20261130T090000\nDTEND;TZID=Europe/Paris:20261130T180000\nRRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR\nSUMMARY:Bureau"));
    expect(e.map((x) => x.start.date)).not.toContain("2026-12-05");
    expect(e.map((x) => x.start.date)).toContain("2026-12-04");
  });
  it("VALARM imbriqué : n'écrase ni le titre ni la durée", () => {
    const e = events(ics("UID:a\nDTSTART;TZID=Europe/Paris:20261201T190000\nDTEND;TZID=Europe/Paris:20261201T230000\nSUMMARY:Soirée foot\nBEGIN:VALARM\nTRIGGER:-PT30M\nDURATION:PT15M\nSUMMARY:Rappel\nEND:VALARM"));
    expect(e[0]).toMatchObject({ summary: "Soirée foot", end: { time: "23:00" } });
  });
  it("UNTIL et RECURRENCE-ID en UTC comparés en date locale", () => {
    const e = events(ics(
      "UID:r\nDTSTART;TZID=Europe/Paris:20261130T000000\nDTEND;TZID=Europe/Paris:20261130T013000\nRRULE:FREQ=DAILY;UNTIL=20261201T230000Z\nSUMMARY:Absent",
    ));
    // 2 décembre 00:00 Paris = 1er décembre 23:00 UTC → incluse.
    expect(e.map((x) => x.start.date)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    const f = events(ics(
      "UID:s\nDTSTART;TZID=Europe/Paris:20261130T003000\nDTEND;TZID=Europe/Paris:20261130T013000\nRRULE:FREQ=DAILY;COUNT=3\nSUMMARY:Absent",
      "UID:s\nRECURRENCE-ID:20261130T233000Z\nDTSTART;TZID=Europe/Paris:20261201T200000\nDTEND;TZID=Europe/Paris:20261201T210000\nSUMMARY:Absent (déplacé)",
    ));
    expect(f.map((x) => `${x.start.date} ${x.start.time}`).sort()).toEqual(["2026-11-30 00:30", "2026-12-01 20:00", "2026-12-02 00:30"]);
  });
});

describe("relecture jalon 5 : absences prudentes (dans le doute, présent)", () => {
  const ev = (summary: string, start: string | null, end: string | null, date = "2026-12-01", endDate = date) =>
    ({ uid: summary, summary, start: { date, time: start }, end: { date: start === null ? "2026-12-02" : endDate, time: end } });
  it("« Bureau » toute la journée : absent au déjeuner seulement", () => {
    expect(absencesFor("2026-12-01", [ev("Bureau", null, null)], KW)).toEqual({ dejeuner: "Bureau", diner: null });
  });
  it("« à la maison » / « annulé » : jamais une absence", () => {
    expect(absencesFor("2026-12-01", [ev("Soirée raclette à la maison", "19:00", "23:00")], KW).diner).toBeNull();
    expect(absencesFor("2026-12-01", [ev("Resto annulé", "19:00", "22:00")], KW).diner).toBeNull();
  });
  it("rappel de moins de 30 min ignoré", () => {
    expect(absencesFor("2026-12-01", [ev("Réserver resto", "19:00", "19:15")], KW).diner).toBeNull();
    expect(absencesFor("2026-12-01", [ev("Resto", "19:00", "19:30")], KW).diner).toBe("Resto");
  });
});

describe("horaires postés du conjoint", () => {
  const ev = (summary: string, start: string | null, end: string | null, date = "2026-12-01", endDate = date) =>
    ({ uid: summary, summary, start: { date, time: start }, end: { date: start === null ? addDaysIso(date) : endDate, time: end } });
  function addDaysIso(d: string) {
    const t = new Date(`${d}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
  }
  const sig = (evs: ReturnType<typeof ev>[], office = false, date = "2026-12-01") => {
    const s = agendaSignals(date, evs, KW, office);
    return { dejeuner: s.dejeuner?.present ?? null, diner: s.diner?.present ?? null };
  };
  const presence = (evs: ReturnType<typeof ev>[], office: boolean, date = "2026-12-01") => {
    const s = agendaSignals(date, evs, KW, office);
    const base = { date, isOfficeDay: office, override: null, lunchDefault: { weekday: true, weekend: true } };
    return {
      dejeuner: partnerPresence({ ...base, slot: "dejeuner", agenda: s.dejeuner }).present,
      diner: partnerPresence({ ...base, slot: "diner", agenda: s.diner }).present,
    };
  };

  it("reconnaissance stricte sur le titre entier", () => {
    expect(shiftOf("Matin")).toBe("matin");
    expect(shiftOf("Poste nuit")).toBe("nuit");
    expect(shiftOf("Poste de nuit")).toBe("nuit");
    expect(shiftOf("Équipe après-midi 13h-21h")).toBe("apres_midi");
    expect(shiftOf("Équipe d'après-midi")).toBe("apres_midi");
    expect(shiftOf("Apres-midi (13h00 - 21h00)")).toBe("apres_midi");
    expect(shiftOf("Nuit 21h-05h")).toBe("nuit");
    expect(shiftOf("ATELIER 6h")).toBe("atelier");
    expect(shiftOf("Shift matin 6:00-14:00")).toBe("matin");
    expect(shiftOf("Formation")).toBe("formation");
    expect(shiftOf("Dentiste ce matin")).toBeNull();
    expect(shiftOf("Après-midi piscine 14h-16h")).toBeNull();
    expect(shiftOf("Réunion atelier")).toBeNull();
    expect(shiftOf("Nuit annulée")).toBeNull();
    expect(shiftOf("Formation sécurité")).toBeNull();
  });

  it("après-midi : absent aux deux repas (Télétravail, Bureau, week-end)", () => {
    expect(sig([ev("Après-midi 13h-21h", "13:00", "21:00")])).toEqual({ dejeuner: false, diner: false });
    expect(presence([ev("Après-midi", "13:00", "21:00")], false)).toEqual({ dejeuner: false, diner: false });
    expect(presence([ev("Après-midi", "13:00", "21:00", "2026-12-05")], false, "2026-12-05")).toEqual({ dejeuner: false, diner: false });
    expect(presence([ev("Après-midi", "13:00", "21:00")], true)).toEqual({ dejeuner: false, diner: false });
  });

  it("matin / atelier : présent au déjeuner en Télétravail ou week-end, règle Bureau sinon ; dîner neutre", () => {
    expect(sig([ev("Matin", "06:00", "14:00")])).toEqual({ dejeuner: true, diner: null });
    expect(sig([ev("Atelier", "06:00", "14:00")], true)).toEqual({ dejeuner: null, diner: null });
    expect(presence([ev("Matin", "06:00", "14:00")], true)).toEqual({ dejeuner: false, diner: true });
    const sat = presence([ev("Matin", "06:00", "14:00", "2026-12-05")], false, "2026-12-05");
    expect(sat).toEqual({ dejeuner: true, diner: true });
  });

  it("nuit : présent au déjeuner (Télétravail / week-end), absent au dîner ; jamais le lendemain", () => {
    expect(sig([ev("Nuit 21h-05h", "21:00", "05:00", "2026-12-01", "2026-12-02")])).toEqual({ dejeuner: true, diner: false });
    expect(sig([ev("Nuit 21h-05h", "21:00", "05:00", "2026-12-01", "2026-12-02")], true)).toEqual({ dejeuner: null, diner: false });
    expect(sig([ev("Nuit 21h-05h", "21:00", "05:00", "2026-11-30", "2026-12-01")])).toEqual({ dejeuner: null, diner: null });
  });

  it("formation : absent au déjeuner seulement", () => {
    expect(sig([ev("Formation", null, null)])).toEqual({ dejeuner: false, diner: null });
    expect(presence([ev("Formation", "08:30", "17:30")], false)).toEqual({ dejeuner: false, diner: true });
  });

  it("contradictions : un signal « présent » l'emporte ; sinon le mot-clé décide", () => {
    expect(sig([ev("Nuit", "21:00", "05:00", "2026-12-01", "2026-12-02"), ev("Resto", "12:00", "14:00")]).dejeuner).toBe(true);
    expect(sig([ev("Matin", "06:00", "14:00"), ev("Soirée foot", "19:00", "23:00")])).toEqual({ dejeuner: true, diner: false });
    expect(sig([ev("Formation", "08:30", "17:30"), ev("Resto", "19:30", "22:30")])).toEqual({ dejeuner: false, diner: false });
    expect(agendaSignals("2026-12-01", [ev("Nuit", "21:00", "05:00", "2026-12-01", "2026-12-02")], KW, false).diner?.reason).toBe("poste nuit");
  });

  it("bascule manuelle prioritaire sur un poste", () => {
    const s = agendaSignals("2026-12-01", [ev("Après-midi", "13:00", "21:00")], KW, false);
    expect(partnerPresence({ date: "2026-12-01", slot: "diner", isOfficeDay: false, override: true, agenda: s.diner, lunchDefault: { weekday: true, weekend: true } })).toMatchObject({ present: true, source: "manuel" });
  });
});
