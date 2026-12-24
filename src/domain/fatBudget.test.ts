import { describe, expect, it } from "vitest";
import { dayFats, fatText, oilMargin, oilShareG, withFats } from "./fatBudget";

describe("Marge Huile Crue (cadre Riché : 75 g visés, plafond 80 g, 2 c. à s. d'oméga-3)", () => {
  it("cible 75 g : une cuillère d'huile à midi, une le soir, le reste en noix à la collation, sans rien au choix", () => {
    const a = oilMargin({ petit_dejeuner: 3, dejeuner: 12, collation: 9, diner: 14 }, []);
    // 75 − 38 = 37 g à ajouter : 20 g d'huile + 25 g de noix (16,3 g).
    expect(a).toMatchObject({
      sumFatG: 38, marginG: 37, status: "huile",
      parts: [
        { slot: "dejeuner", oilTbsp: 1, nutsG: 0, fatG: 10 },
        { slot: "collation", oilTbsp: 0, nutsG: 25, fatG: 16.3 },
        { slot: "diner", oilTbsp: 1, nutsG: 0, fatG: 10 },
      ],
      text: "Bons lipides du jour : 1 c. à soupe d'huile de colza au déjeuner, 25 g de noix à la collation, 1 c. à soupe d'huile de colza au dîner",
    });
    expect(a!.text).not.toMatch(/ ou |~|–/);
  });
  it("au moins 2 c. à s. (oméga-3) tant que le plafond de 80 g le permet", () => {
    expect(oilMargin({ dejeuner: 30, diner: 30 }, [])!.parts.map((p) => p.oilTbsp)).toEqual([1, 1]);
    expect(oilMargin({ dejeuner: 35, diner: 31 }, [])!.parts.map((p) => p.oilTbsp)).toEqual([0.5, 0.5]);
  });
  it("créneau allégé exclu de la répartition (rattrapage au dîner)", () => {
    // Ni collation ni petit-déjeuner au menu : tout en huile, au dîner.
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["dejeuner"])!.parts.map((p) => p.slot)).toEqual(["diner"]);
    expect(oilMargin({ petit_dejeuner: 9, dejeuner: 8, collation: 9, diner: 10 }, ["dejeuner"])!.parts).toMatchObject([{ slot: "collation", nutsG: 30 }, { slot: "diner", oilTbsp: 2 }]);
    expect(oilMargin({ dejeuner: 8, diner: 10 }, ["dejeuner", "diner"])).toMatchObject({ status: "quota", parts: [], text: "Repas allégés aujourd'hui (grosse séance) : pas d'huile ajoutée" });
  });
  it("collation juste avant une séance : les noix passent au petit-déjeuner", () => {
    const meals = { petit_dejeuner: 3, dejeuner: 12, collation: 9, diner: 14 };
    expect(oilMargin(meals, [], [70, 80], ["collation"])!.parts).toMatchObject([{ slot: "petit_dejeuner", nutsG: 25 }, { slot: "dejeuner" }, { slot: "diner" }]);
    // Plus aucune prise pour les noix : tout en huile, réparti midi et soir.
    expect(oilMargin(meals, [], [70, 80], ["collation", "petit_dejeuner"])!.parts.map((p) => [p.slot, p.oilTbsp])).toEqual([["dejeuner", 2], ["diner", 1.5]]);
  });
  it("jamais au-dessus du plafond, toujours dans la plage du jour dès qu'il reste de la place", () => {
    for (const range of [[60, 65], [60, 70], [65, 70], [70, 80]] as const)
      for (let sum = 16; sum <= range[0] - 20; sum += 0.7) {
        const a = oilMargin({ petit_dejeuner: sum / 4, dejeuner: sum / 4, collation: sum / 4, diner: sum / 4 }, [], range)!;
        const total = a.sumFatG + a.parts.reduce((t, p) => t + p.fatG, 0);
        expect(total, `${range} ${sum}`).toBeGreaterThanOrEqual(range[0]);
        expect(total, `${range} ${sum}`).toBeLessThanOrEqual(range[1] + 0.1);
        for (const p of a.parts) expect(p.nutsG === 0 || p.nutsG >= 10, `${range} ${sum}`).toBe(true);
      }
  });
  it("déjeuner ET dîner allégés : rattrapage en noix loin de la séance, compté dans l'apport", () => {
    const a = oilMargin({ petit_dejeuner: 9, dejeuner: 8, collation: 7, diner: 10 }, ["dejeuner", "diner"]);
    // 75 − 34 = 41 g de lipides manquants : 65 g de noix (42 g), partagées entre le petit-déjeuner et la collation.
    expect(a).toMatchObject({ status: "noix", parts: [{ slot: "petit_dejeuner", nutsG: 30 }, { slot: "collation", nutsG: 35 }] });
    expect(oilShareG(a, "petit_dejeuner")).toBe(19.5);
    expect(oilShareG(a, "dejeuner")).toBe(0);
    // Petit-déjeuner lui aussi allégé : tout à la collation.
    expect(oilMargin({ petit_dejeuner: 9, dejeuner: 8, collation: 7, diner: 10 }, ["petit_dejeuner", "dejeuner", "diner"])).toMatchObject({ status: "noix", parts: [{ slot: "collation", nutsG: 40 }] });
  });
  it("moins d'une demi-cuillère sous le plafond : quota atteint", () => {
    expect(oilMargin({ dejeuner: 40, diner: 36 }, [])).toMatchObject({ status: "quota", parts: [], text: "Les plats du jour apportent déjà assez de lipides : pas d'huile ajoutée" });
    expect(oilMargin({ dejeuner: 40, diner: 40 }, [])).toMatchObject({ status: "quota" });
  });
  it("au-delà de 80 g : alerte surplus", () => {
    expect(oilMargin({ dejeuner: 42, diner: 41 }, [])).toMatchObject({ status: "surplus", text: "Surplus lipides (+3 g)" });
  });
  it("aucun plat, ou menu incomplet (sans déjeuner ou dîner) : pas de consigne", () => {
    expect(oilMargin({}, [])).toBeNull();
    expect(oilMargin({ petit_dejeuner: 8 }, [])).toBeNull();
    expect(oilMargin({ petit_dejeuner: 8, dejeuner: 10 }, [])).toBeNull();
  });
});

