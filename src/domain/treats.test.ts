import { describe, expect, it } from "vitest";
import { DEFAULT_REWARDS } from "./motivation";
import { lintRecipe, mealLeucineG } from "./recipe.lint";
import { isTreat, treatFor, TREATS } from "./treats";

describe("plats récompenses", () => {
  it("chaque récompense qui se mange a son plat, les autres n'en ont pas", () => {
    expect(DEFAULT_REWARDS.map((r) => treatFor(r.reward)?.slug ?? null)).toEqual([
      null, null, "recompense-gambas-ail-herbes", null, "recompense-filet-boeuf", "recompense-plateau-fruits-de-mer", null,
    ]);
  });

  it("récompenses saisies à la main : reconnues par leurs mots", () => {
    expect(treatFor("Une bonne viande")?.slug).toBe("recompense-filet-boeuf");
    expect(treatFor("Des GAMBAS grillées")?.slug).toBe("recompense-gambas-ail-herbes");
    expect(treatFor("Une soirée au cinéma")).toBeNull();
  });

  it("dans les cibles : protéines, leucine, 12 g de lipides au plus, toutes les couleurs, partageables avec le conjoint", () => {
    expect(TREATS).toHaveLength(3);
    for (const t of TREATS) {
      expect(isTreat(t)).toBe(true);
      expect(lintRecipe(t)).toEqual([]);
      expect(mealLeucineG(t)).toBeGreaterThanOrEqual(3.2);
      expect(t.macros_athlete.fat_g).toBeLessThanOrEqual(12);
      expect(t).toMatchObject({ slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], egg_status: "aucun", batch_cooking: false });
    }
  });
});
