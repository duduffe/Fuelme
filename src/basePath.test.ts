import { describe, expect, it } from "vitest";
import { normalizeBasePath, withBase } from "./basePath";

describe("hébergement sous un sous-chemin", () => {
  it("sans préfixe : adresses inchangées", () => {
    expect(withBase("/icon.svg", "")).toBe("/icon.svg");
    expect(withBase("/", "")).toBe("/");
  });
  it("avec préfixe : préfixées, racine avec barre finale", () => {
    expect(withBase("/icon.svg", "/api/m/fuelme/app")).toBe("/api/m/fuelme/app/icon.svg");
    expect(withBase("/api/recettes/export", "/x")).toBe("/x/api/recettes/export");
    expect(withBase("/", "/x")).toBe("/x/");
  });
  it("valeur de la variable normalisée", () => {
    expect([undefined, "", " ", "/", "/a/b/", "a/b"].map(normalizeBasePath)).toEqual(["", "", "", "", "/a/b", "/a/b"]);
  });
});
