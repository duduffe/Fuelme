import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dishText, starchText } from "./batchSteps";
import { RecipeSchema, type Recipe } from "./recipe.schema";

const { recipes } = JSON.parse(readFileSync("./seed_recipes.json", "utf8")) as { recipes: unknown[] };
const catalog = recipes.map((r) => RecipeSchema.parse(r)).filter((r) => r.batch_cooking !== false);
const texts = catalog.map((r) => ({ r, t: dishText(r) }));
const recipe = (over: Partial<Recipe>) => ({ title: "Plat", steps_md: "", appliance: "monsieur_cuisine" as const, temps_cuisson_autonome_min: 25, extra_tasks: [], ...over });

describe("les fiches du batch, une par une", () => {
  it("chaque cuisson a de quoi être lancée", () => {
    expect(texts.length).toBeGreaterThan(80);
    expect(texts.flatMap(({ r, t }) => t.cookings.flatMap((c, i) => (c.launch.length > 0 ? [] : [`${r.slug}#${i}`])))).toEqual([]);
  });

  it("rien à choisir, ni durée approximative, ni consigne de rangement : les boîtes ont leurs propres lignes", () => {
    const orders = texts.flatMap(({ r, t }) => [...t.cookings.flatMap((c) => [...c.launch, ...c.midway.map((m) => m.text), ...c.closing]), ...t.finish].map((text) => `${r.slug} : ${text}`));
    expect(orders.filter((o) => /\bou\b|facultatif|au choix|\d+ ?(?:à|–) ?\d+ ?(?:min|h)/i.test(o))).toEqual([]);
    expect(orders.filter((o) => /frigo|congél|congelateur|J\+\d|sachets? de|(?:un|deux) dîner|leucine/i.test(o))).toEqual([]);
  });

  it("la boîte est complète : rien à ajouter au moment du repas", () => {
    expect(texts.flatMap(({ r, t }) => t.serving.map((text) => `${r.slug} : ${text}`))).toEqual([]);
  });

  it("un ajout tombe toujours pendant la cuisson, et la cuisson ne dure jamais plus que dans le plan", () => {
    for (const { r, t } of texts)
      t.cookings.forEach((c, i) => {
        const planned = i === 0 ? r.temps_cuisson_autonome_min : r.extra_tasks[i - 1]!.temps_cuisson_autonome_min;
        expect(c.minutes, r.slug).toBeLessThanOrEqual(planned);
        for (const m of c.midway) expect(m.beforeEndMin, r.slug).toBeLessThanOrEqual(c.minutes);
      });
  });

  it("four : la température écrite est celle que le four reçoit", () => {
    for (const { r, t } of texts) {
      if (!["four_180", "four_basse_temp", "air_fry"].includes(r.appliance)) continue;
      const written = [...t.cookings[0]!.launch.join(" ").matchAll(/(\d{2,3}) ?°C(?! à cœur)/g)].map((m) => Number(m[1]));
      expect(written, r.slug).toContain(r.oven_temp_c);
    }
  });
});

describe("dishText", () => {
  it("lancement, ajout avant la fin, ce qui se fait dans le bol, puis le repas", () => {
    const t = dishText(recipe({
      steps_md: "Oignons 3 min dans le bol, puis la dinde 5 min.\nTomates, épices : 25 min à 100 °C.\nHaricots rouges rincés 5 min avant la fin.\nCrème et moutarde en fin de cuisson.\nPots de 2 portions, au frigo J+3.\nServir avec un trait de citron.",
    }));
    expect(t.cookings[0]).toEqual({
      minutes: 25, launch: ["Oignons 3 min dans le bol, puis la dinde 5 min.", "Tomates, épices : 25 min à 100 °C."],
      midway: [{ beforeEndMin: 5, text: "Ajoute : haricots rouges rincés, 5 min de plus." }], closing: ["Ajoute : crème et moutarde."],
    });
    expect(t).toMatchObject({ finish: [], serving: ["Servir avec un trait de citron."] });
  });
  it("une cuisson de plus au Varoma : l'eau, ce qui va dans le panier, et le temps du minuteur", () => {
    const t = dishText(recipe({ steps_md: "Dinde : 25 min à 100 °C.", extra_tasks: [{ label: "Brocoli vapeur (Varoma)", appliance: "monsieur_cuisine", prep_active_min: 2, temps_cuisson_autonome_min: 22, oven_temp_c: null }] }));
    expect(t.cookings[1]!.launch).toEqual(["Verse 1 L d'eau chaude dans le bol du Monsieur Cuisine, mets dans le Varoma : brocoli.", "Vapeur : 22 min."]);
  });
  it("durée lue sur la fiche quand le plan compte aussi la mise en route", () => {
    expect(dishText(recipe({ steps_md: "Viande 5 min, puis coulis : 20 min à 100 °C." })).cookings[0]!.minutes).toBe(20);
  });
});

describe("starchText", () => {
  it("du poids cru à l'égouttage, l'eau qui bout comprise", () => {
    const rice = starchText("riz_basmati", 1200, false);
    expect(rice.launch).toEqual(["Remplis une grande casserole d'eau, sale-la, couvre, feu fort."]);
    expect(rice.midway).toEqual([{ beforeEndMin: 12, text: expect.stringMatching(/^L'eau bout : verse 1.200 g de riz basmati rincé, sans couvercle\.$/) }]);
    expect(rice.closing).toEqual(["Éteins et égoutte le riz."]);
    expect(rice.minutes).toBeGreaterThan(12);
  });
  it("pommes de terre : au Varoma, à l'eau quand il y en a trop", () => {
    expect(starchText("pomme_de_terre", 500, false).launch.join(" ")).toContain("dans le Varoma");
    expect(starchText("pomme_de_terre", 1500, true).launch.join(" ")).toContain("dans une casserole");
  });
});