describe("huile et noix par repas (figées à la validation)", () => {
  it("chaque repas porte sa part exacte ; pas de consigne : 0", () => {
    const a = oilMargin({ petit_dejeuner: 10, dejeuner: 12, collation: 8, diner: 10 }, []);
    expect([oilShareG(a, "petit_dejeuner"), oilShareG(a, "dejeuner"), oilShareG(a, "collation"), oilShareG(a, "diner")]).toEqual([0, 10, 16.3, 10]);
    const light = oilMargin({ petit_dejeuner: 10, dejeuner: 12, collation: 8, diner: 10 }, ["diner"]);
    expect([oilShareG(light, "dejeuner"), oilShareG(light, "diner")]).toEqual([20, 0]);
    expect(oilShareG(oilMargin({ dejeuner: 40, diner: 40 }, []), "dejeuner")).toBe(0);
    expect(oilShareG(null, "dejeuner")).toBe(0);
  });

  it("écrite comme on la mesure", () => {
    expect([0.5, 1, 1.5, 2].map((oilTbsp) => fatText({ oilTbsp, nutsG: 0 }))).toEqual(["½ c. à soupe d'huile de colza", "1 c. à soupe d'huile de colza", "1 ½ c. à soupe d'huile de colza", "2 c. à soupe d'huile de colza"]);
    expect(fatText({ oilTbsp: 1, nutsG: 20 })).toBe("1 c. à soupe d'huile de colza et 20 g de noix");
  });

  it("posée sur le plan : quantité, `null` quand il n'y a rien à ajouter, absente sans menu complet", () => {
    const meal = (kind: string, notes: string[] = []) => ({ kind, lowFat: false, notes });
    const dish = (fat_g: number) => ({ macros_athlete: { fat_g } });
    const plan = { intakes: [meal("petit_dejeuner"), meal("dejeuner"), meal("collation", ["Avancée avant « Vélo » (prévue à 16:30)"]), meal("diner"), meal("shaker")] };
    const recipes = { petit_dejeuner: dish(8), dejeuner: dish(8), collation: dish(12), diner: dish(10) };
    expect(withFats(plan, recipes).intakes.map((i) => (i as { fat?: { oilTbsp: number; nutsG: number } | null }).fat)).toMatchObject([{ nutsG: 25 }, { oilTbsp: 1 }, null, { oilTbsp: 1 }, undefined].map((x) => x as never));
    // Déjeuner acheté tout prêt : complet, son huile passe au dîner.
    expect(dayFats(plan, { ...recipes, dejeuner: { ...dish(8), sos_kind: "secours_bureau" } })!.parts.filter((p) => p.oilTbsp > 0)).toMatchObject([{ slot: "diner", oilTbsp: 2 }]);
    expect(dayFats(plan, { dejeuner: dish(8) })).toBeNull();
    expect(withFats(plan, { dejeuner: dish(8) })).toBe(plan);
  });
});
