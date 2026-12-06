import { describe, expect, it } from "vitest";
import { athleteEveningBusy, eveningKitchen, eveningTrips, EVENING_RULES, isHomeTown } from "./evening";
import type { CalendarEvent } from "./partner";
import { WORK_MODE_RULES } from "./workMode";

const D = "2026-12-09";
const ev = (summary: string, start: string, end: string, location?: string, date = D): CalendarEvent => ({
  uid: summary, summary, start: { date, time: start }, end: { date, time: end }, ...(location ? { location } : {}),
});
const WORK = [...WORK_MODE_RULES.officeKeywords, ...WORK_MODE_RULES.remoteKeywords, ...WORK_MODE_RULES.travelKeywords];
const home = (over: Partial<Parameters<typeof eveningKitchen>[0]> = {}) =>
  eveningKitchen({ date: D, dinnerTime: "19:30", events: [], athleteBusy: [], partnerHome: true, workKeywords: WORK, ...over });

describe("lieu des événements", () => {
  it("Fareins (casse, accents, adresse complète) ou lieu vide = à la maison ; ailleurs = trajet", () => {
    expect(isHomeTown("Gymnase, 01480 FAREINS", "Fareins")).toBe(true);
    expect(isHomeTown("Fareins", "Fareins")).toBe(true);
    expect(isHomeTown("", "Fareins")).toBe(true);
    expect(isHomeTown(undefined, "Fareins")).toBe(true);
    expect(isHomeTown("Piscine, Villefranche-sur-Saône", "Fareins")).toBe(false);
    expect(isHomeTown("Rue de Fareinsville", "Fareins")).toBe(false);
  });

  it("trajet : départ 20 min avant, retour 20 min après, sans repasser par la maison", () => {
    const t = eveningTrips(D, [ev("Judo", "17:30", "18:30", "Dojo, Villefranche"), ev("Foot", "17:00", "18:00", "Stade de Fareins"), ev("Banque", "17:45", "18:15")], EVENING_RULES, WORK);
    expect(t.map((x) => [x.summary, x.from, x.to])).toEqual([["Judo", "17:10", "18:50"]]);
  });

  it("ignorés : journée entière, annulé, Bureau / Télétravail (déjà dans le mode du jour)", () => {
    const allDay: CalendarEvent = { uid: "v", summary: "Stage", start: { date: D, time: null }, end: { date: "2026-12-10", time: null }, location: "Lyon" };
    const t = eveningTrips(D, [allDay, ev("Judo annulé", "17:30", "18:30", "Villefranche"), ev("Bureau", "08:00", "18:00", "Lyon")], EVENING_RULES, WORK);
    expect(t).toEqual([]);
  });

  it("un déplacement de l'Athlète (titre qui commence par le mot-clé) n'est pas un trajet du soir", () => {
    expect(eveningTrips(D, [ev("Déplacement Client X", "06:00", "20:40", "Paris")], EVENING_RULES, WORK)).toEqual([]);
  });
});

