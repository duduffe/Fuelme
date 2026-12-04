import { describe, expect, it, vi } from "vitest";
import { athleteEventsOn, syncAthleteCalendar } from "./athleteCalendar";
import { openDb, runMigrations } from "./db/client";
import { setSetting } from "./db/settings";
import { eveningKitchenFor } from "./evening";
import { loadDayPlan } from "./plan";

const TZ = "Europe/Paris";
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const feed = (...events: string[]) =>
  ["BEGIN:VCALENDAR", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.split("\n"), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const fakeFetch = (body: string) => vi.fn(async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
// Mercredi 9 décembre : télétravail ; judo à Villefranche, foot à Fareins, banque sans lieu.
const FEED = feed(
  "UID:tt\nDTSTART;VALUE=DATE:20261209\nDTEND;VALUE=DATE:20261210\nSUMMARY:Télétravail",
  "UID:j\nDTSTART;TZID=Europe/Paris:20261209T173000\nDTEND;TZID=Europe/Paris:20261209T183000\nSUMMARY:Judo Léo\nLOCATION:Dojo\\, Villefranche-sur-Saône",
  "UID:f\nDTSTART;TZID=Europe/Paris:20261209T170000\nDTEND;TZID=Europe/Paris:20261209T180000\nSUMMARY:Foot\nLOCATION:Stade\\, 01480 Fareins",
  "UID:b\nDTSTART;TZID=Europe/Paris:20261209T180000\nDTEND;TZID=Europe/Paris:20261209T183000\nSUMMARY:RDV banque",
);

describe("temps de cuisine du soir (agenda « avec Florence »)", () => {
  it("le lieu est enregistré à la synchro et seuls les trajets hors commune réduisent le temps", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    expect(athleteEventsOn(db, "2026-12-09").find((e) => e.uid === "j")?.location).toBe("Dojo, Villefranche-sur-Saône");
    const plan = loadDayPlan(db, "2026-12-09", { date: "2026-12-09", time: "07:00" });
    const k = eveningKitchenFor(db, "2026-12-09", plan);
    expect(k.agendaKnown).toBe(true);
    expect(k.trips).toEqual([{ summary: "Judo Léo", location: "Dojo, Villefranche-sur-Saône", from: "17:10", to: "18:50" }]);
    // Conjoint à la maison : l'un conduit, l'autre cuisine → toute la fenêtre reste libre.
    expect(k).toMatchObject({ freeMin: 150, minutes: 60, level: "cuisine", who: "les_deux" });
  });

  it("réglages : commune et trajet modifiables (la banque à Fareins ne compte pas)", async () => {
    const db = fresh();
    await syncAthleteCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(FEED));
    setSetting(db, "evening_kitchen", { homeTown: "Villefranche", travelMin: 30, baseMin: 15, maxMin: 45, officeHomeAt: "18:30", noCookWeekdays: [] });
    const k = eveningKitchenFor(db, "2026-12-09", loadDayPlan(db, "2026-12-09", { date: "2026-12-09", time: "07:00" }));
    expect(k.trips.map((t) => [t.summary, t.from, t.to])).toEqual([["Foot", "16:30", "18:30"]]);
    expect(k.minutes).toBe(45);
  });

  it("sans agenda synchronisé : aucun trajet connu, minimum garanti", () => {
    const db = fresh();
    const k = eveningKitchenFor(db, "2026-12-09", loadDayPlan(db, "2026-12-09", { date: "2026-12-09", time: "07:00" }));
    expect(k.agendaKnown).toBe(false);
    expect(k.trips).toEqual([]);
    expect(k.minutes).toBeGreaterThanOrEqual(15);
  });
});
