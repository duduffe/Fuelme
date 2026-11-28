import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./partner";
import { workModeFromAgenda, WORK_MODE_RULES } from "./workMode";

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
    expect(workModeFromAgenda("2026-12-02", [allDay("Home office")], ["home office"], ["agence"])).toEqual({ office: false, reason: "« Home office »" });
    expect(workModeFromAgenda("2026-12-02", [allDay("Agence")], ["home office"], ["agence"])?.office).toBe(true);
    expect(workModeFromAgenda("2026-12-02", [allDay("Télétravail")], [], [])).toBeNull();
  });
});
