import { describe, expect, it } from "vitest";
import { normalizeText } from "./text";

describe("normalizeText", () => {
  it("éclate les ligatures (sécurité allergie œufs)", () => {
    expect(normalizeText("Œufs BBC")).toBe("oeufs bbc");
    expect(normalizeText("bœuf")).toBe("boeuf");
    expect(normalizeText("Jaune d’œuf")).toBe("jaune d'oeuf");
  });
  it("retire les accents", () => {
    expect(normalizeText("Épinards Crème Brûlée")).toBe("epinards creme brulee");
  });
});
