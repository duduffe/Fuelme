import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import {
  guestMealName, guestsAt, guestSourceLabel, lightenForGuests, partyMeatWeight, partySummary, partyWeight, pruneGuests,
  shareCandidates, shareScore, validateParty, type GuestMeal, type GuestStay,
} from "./guests";
import type { WeekMenu } from "./menu";
import { RecipeFileSchema } from "./recipe.schema";
import { buildShoppingList, DEFAULT_HOUSEHOLD, weekPreparations } from "./shopping";
import type { MealSlot } from "./types";

const h = DEFAULT_HOUSEHOLD;
const stay = (over: Partial<GuestStay> = {}): GuestStay => ({
  id: "s1", label: "Mamie", from: "2026-12-24", to: "2026-12-31", slots: ["dejeuner", "diner"], adults: 2, bigEaters: 0, children: 0, ...over,
});
const meal = (over: Partial<GuestMeal> = {}): GuestMeal => ({
  id: "m1", label: "", date: "2026-12-26", slot: "diner", lighten: false, adults: 2, bigEaters: 0, children: 2, ...over,
});

describe("invités — parts", () => {
  it("adulte 1, gros mangeur 1,3, enfant à la part du foyer (0,8) ou à sa propre part", () => {
    expect(partyWeight({ adults: 2, bigEaters: 1, children: 2 }, h)).toBeCloseTo(2 + 1.3 + 1.6);
    expect(partyWeight({ adults: 0, bigEaters: 0, children: 1, childPortion: 0.5 }, h)).toBeCloseTo(0.5);
  });

  it("viande : adulte = portion « autre adulte » du foyer, enfant = portion enfant (au prorata d'une part différente)", () => {
    expect(partyMeatWeight({ adults: 2, bigEaters: 0, children: 2 }, h)).toBeCloseTo(2 + 1);
    expect(partyMeatWeight({ adults: 0, bigEaters: 1, children: 0 }, h)).toBeCloseTo(1.3);
    expect(partyMeatWeight({ adults: 0, bigEaters: 0, children: 1, childPortion: 0.4 }, h)).toBeCloseTo(0.25);
  });

  it("résumé et validation", () => {
    expect(partySummary({ adults: 1, bigEaters: 2, children: 0 })).toBe("1 adulte, 2 gros mangeurs");
    expect(validateParty({ adults: 0, bigEaters: 0, children: 0 })).toMatch(/au moins un/);
    expect(validateParty({ adults: 2, bigEaters: 0, children: 0, childPortion: 2 })).toMatch(/Part enfant/);
    expect(validateParty({ adults: 2, bigEaters: 0, children: 1 })).toBeNull();
  });

  it("libellés : repas invités et séjour", () => {
    expect(guestMealName(meal())).toBe("dîner de samedi 26/12");
    expect(guestSourceLabel({ kind: "meal", meal: meal() })).toBe("invités du dîner de samedi 26/12");
    expect(guestSourceLabel({ kind: "stay", stay: stay() })).toBe("invités Mamie (24/12 → 31/12)");
  });
});

describe("invités présents à un repas", () => {
  it("séjour : chaque jour de la période, sur les repas choisis, jamais le petit-déjeuner ni la collation", () => {
    const s = [stay({ slots: ["diner"] })];
    expect(guestsAt(s, [], h, "2026-12-24", "diner")).toHaveLength(1);
    expect(guestsAt(s, [], h, "2026-12-31", "diner")).toHaveLength(1);
    expect(guestsAt(s, [], h, "2027-01-01", "diner")).toHaveLength(0);
    expect(guestsAt(s, [], h, "2026-12-25", "dejeuner")).toHaveLength(0);
    expect(guestsAt([stay()], [], h, "2026-12-25", "petit_dejeuner" as MealSlot)).toHaveLength(0);
  });

  it("repas invités : seulement sur son créneau ; se cumule avec un séjour", () => {
    const at = guestsAt([stay()], [meal()], h, "2026-12-26", "diner");
    expect(at.map((g) => g.label)).toEqual(["invités Mamie (24/12 → 31/12)", "invités du dîner de samedi 26/12"]);
    expect(guestsAt([], [meal()], h, "2026-12-26", "dejeuner")).toHaveLength(0);
  });

  it("les invités passés depuis plus de 14 jours sont oubliés", () => {
    expect(pruneGuests([stay({ to: "2026-12-01" }), stay({ to: "2026-12-10" })], "2026-12-20").map((s) => s.to)).toEqual(["2026-12-10"]);
    expect(pruneGuests([meal({ date: "2026-12-05" }), meal()], "2026-12-20")).toHaveLength(1);
  });
});

