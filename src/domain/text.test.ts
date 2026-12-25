import { describe, expect, it } from "vitest";
import { de, listed, normalizeText } from "./text";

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

describe("listed", () => {
  it("des virgules, puis « et »", () => {
    expect([[], ["lundi"], ["lundi", "mardi"], ["lundi", "mardi", "jeudi"]].map(listed)).toEqual(["", "lundi", "lundi et mardi", "lundi, mardi et jeudi"]);
  });
});

describe("de", () => {
  it("s'élide devant une voyelle ou un h muet, pas devant « haricots » ni « yaourt »", () => {
    for (const [name, text] of [
      ["skyr 0 %", "de skyr 0 %"], ["huile d'olive", "d'huile d'olive"], ["œufs", "d'œufs"], ["épinards", "d'épinards"],
      ["haricots verts", "de haricots verts"], ["yaourt", "de yaourt"], ["filets de poulet", "de filets de poulet"],
    ]) expect(de(name!)).toBe(text);
  });
});
