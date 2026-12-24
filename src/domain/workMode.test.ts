import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./partner";
import { isTravelTitle, workModeFromAgenda, WORK_MODE_RULES } from "./workMode";

const R = WORK_MODE_RULES.remoteKeywords;
const O = WORK_MODE_RULES.officeKeywords;
const allDay = (summary: string, date = "2026-12-02", end = "2026-12-03"): CalendarEvent => ({ uid: summary, summary, start: { date, time: null }, end: { date: end, time: null } });
const timed = (summary: string, start = "09:00", end = "17:00", date = "2026-12-02"): CalendarEvent => ({ uid: summary, summary, start: { date, time: start }, end: { date, time: end } });
const mode = (evs: CalendarEvent[], date = "2026-12-02") => workModeFromAgenda(date, evs, R, O)?.office ?? null;

describe("Bureau / Télétravail depuis l'agenda de l'Athlète", () => {
  it("journée entière : mot-clé en mot entier (casse et accents ignorés)", () => {
    expect(mode([allDay("Télétravail")])).toBe(false);
    expect(mode([allDay("TT maison")])).toBe(false);
    expect(mode([allDay("WFH")])).toBe(false);
    expect(mode([allDay("Congés")])).toBe(false);
    expect(mode([allDay("RTT")])).toBe(false);
    expect(mode([allDay("Présentiel")])).toBe(true);
    expect(mode([allDay("Bureau")])).toBe(true);
    expect(mode([allDay("Site")])).toBe(true);
    expect(mode([allDay("Anniversaire Léa")])).toBeNull();
    expect(mode([allDay("Attente")])).toBeNull(); // « tt » n'est pas un mot entier
  });

  it("Bureau : titre entier uniquement, même en journée entière (fail-safe allergie)", () => {
    for (const t of ["Bureau de vote", "Pas de bureau", "Bureau fermé", "Fermeture du site", "Visite site client", "Présentiel Lyon"])
      expect(mode([allDay(t)])).toBeNull();
  });

  it("vacances sur plusieurs jours : chaque jour couvert, fin exclusive", () => {
    const v = allDay("Vacances", "2026-12-01", "2026-12-05");
    expect(mode([v], "2026-12-01")).toBe(false);
    expect(mode([v], "2026-12-04")).toBe(false);
    expect(mode([v], "2026-12-05")).toBeNull();
  });

  it("événement minuté : seulement si le titre entier est le mot-clé", () => {
    expect(mode([timed("Télétravail")])).toBe(false);
    expect(mode([timed("Bureau", "08:30", "17:30")])).toBe(true);
    expect(mode([timed("Visite site client", "14:00", "16:00")])).toBeNull();
    expect(mode([timed("Point TT équipe", "10:00", "11:00")])).toBeNull();
    expect(mode([timed("Télétravail", "09:00", "17:00", "2026-12-01")])).toBeNull();
  });

  it("Bureau + Congé le même jour → Télétravail (fail-safe) ; titre annulé ignoré", () => {
    expect(mode([allDay("Bureau"), allDay("Congé")])).toBe(false);
    expect(mode([allDay("Télétravail annulé"), allDay("Bureau")])).toBe(true);
  });

  it("mots-clés personnalisés", () => {
    expect(workModeFromAgenda("2026-12-02", [allDay("Home office")], ["home office"], ["agence"])).toEqual({ mode: "remote", office: false, reason: "« Home office »" });
    expect(workModeFromAgenda("2026-12-02", [allDay("Agence")], ["home office"], ["agence"])?.office).toBe(true);
    expect(workModeFromAgenda("2026-12-02", [allDay("Télétravail")], [], [])).toBeNull();
  });
});

describe("étiquette « Congés »", () => {
  const s = (evs: CalendarEvent[]) => workModeFromAgenda("2026-12-02", evs, R, O);
  it("congés, RTT et vacances : à la maison, marqués congés", () => {
    for (const t of ["Congés", "congé", "Conges", "RTT", "Vacances de Noël"])
      expect(s([allDay(t)])).toMatchObject({ mode: "remote", office: false, leave: true });
    expect(s([timed("Congés")])).toMatchObject({ leave: true });
  });
  it("Télétravail reste Télétravail, même si le titre parle de vacances", () => {
    for (const t of ["Télétravail", "TT", "Télétravail (vacances scolaires)"]) expect(s([allDay(t)])?.leave).toBeUndefined();
    expect(s([allDay("Congés annulés"), allDay("Télétravail")])?.leave).toBeUndefined();
  });
  it("Télétravail et Congés le même jour → Congés", () => {
    expect(s([allDay("Télétravail"), allDay("Congés")])).toMatchObject({ leave: true, reason: "« Congés »" });
  });
  it("mot-clé retiré des Réglages : plus reconnu", () => {
    expect(workModeFromAgenda("2026-12-02", [allDay("Congés")], ["télétravail"], O)).toBeNull();
  });
});

describe("mode Déplacement", () => {
  const T = WORK_MODE_RULES.travelKeywords;
  const m = (evs: CalendarEvent[], date = "2026-12-02") => workModeFromAgenda(date, evs, R, O, T)?.mode ?? null;
  it("déplacement / déplacements / voyage (journée entière, mot entier ; minuté : titre exact)", () => {
    expect(m([allDay("Déplacement Lyon")])).toBe("travel");
    expect(m([allDay("Déplacements clients")])).toBe("travel");
    expect(m([allDay("Voyage", "2026-12-01", "2026-12-04")])).toBe("travel");
    expect(m([timed("Voyage")])).toBe("travel");
    expect(m([timed("Réserver voyage", "12:00", "12:45")])).toBeNull();
  });

  it("minuté : titre qui commence par le mot-clé, sur chaque jour couvert (fin à minuit exclue)", () => {
    const trip: CalendarEvent = { uid: "x", summary: "Déplacement Client X", start: { date: "2026-12-02", time: "06:00" }, end: { date: "2026-12-03", time: "20:40" } };
    expect(m([trip], "2026-12-01")).toBeNull();
    expect(m([trip], "2026-12-02")).toBe("travel");
    expect(m([trip], "2026-12-03")).toBe("travel");
    expect(m([trip], "2026-12-04")).toBeNull();
    expect(m([timed("Voyage Lyon")])).toBe("travel");
    expect(m([timed("Déplacements clients")])).toBe("travel");
    const midnight: CalendarEvent = { ...trip, end: { date: "2026-12-03", time: "00:00" } };
    expect(m([midnight], "2026-12-03")).toBeNull();
    // Mot-clé ailleurs dans le titre, annulé, ou mot plus long : ignoré.
    expect(m([timed("Préparer déplacement Lyon")])).toBeNull();
    expect(m([timed("Déplacement annulé")])).toBeNull();
    expect(m([timed("Voyageur")])).toBeNull();
    expect(isTravelTitle("Déplacement Client X")).toBe(true);
    expect(isTravelTitle("Préparer déplacement")).toBe(false);
  });
  it("priorité : Télétravail > Déplacement > Bureau", () => {
    expect(m([allDay("Déplacement"), allDay("Congés")])).toBe("remote");
    expect(m([allDay("Déplacement"), allDay("Bureau")])).toBe("travel");
  });
  it("TT et congés (avec ou sans s) restent Télétravail", () => {
    expect(m([allDay("TT")])).toBe("remote");
    expect(m([allDay("Congé")])).toBe("remote");
    expect(m([allDay("Conges")])).toBe("remote");
  });
});
