import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { setSetting } from "../db/settings";
import { setPartnerOverride } from "../partner";
import { setWorkMode } from "../services/day";
import { addAgenda, addWorkouts, metrics, renderScenario, runScenario, type Scenario } from "./harness.test-utils";

const W = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"];
const each = <T,>(weeks: string[], f: (w: string) => T[]) => weeks.flatMap(f);

const SCENARIOS: Scenario[] = [
  { name: "1. Semaine type : Bureau 5 j, sans agenda ni séances", weeks: W },
  {
    name: "2. Bureau lun-mar-jeu, télétravail mer-ven, entraînement réaliste",
    weeks: W,
    setup: (db, weeks) => {
      setSetting(db, "office_default_weekdays", [1, 2, 4]);
      addWorkouts(db, each(weeks, (w) => [
        { date: w, start: "06:30", title: "Natation technique", discipline: "swim" as const, durationMin: 60, tss: 45 },
        { date: addDays(w, 1), start: "18:00", title: "Vélo VO2max 5×4", discipline: "ride" as const, durationMin: 60, tss: 75 },
        { date: addDays(w, 2), start: "12:00", title: "Footing", discipline: "run" as const, durationMin: 45, tss: 40 },
        { date: addDays(w, 3), start: "19:00", title: "Musculation", discipline: "strength" as const, durationMin: 45, tss: 30 },
        { date: addDays(w, 5), start: "09:00", title: "Sortie longue vélo", discipline: "ride" as const, durationMin: 180, tss: 160 },
        { date: addDays(w, 6), start: "09:30", title: "Sortie longue course", discipline: "run" as const, durationMin: 90, tss: 100 },
      ]));
    },
  },
  {
    name: "3. Soirs chargés : activités des enfants hors Fareins, conjoint absent mardi et jeudi",
    weeks: W,
    setup: (db, weeks) => {
      addAgenda(db, each(weeks, (w) => [
        { date: w, start: "17:30", end: "19:00", summary: "Judo Léo", location: "Dojo, Villefranche-sur-Saône" },
        { date: addDays(w, 1), start: "17:45", end: "19:15", summary: "Danse", location: "Villefranche-sur-Saône" },
        { date: addDays(w, 2), start: "14:00", end: "16:00", summary: "Foot", location: "Stade, Fareins" },
        { date: addDays(w, 3), start: "18:00", end: "19:30", summary: "Natation enfants", location: "Piscine, Trévoux" },
        { date: addDays(w, 4), start: "18:30", end: "20:00", summary: "Musique", location: "Conservatoire, Villefranche" },
      ]));
      for (const w of weeks) for (const d of [1, 3]) setPartnerOverride(db, addDays(w, d), "diner", false);
    },
  },
  {
    name: "4. Déplacement mardi-mercredi, Bureau le reste",
    weeks: W,
    setup: (db, weeks) => {
      for (const w of weeks) for (const d of [1, 2]) setWorkMode(db, addDays(w, d), "travel");
    },
  },
  {
    name: "5. Télétravail toute la semaine",
    weeks: W,
    setup: (db) => setSetting(db, "office_default_weekdays", []),
  },
  {
    name: "6. Course A dimanche (2e semaine), course B dimanche (4e), Bureau lun-jeu",
    weeks: W,
    setup: (db, weeks) => {
      setSetting(db, "office_default_weekdays", [1, 2, 3, 4]);
      addWorkouts(db, [
        { date: addDays(weeks[1]!, 6), start: "09:00", title: "Triathlon M", discipline: "brick", durationMin: 170, tss: 200, isRace: true, raceCategory: "A" },
        { date: addDays(weeks[3]!, 6), start: "10:00", title: "10 km", discipline: "run", durationMin: 50, tss: 70, isRace: true, raceCategory: "B" },
        ...each(weeks, (w) => [
          { date: addDays(w, 1), start: "06:30", title: "Seuil course", discipline: "run" as const, durationMin: 60, tss: 80 },
          { date: addDays(w, 3), start: "18:30", title: "Vélo tempo", discipline: "ride" as const, durationMin: 75, tss: 85 },
        ]),
      ]);
    },
  },
  {
    name: "7. Soirs minimum (15 min partout) : séances du soir + conjoint absent toute la semaine",
    weeks: W,
    setup: (db, weeks) => {
      for (const w of weeks) for (let d = 0; d < 7; d++) setPartnerOverride(db, addDays(w, d), "diner", false);
      addWorkouts(db, each(weeks, (w) => [0, 1, 2, 3, 4].map((d) => ({ date: addDays(w, d), start: "18:00", title: `Séance du soir ${d + 1}`, discipline: "ride" as const, durationMin: 60, tss: 50 }))));
    },
  },
  {
    name: "8. Objectif de batch réduit à 90 min, mini-batch désactivé",
    weeks: W,
    setup: (db) => {
      setSetting(db, "batch_work_max_min", 90);
      setSetting(db, "midweek_batch", false);
    },
  },
  {
    name: "9. Enfants à la maison tous les midis (vacances), télétravail mer-ven",
    weeks: W,
    setup: (db) => {
      setSetting(db, "office_default_weekdays", [1, 2, 4]);
      setSetting(db, "household", { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [1, 2, 3, 4, 5, 6, 7], adultMeatPortion: 0.7, childMeatPortion: 0.4 });
    },
  },
  { name: "10. Huit semaines d'affilée, Bureau 5 j", weeks: Array.from({ length: 8 }, (_, i) => addDays("2026-12-07", 7 * i)) },
];

