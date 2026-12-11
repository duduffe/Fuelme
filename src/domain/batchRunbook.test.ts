import { describe, expect, it } from "vitest";
import type { BatchPlan, BatchTask } from "./batch";
import { batchRunbook, runbookClock, stepPhases } from "./batchRunbook";

describe("étapes d'une fiche réparties pour le batch", () => {
  it("sans marquage : la plus longue durée est la cuisson, la suite est la finition", () => {
    const p = stepPhases({ steps_md: "1. Mixer carottes et oignons, faire revenir 5 min.\n2. Ajouter la viande, 5 min.\n3. Coulis, 20 min à 100 °C.\n4. Répartir, parmesan au moment de servir.", temps_cuisson_autonome_min: 25 });
    expect(p.before.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(p.after.map((s) => s.text)).toEqual(["Répartir, parmesan au moment de servir."]);
  });
  it("marquage [prep] / [cuisson] / [fin] : prioritaire et retiré du texte", () => {
    const p = stepPhases({ steps_md: "[prep] Couper\n[fin] Trancher\n[cuisson] Four 35 min", temps_cuisson_autonome_min: 35 });
    expect(p.before.map((s) => s.text)).toEqual(["Couper", "Four 35 min"]);
    expect(p.after.map((s) => s.text)).toEqual(["Trancher"]);
  });
  it("sans durée : seules les étapes de rangement finales sont la finition ; dans le doute tout reste avant", () => {
    expect(stepPhases({ steps_md: "Assaisonner\nEnfourner\nTrancher, mettre sous vide", temps_cuisson_autonome_min: 40 }).after.map((s) => s.text)).toEqual(["Trancher, mettre sous vide"]);
    expect(stepPhases({ steps_md: "Tout mélanger\nCuire doucement", temps_cuisson_autonome_min: 0 }).after).toEqual([]);
    expect(stepPhases({ steps_md: "", temps_cuisson_autonome_min: 10 })).toEqual({ before: [], after: [] });
  });
});

describe("déroulé du batch", () => {
  const task = (p: Partial<BatchTask> & Pick<BatchTask, "id" | "start" | "end">): BatchTask => ({
    kind: "cuisson", phase: 1, label: p.id, recipeSlug: null, appliance: "four_180", resource: null, activeMin: 10, autonomousMin: 0, ovenTempC: null, kidsTask: null, ...p,
  });
  const plan: Pick<BatchPlan, "phases" | "dishes"> = {
    phases: [
      { phase: 1, offsetMin: 0, title: "", detail: "", tasks: [task({ id: "roti#0", recipeSlug: "roti", label: "Rôti", start: 0, end: 70, activeMin: 10, autonomousMin: 60, ovenTempC: 180 })] },
      { phase: 2, offsetMin: 10, title: "", detail: "", tasks: [task({ id: "starch#riz", kind: "feculent", label: "Riz", start: 10, end: 30, activeMin: 5, autonomousMin: 15 })] },
      { phase: 4, offsetMin: 70, title: "", detail: "", tasks: [task({ id: "roti#assemblage", kind: "assemblage", recipeSlug: "roti", label: "Mettre sous vide — Rôti", start: 70, end: 75, activeMin: 5 })] },
    ],
    dishes: [{ slug: "roti", title: "Rôti", preparations: 1, ingredients: [{ name: "filet mignon", quantity: 800, unit: "g", scope: "famille" }, { name: "filet mignon", quantity: 75, unit: "g", scope: "athlete" }] }],
  };
  const recipes = new Map([["roti", { steps_md: "1. Assaisonner.\n2. Four 180 °C, 60 min.\n3. Trancher, mettre sous vide.", temps_cuisson_autonome_min: 60 }]]);

  it("ordre réel, étapes de la fiche au bon moment, pesées, cuissons en cours et temps morts", () => {
    const r = batchRunbook(plan, recipes);
    expect(r.map((x) => [x.id, x.at, x.kind, x.waitBeforeMin])).toEqual([
      ["roti#0", 0, "cuisson", 0], ["starch#riz", 10, "feculent", 0], ["roti#assemblage", 70, "boite", 55],
    ]);
    expect(r[0]).toMatchObject({ steps: ["Assaisonner.", "Four 180 °C, 60 min."], ingredients: [{ name: "filet mignon", quantity: 875, unit: "g" }], readyAt: 70, running: [], later: ["Trancher, mettre sous vide."] });
    expect(r[1]!.running).toEqual([{ label: "Rôti", readyAt: 70 }]);
    expect(r[2]).toMatchObject({ steps: ["Trancher, mettre sous vide."], ingredients: [], running: [] });
  });

  it("heure réelle à partir de l'heure de début", () => {
    expect([runbookClock("14:00", 0), runbookClock("14:00", 75), runbookClock("23:30", 45)]).toEqual(["14:00", "15:15", "00:15"]);
  });
});
