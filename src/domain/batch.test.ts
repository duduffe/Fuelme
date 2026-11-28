import { describe, expect, it } from "vitest";
import { scheduleBatch } from "./batch";
import { RecipeSchema, type RecipeInput } from "./recipe.schema";
import type { Preparation, Starch } from "./shopping";

let n = 0;
const prep = (p: Partial<RecipeInput>, preparations = 1): Preparation => {
  n += 1;
  const recipe = RecipeSchema.parse({
    slug: `r${n}`, title: `Recette ${n}`, slots: ["diner"], allowed_colors: ["vert"], protein_main: "poulet",
    appliance: "wok_inox", prep_active_min: 10, temps_cuisson_autonome_min: 0,
    ingredients: [{ name: "poulet", quantity: 500, unit: "g", store: "ferme_collonges", scope: "famille" }],
    lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 0, fat_g: 8 },
    storage: { mode: "sous_vide", keeps_days: 4, thaw_lead_h: 0 }, ...p,
  });
  return { recipe: { ...recipe, id: n }, occurrences: preparations, preparations };
};
const noStarch = new Map<Starch, number>();
const all = (plan: ReturnType<typeof scheduleBatch>) => plan.phases.flatMap((p) => p.tasks);
const task = (plan: ReturnType<typeof scheduleBatch>, label: string) => all(plan).find((t) => t.label.startsWith(label))!;

describe("ordonnanceur de batch-cooking en 4 phases", () => {
  const doufeu = prep({ title: "Bœuf Doufeu", appliance: "cocotte_doufeu", prep_active_min: 15, temps_cuisson_autonome_min: 180, kids_task: "Éplucher les carottes" });
  const basseTemp = prep({ title: "Filet mignon", appliance: "four_basse_temp", oven_temp_c: 80, temps_cuisson_autonome_min: 150 });
  const airfry = prep({ title: "Poulet Air Fry", appliance: "air_fry", oven_temp_c: 200, temps_cuisson_autonome_min: 20 });
  const wok = prep({ title: "Crevettes wok", appliance: "wok_inox", prep_active_min: 8, temps_cuisson_autonome_min: 0 });
  const mcc = prep({ title: "Dinde MCC", appliance: "monsieur_cuisine", temps_cuisson_autonome_min: 30,
    extra_tasks: [{ label: "Brocoli Varoma", appliance: "monsieur_cuisine", prep_active_min: 2, temps_cuisson_autonome_min: 15 }] });
  const plan = scheduleBatch({ preparations: [wok, airfry, mcc, doufeu, basseTemp], starchCookedG: new Map<Starch, number>([["riz_basmati", 500], ["pomme_de_terre", 400]]) });

  it("4 phases chronologiques : T+0, T+20, T+50, T+75", () => {
    expect(plan.phases.map((p) => [p.phase, p.offsetMin])).toEqual([[1, 0], [2, 20], [3, 50], [4, 75]]);
    expect(task(plan, "Bœuf Doufeu")).toMatchObject({ phase: 1, start: 0 });
    expect(task(plan, "Filet mignon")).toMatchObject({ phase: 1, start: 0 });
    expect(task(plan, "Poulet Air Fry")).toMatchObject({ phase: 2, start: 20 });
    expect(task(plan, "Crevettes wok")).toMatchObject({ phase: 3, start: 50 });
  });

  it("phase 1 triée par cuisson autonome décroissante", () => {
    expect(plan.phases[0]!.tasks.map((t) => t.label)).toEqual(["Bœuf Doufeu", "Filet mignon"]);
  });

  it("four Dual Cook : basse température + 180 °C / Air Fry en même temps (2 cavités)", () => {
    expect(task(plan, "Filet mignon").end).toBeGreaterThan(task(plan, "Poulet Air Fry").start);
  });

  it("un seul Monsieur Cuisine : bol en série (féculent riz, dinde, brocoli), Varoma pour les pommes de terre", () => {
    const bowl = all(plan).filter((t) => t.resource === "mcc_bol").sort((a, b) => a.start - b.start);
    for (let i = 1; i < bowl.length; i++) expect(bowl[i]!.start).toBeGreaterThanOrEqual(bowl[i - 1]!.end);
    expect(task(plan, "Pommes de terre")).toMatchObject({ resource: "mcc_varoma", phase: 2, start: 20, kind: "feculent" });
    expect(task(plan, "Riz basmati").label).toBe("Riz basmati — 500 g cuits pour la semaine");
  });

  it("assemblage décalé après les cuissons longues (Doufeu 3 h)", () => {
    const a = task(plan, "Assembler, peser et mettre sous vide — Bœuf Doufeu");
    expect(a.start).toBeGreaterThanOrEqual(task(plan, "Bœuf Doufeu").end);
    expect(a.phase).toBe(4);
    const w = task(plan, "Assembler, peser et mettre sous vide — Crevettes wok");
    expect(w.start).toBeGreaterThanOrEqual(75);
  });

  it("un seul FoodSaver : mises sous vide en série", () => {
    const vac = all(plan).filter((t) => t.resource === "foodsaver").sort((a, b) => a.start - b.start);
    for (let i = 1; i < vac.length; i++) expect(vac[i]!.start).toBeGreaterThanOrEqual(vac[i - 1]!.end);
  });

  it("ateliers enfants conservés, pesée des féculents en phase 4", () => {
    expect(task(plan, "Bœuf Doufeu").kidsTask).toBe("Éplucher les carottes");
    expect(task(plan, "Portionner et peser les féculents Lego")).toMatchObject({ phase: 4 });
  });

  it("3 plats au four en même temps → le troisième attend une cavité", () => {
    const ovens = [1, 2, 3].map((i) => prep({ title: `Four ${i}`, appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40 }));
    const p = scheduleBatch({ preparations: ovens, starchCookedG: noStarch });
    expect(p.phases[1]!.tasks.map((t) => t.start)).toEqual([20, 20, 70]);
  });

  it("recettes préparées le jour même exclues ; multiplicateur affiché", () => {
    const p = scheduleBatch({ preparations: [prep({ title: "Jour même", batch_cooking: false }), prep({ title: "Double" }, 2)], starchCookedG: noStarch });
    expect(all(p).some((t) => t.label.includes("Jour même"))).toBe(false);
    expect(all(p).some((t) => t.label === "Double (×2)")).toBe(true);
  });

  it("déterministe", () => {
    expect(scheduleBatch({ preparations: [wok, airfry, mcc, doufeu, basseTemp], starchCookedG: new Map([["riz_basmati", 500]]) }))
      .toEqual(scheduleBatch({ preparations: [basseTemp, doufeu, mcc, airfry, wok], starchCookedG: new Map([["riz_basmati", 500]]) }));
  });
});