describe("temps de cuisine du soir", () => {
  it("télétravail, conjoint là, rien à l'agenda : cuisson possible (plafonnée à 60 min)", () => {
    const k = home();
    expect(k).toMatchObject({ minutes: 60, freeMin: 150, level: "cuisine", who: "les_deux", window: { from: "17:00", to: "19:30" } });
  });

  it("activité à Fareins ou sans lieu : aucun impact", () => {
    expect(home({ events: [ev("Foot", "17:00", "19:00", "Fareins"), ev("Danse", "17:30", "18:30")] }).freeMin).toBe(150);
  });

  it("rendez-vous hors commune, conjoint absent : temps libre avant le départ et après le retour", () => {
    // Banque 17:30–18:00 à Villefranche → absente 17:10–18:20 ; libre 17:00–17:10 et 18:20–19:30.
    const k = home({ partnerHome: false, events: [ev("RDV banque", "17:30", "18:00", "Agence, Villefranche")] });
    expect(k.freeMin).toBe(10 + 70);
    expect(k.who).toBe("athlete");
    expect(k.reasons).toContain("Conjoint absent ce soir");
    expect(k.reasons.some((r) => r.includes("RDV banque") && r.includes("17:10") && r.includes("18:20"))).toBe(true);
  });

  it("un parent conduit, l'autre cuisine : le temps n'est pas réduit", () => {
    expect(home({ events: [ev("Judo", "17:30", "18:30", "Villefranche")] }).freeMin).toBe(150);
  });

  it("deux trajets en même temps : plus personne à la maison pendant le chevauchement", () => {
    const k = home({ events: [ev("Judo", "17:30", "18:30", "Villefranche"), ev("Piscine", "17:40", "18:40", "Belleville")] });
    // Judo 17:10–18:50, Piscine 17:20–19:00 → les deux adultes pris de 17:20 à 18:50.
    expect(k.freeMin).toBe(150 - 90);
  });

  it("Bureau sans conjoint, trajet du soir : minimum garanti de 15 min (assemblage)", () => {
    const busy = athleteEveningBusy({ isOffice: true, isTravel: false, sessions: [] }, EVENING_RULES);
    const k = home({ partnerHome: false, athleteBusy: busy, events: [ev("Judo", "18:45", "19:45", "Villefranche")] });
    // Retour 19:10, départ judo 18:25 → aucune minute libre avant le dîner.
    expect(k).toMatchObject({ freeMin: 0, minutes: 15, level: "assemblage", who: "personne" });
    expect(k.reasons).toContain("Retour du bureau vers 19:10");
    expect(k.reasons.at(-1)).toMatch(/Soir chargé/);
  });

  it("Bureau, conjoint à la maison : c'est lui qui peut cuisiner avant le retour", () => {
    const busy = athleteEveningBusy({ isOffice: true, isTravel: false, sessions: [] }, EVENING_RULES);
    const k = home({ athleteBusy: busy });
    expect(k).toMatchObject({ freeMin: 150, who: "les_deux", athleteFreeMin: 20 }); // retour 19:10, dîner 19:30
    expect(home({ athleteBusy: [{ from: 0, to: 24 * 60, label: "Déplacement" }] }).who).toBe("conjoint");
  });
});

describe("soirs sans cuisine (activités)", () => {
  it("jeudi et vendredi par défaut : rien avant le dîner, minimum garanti pour la boîte", () => {
    const thu = home({ date: "2026-12-10" });
    expect(thu).toMatchObject({ reheatOnly: true, freeMin: 0, athleteFreeMin: 0, minutes: 15, level: "assemblage" });
    expect(thu.reasons).toContain("Soir d'activités : dîner prêt à réchauffer");
    expect(home({ date: "2026-12-11" }).reheatOnly).toBe(true);
    expect(home().reheatOnly).toBe(false); // mercredi
  });

  it("réglable : aucun soir coché → le jeudi redevient un soir normal", () => {
    expect(home({ date: "2026-12-10", rules: { ...EVENING_RULES, noCookWeekdays: [] } })).toMatchObject({ reheatOnly: false, freeMin: 150 });
  });
});

describe("indisponibilités de l'Athlète", () => {
  const s = (title: string, start: string, end: string, category: "cardio" | "strength" | "commute", discipline = "run") => ({ start, end, category, workout: { title, discipline } });

  it("Bureau : retour à 19h10, en vélotaf comme en voiture (vélotaf retour prévu ignoré)", () => {
    const expected = [{ from: 0, to: 19 * 60 + 10, label: "Retour du bureau vers 19:10" }];
    expect(athleteEveningBusy({ isOffice: true, isTravel: false, sessions: [s("Vélotaf", "17:40", "18:05", "commute", "ride")] }, EVENING_RULES)).toEqual(expected);
    expect(athleteEveningBusy({ isOffice: true, isTravel: false, sessions: [] }, EVENING_RULES)).toEqual(expected);
  });

  it("natation en télétravail : trajet aller et retour + douche ; séance du matin ignorée", () => {
    const b = athleteEveningBusy({ isOffice: false, isTravel: false, sessions: [s("Natation", "18:15", "19:15", "cardio", "swim"), s("Footing", "07:00", "08:00", "cardio")] }, EVENING_RULES);
    expect(b).toEqual([{ from: 17 * 60 + 55, to: 19 * 60 + 15 + 15 + 20, label: "Séance « Natation » 18:15–19:15" }]);
  });

  it("séance du soir un jour de Bureau : vélotaf retour après (fin + 45 min)", () => {
    const b = athleteEveningBusy({ isOffice: true, isTravel: false, sessions: [s("Fractionné", "18:00", "19:00", "cardio")] }, EVENING_RULES);
    expect(b.at(-1)).toEqual({ from: 18 * 60, to: 19 * 60 + 45, label: "Séance « Fractionné » 18:00–19:00" });
  });

  it("Déplacement : toute la soirée", () => {
    expect(athleteEveningBusy({ isOffice: false, isTravel: true, sessions: [] }, EVENING_RULES)).toEqual([{ from: 0, to: 1440, label: "Déplacement" }]);
  });
});
