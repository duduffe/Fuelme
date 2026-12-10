import { describe, expect, it } from "vitest";
import { formatClock, formatQuantity, parseFactor, parseSteps, scaleQuantity, stepTimers, timerRemainingS } from "./cookView";

describe("vue cuisine : étapes", () => {
  it("une étape par ligne, numérotation retirée, minuteurs détectés", () => {
    const s = parseSteps("1. Mixer carottes et oignons au Monsieur Cuisine, faire revenir 5 min.\n2. Ajouter la viande, 5 min.\n\n3. Coulis, 20 min à 100 °C, vitesse 1.\n4. Répartir, parmesan au moment de servir.");
    expect(s.map((x) => x.n)).toEqual([1, 2, 3, 4]);
    expect(s[0]!.text).toBe("Mixer carottes et oignons au Monsieur Cuisine, faire revenir 5 min.");
    expect(s.map((x) => x.timers)).toEqual([[5], [5], [20], []]);
  });
  it("ligne unique numérotée en série, tirets, texte vide", () => {
    expect(parseSteps("1. Couper. 2. Cuire 10 min. 3. Servir.").map((x) => x.text)).toEqual(["Couper.", "Cuire 10 min.", "Servir."]);
    expect(parseSteps("- Couper\n- Servir").map((x) => x.text)).toEqual(["Couper", "Servir"]);
    expect(parseSteps("")).toEqual([]);
    expect(parseSteps(null)).toEqual([]);
  });
  it("durées : fourchettes, heures, heures et minutes ; températures et grammes ignorés", () => {
    expect(stepTimers("Four 180 °C, 16 à 18 min")).toEqual([16]);
    expect(stepTimers("Doufeu 2 h 30 à feu doux")).toEqual([150]);
    expect(stepTimers("Cuire 1 h puis 1,5 h")).toEqual([60, 90]);
    expect(stepTimers("2 min 30 au micro-ondes")).toEqual([2]);
    expect(stepTimers("Ajouter 200 g de riz, 180 °C")).toEqual([]);
    expect(stepTimers("Laisser reposer 10 minutes")).toEqual([10]);
    expect(stepTimers("1 h 20 g de sucre")).toEqual([60]);
  });
});

describe("vue cuisine : quantités et minuteur", () => {
  it("arrondis de cuisine", () => {
    expect(scaleQuantity(300, "g", 1.5)).toBe(450);
    expect(scaleQuantity(40, "g", 0.5)).toBe(20);
    expect(scaleQuantity(15, "g", 0.5)).toBe(8);
    expect(scaleQuantity(1, "piece", 0.5)).toBe(0.5);
    expect(scaleQuantity(3, "piece", 1.5)).toBe(4.5);
    expect(scaleQuantity(2, "g", 0.1)).toBe(1);
  });
  it("affichage", () => {
    expect(formatQuantity(450, "g")).toBe("450 g");
    expect(formatQuantity(1200, "g")).toBe("1,2 kg");
    expect(formatQuantity(1500, "ml")).toBe("1,5 l");
    expect(formatQuantity(1, "piece")).toBe("1 pièce");
    expect(formatQuantity(2.5, "piece")).toBe("2,5 pièces");
  });
  it("facteur lu dans l'adresse : valeurs proposées seulement", () => {
    expect([parseFactor("1.5"), parseFactor("3"), parseFactor(undefined), parseFactor("0.5")]).toEqual([1.5, 1, 1, 0.5]);
  });
  it("minuteur : reste calculé depuis l'heure de fin (survit à l'arrière-plan)", () => {
    expect(timerRemainingS(10_000, 0)).toBe(10);
    expect(timerRemainingS(10_000, 9_001)).toBe(1);
    expect(timerRemainingS(10_000, 20_000)).toBe(0);
    expect([formatClock(65), formatClock(3725), formatClock(0)]).toEqual(["1:05", "1:02:05", "0:00"]);
  });
});

describe("minuteurs suivis par le serveur", () => {
  const t = (key: string, endsAt: number) => ({ key, label: key, endsAt });
  it("même étape relancée : remplacée ; échus envoyés une fois, trop vieux abandonnés", async () => {
    const { withTimer, splitDueTimers, shortcutTimerUrl } = await import("./cookView");
    expect(withTimer([t("a", 10), t("b", 20)], t("a", 30)).map((x) => [x.key, x.endsAt])).toEqual([["b", 20], ["a", 30]]);
    const r = splitDueTimers([t("vieux", 0), t("du", 3_600_000 - 5_000), t("futur", 3_700_000)], 3_600_000);
    expect(r.due.map((x) => x.key)).toEqual(["du"]);
    expect(r.rest.map((x) => x.key)).toEqual(["futur"]);
    expect(shortcutTimerUrl(" Minuteur FuelMe ", 20)).toBe("shortcuts://run-shortcut?name=Minuteur%20FuelMe&input=text&text=20");
    expect(shortcutTimerUrl("", 20)).toBeNull();
  });
});