const seed = RecipeFileSchema.parse(JSON.parse(readFileSync("src/test-fixtures/seed-minimal.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const id = (slug: string) => seed.find((r) => r.slug === slug)!.id;
const pick = (recipeId: number | null) => ({ recipeId, relaxed: [] });
const day = (p: Partial<Record<MealSlot, number | null>>) => ({
  petit_dejeuner: pick(p.petit_dejeuner ?? null), dejeuner: pick(p.dejeuner ?? null), collation: pick(p.collation ?? null), diner: pick(p.diner ?? null),
});

describe("invités dans les courses", () => {
  const FILET = "filet-mignon-basse-temp-moutarde";
  const menu: WeekMenu = { "2026-12-26": day({ diner: id(FILET) }) };
  const base = { household: h, partnerPresent: () => true };
  const list = (guests?: (d: string, s: MealSlot) => ReturnType<typeof guestsAt>) =>
    buildShoppingList({ preparations: weekPreparations(menu, seed, { ...base, ...(guests ? { guests } : {}) }), starchCookedG: new Map() });
  const item = (groups: ReturnType<typeof list>, name: string) => groups.flatMap((g) => g.items).find((i) => i.name.startsWith(name));

  it("le menu ne change pas : seule la part des invités s'ajoute, avec la mention du repas", () => {
    const without = list();
    const withGuests = list((d, s) => guestsAt([], [meal({ children: 0 })], h, d, s));
    // Viande : 900 g pour 4 assiettes + 1 reste → 180 g par assiette ; foyer = 1 + 1 + 2 × 0,5 = 3 assiettes (540 g) + supplément Athlète 120 g.
    expect(item(without, "filet mignon de porc")!.quantity).toBe(660);
    // 2 adultes invités = 2 assiettes de plus (360 g) ; le supplément Athlète ne bouge pas.
    const filet = item(withGuests, "filet mignon de porc")!;
    expect(filet.quantity).toBe(1020);
    expect(filet.sources.some((s) => s.endsWith(" — pour les invités du dîner de samedi 26/12"))).toBe(true);
    expect(filet.guests).toEqual([{ label: "invités du dîner de samedi 26/12", quantity: 360 }]);
    expect(item(without, "filet mignon de porc")!.guests).toBeUndefined();
    // Moutarde (part famille) : 40 g × (3,6 + 2) ÷ 4,6.
    expect(item(withGuests, "moutarde")!.quantity).toBe(Math.ceil((40 * 5.6) / 4.6 / 10) * 10);
  });

  it("séjour : la quantité suit les invités sur toute la période (préparations du batch comprises)", () => {
    const prep = (stays: GuestStay[]) => weekPreparations(menu, seed, { ...base, guests: (d, s) => guestsAt(stays, [], h, d, s) })[0]!;
    expect(prep([]).preparations).toBe(1);
    const big = prep([stay({ adults: 4 })]);
    expect(big.familyFactor).toBeCloseTo(7.6 / 4.6);
    expect(big.preparations).toBe(2);
    expect(big.guestShares).toEqual([{ label: "invités Mamie (24/12 → 31/12)", family: expect.closeTo(4 / 4.6), protein: expect.closeTo(4 / 5) }]);
  });
});

describe("plats à partager", () => {
  const r = (over: Partial<Parameters<typeof shareScore>[0]> = {}) => ({
    appliance: "four_180" as const, starch_included: true, egg_status: "aucun" as const, batch_cooking: false, prep_active_min: 20,
    temps_cuisson_autonome_min: 45, servings_famille: 6, ingredients: [], ...over,
  });

  it("four, plat unique, cuit tout seul, peu de préparation, grande tablée, sans œuf", () => {
    expect(shareScore(r())).toEqual({ score: 8, reasons: ["four", "plat_unique", "cuit_seul", "rapide", "grande_tablee", "partageable"] });
    expect(shareScore(r({ appliance: "wok_inox", starch_included: false, temps_cuisson_autonome_min: 5, prep_active_min: 40, servings_famille: 4 })).score).toBe(1);
  });

  it("un plat d'assemblage (bases du batch) ne se multiplie pas", () => {
    expect(shareScore(r({ ingredients: [{ name: "poulet", quantity: 100, unit: "g", scope: "famille", store: "gms", pantry: false, base: "poulet-cuit" }] as never })).score).toBe(0);
  });

  it("les plus faciles à partager d'abord, l'ordre du menu départage", () => {
    const list = shareCandidates([
      { recipe: { id: 1, ...r({ appliance: "wok_inox", starch_included: false }) } },
      { recipe: { id: 2, ...r() } },
      { recipe: { id: 3, ...r() } },
    ]);
    expect(list.map((c) => [c.recipe.id, c.shareable])).toEqual([[2, true], [3, true], [1, true]]);
  });
});

describe("alléger les autres repas du jour", () => {
  const intake = (p: ReturnType<typeof computeDayPlan>, k: string) => p.intakes.find((i) => i.kind === k)!;

  it("déjeuner au bas de la fourchette de féculents, protéines inchangées ; le repas invités n'est pas touché", () => {
    const plan = computeDayPlan(planInput());
    const light = lightenForGuests(plan, { date: plan.date, slot: "diner", lighten: true });
    expect(intake(light, "dejeuner").starch!.value).toBe(intake(plan, "dejeuner").starch!.range[0]);
    expect(intake(light, "dejeuner").protein).toEqual(intake(plan, "dejeuner").protein);
    expect(intake(light, "dejeuner").notes.at(-1)).toMatch(/^Allégé pour le repas invités du dîner/);
    expect(intake(light, "petit_dejeuner").notes.at(-1)).toMatch(/ni huile ni beurre/);
    expect(intake(light, "diner")).toEqual(intake(plan, "diner"));
    expect(intake(light, "collation")).toEqual(intake(plan, "collation"));
  });

  it("option désactivée ou autre jour : plan inchangé", () => {
    const plan = computeDayPlan(planInput());
    expect(lightenForGuests(plan, { date: plan.date, slot: "diner", lighten: false })).toBe(plan);
    expect(lightenForGuests(plan, { date: "2026-12-02", slot: "diner", lighten: true })).toBe(plan);
  });

  it("l'effort prime : rien d'allégé un Jour Rouge", () => {
    const plan = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "ride", durationMin: 180, tssPlanned: 160, startTime: "09:00" })], tomorrow: [] } }));
    expect(plan.lunchColor).toBe("rouge");
    const light = lightenForGuests(plan, { date: plan.date, slot: "diner", lighten: true });
    expect(intake(light, "dejeuner")).toEqual(intake(plan, "dejeuner"));
  });
});
