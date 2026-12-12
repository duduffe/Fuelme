import { describe, expect, it } from "vitest";
import { generateWeekMenu, hardCandidates, rankCandidates, type MenuDay, type MenuRecipe } from "./menu";
import { inSeason, isDisliked, isLiked, isRating, isRetired, seasonOf } from "./recipeFeedback";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

const WEEK = "2026-12-14";
let nextId = 1;
const recipe = (p: Partial<MenuRecipe> & Pick<MenuRecipe, "slug">): MenuRecipe => ({
  id: nextId++, title: p.slug, slots: ["diner", "dejeuner"], allowed_colors: ["vert", "jaune", "rouge"],
  office_friendly: true, is_sos: false, protein_main: "poulet", egg_status: "aucun", macros_athlete: { fat_g: 10 },
  yield_athlete_meals: 1, ...p,
});
const colors = (c: DayColor): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: c });
const day = (date: string): MenuDay => ({ date, isOffice: false, colors: colors("vert") });

describe("avis sur les recettes : note, retrait, saisons", () => {
  it("saisons météorologiques ; aucune saison cochée = toute l'année", () => {
    expect(["2026-03-01", "2026-05-31", "2026-06-01", "2026-08-31", "2026-09-01", "2026-11-30", "2026-12-01", "2027-02-28"].map(seasonOf))
      .toEqual(["printemps", "printemps", "ete", "ete", "automne", "automne", "hiver", "hiver"]);
    expect(inSeason({}, "2026-07-01") && inSeason({ seasons: [] }, "2026-07-01") && inSeason({ seasons: null }, "2026-07-01")).toBe(true);
    expect(inSeason({ seasons: ["automne", "hiver"] }, "2026-12-12")).toBe(true);
    expect(inSeason({ seasons: ["automne", "hiver"] }, "2026-07-01")).toBe(false);
  });

  it("notes : 1 et 2 = mal notée, 4 et 5 = bien notée, 3 ou pas de note = neutre", () => {
    expect([1, 2, 3, 4, 5, null].map((rating) => [isDisliked({ rating }), isLiked({ rating })])).toEqual([[true, false], [true, false], [false, false], [false, true], [false, true], [false, false]]);
    expect([0, 1, 5, 6, 2.5, "3"].map(isRating)).toEqual([false, true, true, false, false, false]);
  });

  it("recette retirée (de mon catalogue ou du catalogue général) : jamais proposée ; une base ne se retire pas", () => {
    const a = recipe({ slug: "a" });
    const mine = recipe({ slug: "mine", retired: "mine" });
    const general = recipe({ slug: "general", retired: "general" });
    expect(hardCandidates([a, mine, general], day(WEEK), "diner").map((r) => r.slug)).toEqual(["a"]);
    expect(isRetired({ retired: "mine", kind: "base" })).toBe(false);
    const menu = generateWeekMenu({ weekStart: WEEK, days: Array.from({ length: 7 }, (_, i) => day(addDays(WEEK, i))), recipes: [mine, general], history: [] });
    expect(Object.values(menu).every((d) => d.diner.recipeId === null && d.dejeuner.recipeId === null)).toBe(true);
  });

  it("« à ne proposer qu'en saison » : le bourguignon en hiver, la salade en été, le reste toute l'année", () => {
    const bourguignon = recipe({ slug: "bourguignon", seasons: ["automne", "hiver"] });
    const salade = recipe({ slug: "salade", seasons: ["printemps", "ete"] });
    const poulet = recipe({ slug: "poulet" });
    const all = [bourguignon, salade, poulet];
    expect(hardCandidates(all, day("2026-12-14"), "diner").map((r) => r.slug)).toEqual(["bourguignon", "poulet"]);
    expect(hardCandidates(all, day("2026-07-13"), "diner").map((r) => r.slug)).toEqual(["salade", "poulet"]);
  });

  it("classement : une recette notée 1 ou 2 passe après les autres, une recette notée 5 passe devant à priorités égales", () => {
    const bof = recipe({ slug: "a-bof", rating: 2 });
    const neutre = recipe({ slug: "b-neutre" });
    const top = recipe({ slug: "c-top", rating: 5 });
    const ranked = rankCandidates({ recipes: [bof, neutre, top], day: day(WEEK), slot: "diner", usages: [], seed: WEEK }).map((c) => c.recipe.slug);
    expect(ranked[0]).toBe("c-top");
    expect(ranked[2]).toBe("a-bof");
    // Seule recette possible : une mal notée est quand même servie (jamais de créneau vide pour une note).
    expect(rankCandidates({ recipes: [bof], day: day(WEEK), slot: "diner", usages: [], seed: WEEK }).map((c) => c.recipe.slug)).toEqual(["a-bof"]);
  });
});
