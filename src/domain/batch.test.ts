import { describe, expect, it } from "vitest";
import { BATCH_WORK_MAX_MIN, batchFits, batchLoad, batchWork, ovenHalvesAgree, schedule, scheduleBatch, withMidweek, type BatchPlan, type BatchTask } from "./batch";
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

  it("4 phases dans l'ordre : cuissons longues d'abord, puis simultanées, saisies, mises en boîte", () => {
    expect(plan.phases.map((p) => p.phase)).toEqual([1, 2, 3, 4]);
    const offsets = plan.phases.map((p) => p.offsetMin);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(task(plan, "Bœuf Doufeu")).toMatchObject({ phase: 1, start: 0 });
    expect(task(plan, "Filet mignon").phase).toBe(1);
    expect(task(plan, "Poulet Air Fry").phase).toBe(2);
    expect(task(plan, "Crevettes wok").phase).toBe(3);
  });

  it("une seule cuisinière : les temps actifs ne se chevauchent jamais", () => {
    const active = all(plan).filter((t) => t.activeMin > 0).sort((a, b) => a.start - b.start);
    for (let i = 1; i < active.length; i++) expect(active[i]!.start, active[i]!.label).toBeGreaterThanOrEqual(active[i - 1]!.start + active[i - 1]!.activeMin);
    expect(plan.activeMin).toBe(active.reduce((s, t) => s + t.activeMin, 0));
  });

  it("travail cumulé, moment où tout est lancé, mises en boîte tardives", () => {
    // 15 + 10 + 10 + 10 + 8 + 2 (cuissons) + 5 + 5 (féculents) + 5 × 5 (boîtes) + 10 (pesée féculents)
    expect(plan.activeMin).toBe(100);
    // Le Varoma occupe le bol : une cuisson peut attendre un appareil, le dernier lancement dépasse alors le travail cumulé.
    expect(plan.launchedMin).toBeLessThanOrEqual(plan.totalMin);
    expect(plan.launchedMin).toBe(Math.max(...all(plan).filter((t) => t.kind !== "assemblage").map((t) => t.start + t.activeMin)));
    // Les cuissons longues finissent seules : leurs mises en boîte arrivent après, la durée totale dépasse le travail.
    // 232 et non 200 : le filet mignon à 80 °C attend que l'Air Fry à 200 °C soit sorti.
    expect(plan.totalMin).toBe(232);
    expect(plan.lateMin).toBeGreaterThanOrEqual(10);
  });

  it("phase 1 triée par cuisson autonome décroissante", () => {
    expect(plan.phases[0]!.tasks.map((t) => t.label)).toEqual(["Bœuf Doufeu", "Filet mignon"]);
  });

  it("four coupé en deux : les écarts de température permis par la notice", () => {
    const together = [[180, 200], [160, 200], [100, 120], [180, 180], [80, 100]] as const;
    const apart = [[80, 200], [80, 180], [100, 180], [120, 180], [140, 200]] as const;
    for (const [a, b] of together) expect([a, b, ovenHalvesAgree(a, b), ovenHalvesAgree(b, a)]).toEqual([a, b, true, true]);
    for (const [a, b] of apart) expect([a, b, ovenHalvesAgree(a, b), ovenHalvesAgree(b, a)]).toEqual([a, b, false, false]);
  });

  it("four : 180 °C et Air Fry ensemble, l'Air Fry en haut ; un rôti à 80 °C attend, ou passe avant", () => {
    const roast = prep({ title: "Poulet 180", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 25 });
    const both = scheduleBatch({ preparations: [roast, airfry], starchCookedG: noStarch });
    const [a, b] = [task(both, "Poulet 180"), task(both, "Poulet Air Fry")];
    expect(Math.min(a.end, b.end)).toBeGreaterThan(Math.max(a.start, b.start));
    expect([a.unit, b.unit]).toEqual([1, 0]);
    const [slow, hot] = [task(plan, "Filet mignon"), task(plan, "Poulet Air Fry")];
    expect(slow.start >= hot.end || hot.start >= slow.end).toBe(true);
  });

  it("un accompagnement marqué « first » cuit avant le plat qui l'attend", () => {
    const side = { label: "Lentilles", appliance: "monsieur_cuisine" as const, prep_active_min: 2, temps_cuisson_autonome_min: 30 };
    const gratin = (first: boolean) => scheduleBatch({ preparations: [prep({ title: "Gratin", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 35, extra_tasks: [first ? { ...side, first } : side] })], starchCookedG: noStarch });
    expect(task(gratin(false), "Gratin").start).toBe(0);
    expect(task(gratin(true), "Gratin").start).toBeGreaterThanOrEqual(task(gratin(true), "Lentilles").end);
  });

  it("jamais sous vide brûlant : 15 min de repos après la cuisson ; en boîtes, tout de suite", () => {
    const dish = (mode: "sous_vide" | "frigo") => scheduleBatch({ preparations: [prep({ title: "Plat", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40, storage: { mode, keeps_days: 4, thaw_lead_h: 0 } })], starchCookedG: noStarch });
    const wait = (p: ReturnType<typeof scheduleBatch>) => all(p).find((t) => t.kind === "assemblage")!.start - task(p, "Plat").end;
    expect([wait(dish("sous_vide")), wait(dish("frigo"))]).toEqual([15, 0]);
  });

  it("batch en cours : ce qui cuit garde son appareil, à l'heure où il finira vraiment", () => {
    const t = (id: string, resource: BatchTask["resource"], over: Partial<BatchTask> = {}): BatchTask =>
      ({ id, kind: "cuisson", phase: 2, label: id, recipeSlug: id, appliance: resource === "four" ? "four_180" : "monsieur_cuisine", resource, start: 0, end: 0, activeMin: 5, autonomousMin: 20, ovenTempC: 180, kidsTask: null, ...over });
    // Le plat d'avant a pris du retard : son bol n'est libre qu'à 48 min.
    const running = [t("soupe", "mcc_bol", { start: 10, end: 48 })];
    const next = schedule([t("chili", "mcc_bol"), t("poulet", "four"), t("boites", null, { kind: "assemblage", phase: 4, autonomousMin: 0, after: ["soupe"] })], { cookFree: 20, placed: running });
    expect(next.map((x) => [x.id, x.start])).toEqual([["poulet", 20], ["chili", 48], ["boites", 53]]);
  });

  it("un seul Monsieur Cuisine : bol en série (féculent riz, dinde, brocoli), Varoma pour les pommes de terre", () => {
    const bowl = all(plan).filter((t) => t.resource === "mcc_bol").sort((a, b) => a.start - b.start);
    for (let i = 1; i < bowl.length; i++) expect(bowl[i]!.start).toBeGreaterThanOrEqual(bowl[i - 1]!.end);
    expect(task(plan, "Pommes de terre")).toMatchObject({ resource: "mcc_bol", phase: 2, kind: "feculent" });
    expect(task(plan, "Riz basmati").label).toBe("Riz basmati — 500 g cuits pour la semaine");
  });

  it("mise en boîte après la fin des cuissons du plat (Doufeu 3 h)", () => {
    const a = task(plan, "Assembler, peser et mettre sous vide — Bœuf Doufeu");
    expect(a.start).toBeGreaterThanOrEqual(task(plan, "Bœuf Doufeu").end);
    expect(a.phase).toBe(4);
    const w = task(plan, "Assembler, peser et mettre sous vide — Crevettes wok");
    expect(w.start).toBeGreaterThanOrEqual(task(plan, "Crevettes wok").end);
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
    // Deux cavités : lancés à T+0 et T+10 (10 min de travail chacun), le troisième quand la première se libère.
    expect(p.phases[1]!.tasks.map((t) => t.start)).toEqual([0, 10, 50]);
  });

  it("recettes préparées le jour même exclues ; multiplicateur affiché", () => {
    const p = scheduleBatch({ preparations: [prep({ title: "Jour même", batch_cooking: false }), prep({ title: "Double" }, 2)], starchCookedG: noStarch });
    expect(all(p).some((t) => t.label.includes("Jour même"))).toBe(false);
    expect(all(p).some((t) => t.label === "Double (×2)")).toBe(true);
  });

  it("charge d'un batch (générateur de menu) = celle du plan affiché ; objectif de 2 h", () => {
    const dishes = [doufeu, basseTemp, airfry, mcc].map((p) => p.recipe);
    const load = batchLoad(dishes, ["riz_basmati", "pomme_de_terre", "riz_basmati"]);
    const shown = scheduleBatch({ preparations: [doufeu, basseTemp, airfry, mcc], starchCookedG: new Map<Starch, number>([["riz_basmati", 500], ["pomme_de_terre", 400]]) });
    expect(load).toEqual({ activeMin: shown.activeMin, launchedMin: shown.launchedMin, totalMin: shown.totalMin });
    expect(batchFits(load, BATCH_WORK_MAX_MIN)).toBe(true);
    expect(batchFits(load, load.activeMin - 1)).toBe(false);
    // Deux plats sur l'unique Doufeu : le second ne peut être lancé qu'après 3 h → hors objectif, même si le travail cumulé tient.
    const second = prep({ title: "Chili Doufeu", appliance: "cocotte_doufeu", prep_active_min: 15, temps_cuisson_autonome_min: 120 });
    const two = batchLoad([doufeu.recipe, second.recipe], []);
    expect(two.activeMin).toBeLessThan(BATCH_WORK_MAX_MIN);
    expect(batchFits(two, BATCH_WORK_MAX_MIN)).toBe(false);
  });

  it("ce qu'un batch demande : son travail, ou l'heure du dernier lancement ; une fin de cuisson après 5 h dépasse aussi l'objectif", () => {
    expect(batchWork({ activeMin: 125, launchedMin: 95, totalMin: 160 }, 135)).toBe(125);
    expect(batchWork({ activeMin: 125, launchedMin: 160, totalMin: 235 }, 135)).toBe(160);
    expect(batchWork({ activeMin: 100, totalMin: 300 }, 135)).toBe(100);
    expect(batchWork({ activeMin: 100, totalMin: 320 }, 135)).toBe(155);
  });

  it("une suite le mercredi : seulement si le dimanche dépasse l'objectif sans elle, et s'il y gagne au moins un quart d'heure", () => {
    const sunday = (activeMin: number, launchedMin = 0, totalMin = 200): BatchPlan => ({ phases: [], activeMin, launchedMin, totalMin });
    const pick = (alone: BatchPlan, shared: BatchPlan | undefined) => withMidweek(alone, () => shared, 135) === shared;
    expect(pick(sunday(145, 160), sunday(135, 105))).toBe(true);
    expect(pick(sunday(145), sunday(131))).toBe(false);
    expect(pick(sunday(135, 95), sunday(90))).toBe(false);
    // Une cuisson qui finit seule après 5 h n'est pas une raison d'y revenir le mercredi.
    expect(pick(sunday(120, 120, 320), sunday(100, 100, 290))).toBe(false);
    // Mercredi pris : tout reste au dimanche.
    expect(withMidweek(sunday(160), () => undefined, 135)).toMatchObject({ activeMin: 160 });
  });

  it("déterministe", () => {
    expect(scheduleBatch({ preparations: [wok, airfry, mcc, doufeu, basseTemp], starchCookedG: new Map([["riz_basmati", 500]]) }))
      .toEqual(scheduleBatch({ preparations: [basseTemp, doufeu, mcc, airfry, wok], starchCookedG: new Map([["riz_basmati", 500]]) }));
  });
});
