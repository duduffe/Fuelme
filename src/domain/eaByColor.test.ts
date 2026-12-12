import { describe, expect, it } from "vitest";
import { DAILY_PLATE_CARBS, EA_RULES, FAT, INTRA_FUELING, PROTEIN } from "./constants";

/**
 * « Je ne veux pas avoir de jour sous les 30 » (Athlète, 12 décembre 2026) : pour chaque couleur, une journée
 * type suivie à la lettre (milieu des fourchettes de glucides d'assiette et de lipides, soit les doses affichées ;
 * fueling au BAS de sa fourchette, 40 g/h) reste au-dessus de 30 kcal par kg de masse maigre. Dépenses : 7 kcal/min (règle de l'appli sans calories),
 * 600 kcal/h pour une sortie longue ; vélotaf 50 min les jours de séance.
 */
const FFM = 50.4;
const PLATE_PROTEIN_G = 160; // 4 prises à 40 g
const TAMPON = 15, SHAKER = 40;
const VELOTAF = 50 * EA_RULES.kcalPerMinFallback;
const mid = ([a, b]: readonly [number, number]) => (a + b) / 2;
const ea = (d: { color: "vert" | "jaune" | "rouge"; effortProteinG?: number; effortCarbsG?: number; fuelingH?: number; spentKcal: number }) => {
  const intake =
    4 * PLATE_PROTEIN_G + 9 * mid(FAT.normalDailyRange) + 4 * mid(DAILY_PLATE_CARBS[d.color]) +
    4 * (d.effortProteinG ?? 0) + 4 * (d.effortCarbsG ?? 0) + 4 * (d.fuelingH ?? 0) * INTRA_FUELING.carbsPerHour[0];
  return (intake - d.spentKcal) / FFM;
};

describe("aucune journée type sous 30 kcal/kg de masse maigre", () => {
  it("protéines des plats : 160 g dans la cible", () => {
    expect(PLATE_PROTEIN_G).toBeGreaterThanOrEqual(PROTEIN.dailyRange[0]);
  });
  it.each([
    ["Vert, sans activité", { color: "vert" as const, spentKcal: 0 }],
    ["Vert, mouvement de 20 min", { color: "vert" as const, spentKcal: 20 * 7 }],
    ["Jaune, musculation 45 min + vélotaf", { color: "jaune" as const, effortProteinG: TAMPON + SHAKER, spentKcal: 45 * 7 + VELOTAF }],
    ["Jaune, musculation 75 min + vélotaf", { color: "jaune" as const, effortProteinG: TAMPON + SHAKER, spentKcal: 75 * 7 + VELOTAF }],
    ["Jaune, 1 h de cardio + vélotaf", { color: "jaune" as const, effortProteinG: TAMPON + SHAKER, effortCarbsG: 30, spentKcal: 60 * 7 + VELOTAF }],
    ["Jaune, 1 h 30 de cardio à 600 kcal/h + vélotaf", { color: "jaune" as const, effortProteinG: TAMPON + SHAKER, effortCarbsG: 30, fuelingH: 1.5, spentKcal: 900 + VELOTAF }],
    ["Rouge, sortie de 3 h à 7 kcal/min", { color: "rouge" as const, effortProteinG: TAMPON + SHAKER, effortCarbsG: 30, fuelingH: 3, spentKcal: 180 * 7 }],
    ["Rouge, sortie de 3 h à 600 kcal/h", { color: "rouge" as const, effortProteinG: TAMPON + SHAKER, effortCarbsG: 30, fuelingH: 3, spentKcal: 1800 }],
  ])("%s", (_name, day) => {
    expect(ea(day)).toBeGreaterThanOrEqual(EA_RULES.lowBelow);
  });
});