/** Cas limites connus et acceptés (voir docs/DECISIONS.md, « Audit par scénarios »). */
const TOLERATED: Record<string, Record<string, number>> = {
  // Décembre 2026, durées réalistes (montée en vapeur, bol du Monsieur Cuisine limité à 2,8 kg, riz à la casserole) :
  // une semaine où aucun soir ne permet de cuisiner repose entièrement sur le batch, et le bol unique fait la queue.
  // Mesuré : jusqu'à 130 min de travail et un dernier lancement à 165 min, 2 semaines sur 4.
  // 17 décembre 2026 : les cibles de glucides par type de journée changent le choix des plats ; une semaine sur quatre
  // de ce scénario sans aucun soir de cuisine dépasse l'objectif de 5 min (140 min pour 135).
  "3.": { BATCH_TRAVAIL: 1 },
};

/**
 * Audit par scénarios sur le catalogue de départ : menus générés semaine après semaine, puis contrôle de
 * tout ce qui en découle (boîtes bureau, restes, allergie, quantités de bases, décongélation, batch,
 * mini-batch, tâches du soir, courses). `AUDIT_OUT=fichier` écrit le rapport détaillé.
 */
describe("audit par scénarios (catalogue de départ)", () => {
  const audits: ReturnType<typeof runScenario>[] = [];
  for (const s of SCENARIOS)
    it(s.name, () => {
      const a = runScenario(s);
      audits.push(a);
      const left = new Map<string, number>(Object.entries(TOLERATED[s.name.slice(0, s.name.indexOf(".") + 1)] ?? {}));
      const issues = a.issues.filter((i) => {
        const n = left.get(i.code) ?? 0;
        if (n > 0) left.set(i.code, n - 1);
        return n <= 0;
      });
      expect(issues.map((i) => `${i.code} ${i.week} ${i.date ?? ""} : ${i.detail}`)).toEqual([]);
      // Diversité : au moins 4 plats principaux différents par semaine en moyenne, jamais le même plat presque chaque semaine.
      expect(a.diversity.distinctMains).toBeGreaterThanOrEqual(Math.min(26, 4 * s.weeks.length));
      // Depuis le plafond « viande rouge 2 repas par semaine » (décembre 2026), les cuissons du jour du week-end
      // tournent sur moins de plats (bœuf au wok et burger bowl sortent souvent) : tolérance d'une semaine de plus.
      if (s.weeks.length >= 8) expect(a.diversity.mostCooked.weeks).toBeLessThanOrEqual(s.weeks.length - 1);
    }, 120_000);

  afterAll(() => {
    const out = process.env.AUDIT_OUT;
    if (!out) return;
    const summary = audits.map((a) => `${a.name} → ${a.issues.length} problème(s) : ${[...new Set(a.issues.map((i) => i.code))].join(", ")}`).join("\n");
    writeFileSync(`${out}.m`, audits.map((a) => `${a.name.slice(0, 3).padEnd(3)} ${metrics(a)}`).join("\n") + "\n");
    writeFileSync(out, summary + "\n" + audits.map(renderScenario).join("\n"));
  });
});
