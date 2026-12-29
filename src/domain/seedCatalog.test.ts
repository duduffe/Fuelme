import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COOKED_STARCH_CARB_RATIO, DAILY_PLATE_CARBS, DAIRY_DESSERT_PREFIX, DAY_TARGETS, FAT, KIND_OF_COLOR, PROTEIN, STARCH_PER_MEAL } from "./constants";
import { BATCH_WORK_MAX_MIN, batchLoad } from "./batch";
import { baseReferenceIssues, catalogEntry } from "./bases";
import { FAT_BUDGET, oilMargin, oilShareG } from "./fatBudget";

const MEALS = ["petit_dejeuner", "dejeuner", "collation", "diner"] as const;
import { eveningWorkMin, generateWeekMenu, emptySlots, hardCandidates, isAssembly, isRiceMeal, menuUsages, slotCarbTargets, weekBatchLoad, type MenuDay } from "./menu";
import { raceIssues, richeProfile } from "./riche";
import { lintRecipe, mealLeucineG } from "./recipe.lint";
import { RecipeFileSchema } from "./recipe.schema";
import { canonicalName } from "./ingredientCanon";
import { parseSteps, stepTimers } from "./cookView";
import { isRawProtein } from "./rawFood";
import { hardBoiledEggs } from "./eveningTasks";
import { normalizeText, oneWay } from "./text";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

/** Catalogue de départ livré avec l'application : il doit suffire à une vraie semaine, dans les cibles. */
const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const plain = catalog.filter((r) => !r.is_sos);
const bySlug = new Map(catalog.map((r) => [r.slug, r]));
const byId = new Map(catalog.map((r) => [r.id, r]));
const WEEK = "2026-12-07";
const hardBoiled = (r: (typeof catalog)[number]) => hardBoiledEggs([r]) !== null;
const colors = (c: DayColor, dinner: DayColor = c): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: dinner });
const week = (cs: DayColor[], office = [true, true, true, true, true, false, false]): MenuDay[] =>
  cs.map((c, i) => ({
    date: addDays(WEEK, i), isOffice: office[i]!, colors: colors(c), partnerPresent: { dejeuner: !office[i], diner: true },
    carbs: slotCarbTargets(DAILY_PLATE_CARBS[c], { dejeuner: STARCH_PER_MEAL[c].value, diner: STARCH_PER_MEAL[c].value }, COOKED_STARCH_CARB_RATIO),
  }));

describe("catalogue de départ (seed_recipes.json)", () => {
  it("aucun fruit séché, ni muesli qui en contient (Athlète, 29 décembre 2026) ; les dattes restent permises dans une barre", () => {
    const dried = /\b(dattes?|pruneaux?|raisins?|figues?|cranberr(y|ies)|canneberges?|muesli|granola)\b|\b(abricots?|bananes?|pommes?|mangues?|fruits?) (secs?|seche?e?s?)\b/;
    const found = catalog.flatMap((r) =>
      [r.title, r.steps_md, ...r.ingredients.map((i) => i.name)].map(normalizeText)
        .map((t) => (/\bbarres?\b/.test(normalizeText(r.title)) ? t.replace(/\bdattes?\b/g, "") : t))
        .filter((t) => dried.test(t)).map((t) => `${r.slug} : ${t}`));
    expect(found).toEqual([]);
  });

  it("valide, sans avertissement de protéines, assez fourni pour chaque type de repas", () => {
    expect(plain.length).toBeGreaterThanOrEqual(28);
    const count = (s: MealSlot) => plain.filter((r) => r.slots.includes(s)).length;
    expect(count("petit_dejeuner")).toBeGreaterThanOrEqual(6);
    expect(count("collation")).toBeGreaterThanOrEqual(5);
    expect(count("diner")).toBeGreaterThanOrEqual(14);
    expect(count("dejeuner")).toBeGreaterThanOrEqual(12);
    const proteinWarnings = plain.flatMap((r) => lintRecipe(r).filter((w) => w.path.join(".") === "macros_athlete.protein_g").map((w) => `${r.slug}: ${w.message}`));
    expect(proteinWarnings).toEqual([]);
    // Chaque couleur a des petits-déjeuners et des collations ; assez de plats pauvres en graisses avant une grosse séance.
    for (const c of ["vert", "jaune", "rouge"] as const) {
      expect(plain.filter((r) => r.slots.includes("petit_dejeuner") && r.allowed_colors.includes(c)).length, c).toBeGreaterThanOrEqual(3);
      expect(plain.filter((r) => r.slots.includes("collation") && r.allowed_colors.includes(c)).length, c).toBeGreaterThanOrEqual(3);
    }
    expect(plain.filter((r) => r.slots.includes("diner") && r.macros_athlete.fat_g <= FAT.lowFatMealMaxG).length).toBeGreaterThanOrEqual(8);
  });

  it("seuil de leucine : chaque repas ET chaque collation au-dessus de 3,2 g, avec 35 à 42 g de protéines ; shaker aussi", () => {
    for (const r of plain.filter((x) => x.kind !== "base")) {
      // Repas complet : la fiche (laitage en dessert compris) + le féculent servi à côté d'un plat.
      const leu = mealLeucineG(r);
      expect(leu, `${r.slug} : leucine renseignée`).toBeDefined();
      expect(leu!, r.slug).toBeGreaterThanOrEqual(PROTEIN.leucineMinG);
      expect(r.macros_athlete.protein_g, r.slug).toBeGreaterThanOrEqual(PROTEIN.mainMeal.range[0]);
      expect(r.macros_athlete.protein_g, r.slug).toBeLessThanOrEqual(PROTEIN.mainMeal.range[1]);
    }
    expect(PROTEIN.collation).toEqual(PROTEIN.mainMeal);
    // Shaker post-effort, même au réglage le plus bas : isolat de whey, 11 à 12 % de leucine dans les protéines.
    expect(PROTEIN.shakerSetting.min * 0.11).toBeGreaterThanOrEqual(PROTEIN.leucineMinG);
  });

  it("leucine par un laitage plutôt que par plus de viande : plats à 45 g de protéines au plus, dessert dans l'assiette de l'Athlète seulement", () => {
    const mains = plain.filter((r) => r.kind !== "base" && (r.slots.includes("dejeuner") || r.slots.includes("diner")));
    const withDessert = mains.filter((r) => r.ingredients.some((i) => i.name.startsWith(DAIRY_DESSERT_PREFIX)));
    expect(withDessert.length).toBeGreaterThanOrEqual(20);
    for (const r of withDessert) {
      const d = r.ingredients.find((i) => i.name.startsWith(DAIRY_DESSERT_PREFIX))!;
      expect(d.scope, r.slug).toBe("athlete");
      expect(d.quantity / r.yield_athlete_meals, r.slug).toBeLessThanOrEqual(150);
      expect(r.steps_md, r.slug).toContain("Dessert de l'Athlète");
    }
    // Poulet Air Fry : la viande reste à sa dose d'origine (≈ 170 g crus par assiette), pas 190 g.
    const chicken = bySlug.get("poulet-airfry-paprika-citron")!;
    expect(chicken.macros_athlete.protein_g).toBeLessThanOrEqual(45);
    expect(chicken.ingredients.some((i) => i.name.startsWith(DAIRY_DESSERT_PREFIX))).toBe(true);
  });

  it("une fiche ne laisse pas choisir entre chaud et froid, et une base ne porte jamais le nom d'un produit du placard", () => {
    for (const r of plain) expect(`${r.steps_md} ${r.reheat_steps ?? ""}`, r.slug).not.toMatch(/\b(?:ou|aussi) (?:froid|tiède)|\b(?:froide?s?|tièdes?) ou\b/i);
    // « 150 g de sauce soja » : la sauce du batch se lisait comme la bouteille.
    const bought = new Set(plain.flatMap((r) => r.ingredients.filter((i) => !i.base).map((i) => normalizeText(i.name))));
    for (const r of plain) for (const i of r.ingredients) if (i.base) expect(bought.has(normalizeText(i.name)), `${r.slug} : ${i.name}`).toBe(false);
  });

  it("plat du jour : suivi à la lettre, il est prêt à l'heure, avec les légumes tels qu'ils s'achètent", () => {
    const today = plain.filter((r) => r.kind !== "base" && r.batch_cooking === false);
    for (const r of today) {
      const total = eveningWorkMin(r);
      const steps = parseSteps(r.steps_md).map((s) => s.text);
      // Aucune étape ne dure plus que le plat entier, et le four s'allume en premier.
      for (const s of steps) expect(Math.max(0, ...stepTimers(oneWay(s))), `${r.slug} : ${s}`).toBeLessThanOrEqual(hardBoiled(r) ? 10 : total);
      if (r.appliance.startsWith("four_")) expect(steps[0], r.slug).toMatch(new RegExp(`^Allumer le four à ${r.oven_temp_c} °C\\.`));
      // Déjà émincés dans le sachet : rien à couper.
      const cut = r.ingredients.filter((i) => !i.base && /surgelé/.test(canonicalName(i.name)) && /oignons|poivrons|carottes|champignons|brocolis/.test(canonicalName(i.name)));
      for (const i of cut) expect(r.steps_md, r.slug).not.toMatch(new RegExp(`(?:émincer|tailler|couper)[^.;]*${canonicalName(i.name).split(" ")[0]!.replace(/s$/, "")}`, "i"));
    }
  });

  it("poisson ou crevettes surgelés d'un plat du jour : sortis la veille, ou cuits encore surgelés ; jamais laissés à deviner", () => {
    const frozen = catalog.filter((r) => r.batch_cooking === false && r.ingredients.some((i) => i.store === "picard" && isRawProtein(i.name)));
    expect(frozen.length).toBeGreaterThan(10);
    for (const r of frozen) {
      const straight = parseSteps(r.steps_md).some((s) => /(?:colin|crevettes)[^.;]* encore surgelé/i.test(s.text));
      expect(straight ? 0 : 1, r.slug).toBe((r.storage?.thaw_lead_h ?? 0) > 0 ? 1 : 0);
    }
  });

  it("collation ou petit-déjeuner à emporter : la fiche dit ce qui va dans la boîte et dans le sac", () => {
    const snacks = plain.filter((r) => r.office_friendly && r.batch_cooking === false && (r.slots.includes("petit_dejeuner") || r.slots.includes("collation")));
    // Un wrap roulé, un bocal préparé la veille : pareil à la maison et au bureau.
    const same = ["bircher-pomme-noisettes-cannelle", "overnight-oats-cacao", "skyr-mangue-coco-citron-vert", "wrap-dinde-fromage-frais"];
    expect(snacks.filter((r) => !/^\d+\. Au bureau : /m.test(r.steps_md)).map((r) => r.slug).sort()).toEqual(same);
    for (const r of snacks) expect(r.steps_md, r.slug).not.toMatch(/se transporte|si tu aimes|se prépare la veille/i);
  });

  it("quatre déclencheurs de leucine par jour : chaque journée des menus générés a 4 prises au seuil", () => {
    for (const cs of [["vert", "vert", "vert", "vert", "vert", "vert", "vert"], ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"], ["jaune", "rouge", "jaune", "rouge", "jaune", "rouge", "rouge"]] as DayColor[][]) {
      const days = week(cs);
      const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
      for (const d of days)
        expect(MEALS.filter((sl) => (mealLeucineG(byId.get(menu[d.date]![sl].recipeId!)!) ?? 0) >= PROTEIN.leucineMinG).length, d.date).toBe(4);
    }
  });

  it("lipides réels des menus : plats + consigne d'huile ou de noix dans la plage du jour (60 à 80 g), même avec déjeuner et dîner allégés", () => {
    // Le contrôle « aucun jour sous 30 » (eaByColor.test.ts) suppose le milieu de la plage de lipides du type de journée :
    // c'est ce que les menus apportent quand la consigne du jour est suivie (huile crue, ou noix quand les deux repas
    // principaux sont allégés). Plage du jour : Vert 60–65 g, Jaune (endurance) 65–70 g, Rouge 70–80 g.
    const totals: number[] = [];
    for (const cs of [["vert", "vert", "vert", "vert", "vert", "vert", "vert"], ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"], ["jaune", "rouge", "jaune", "rouge", "jaune", "rouge", "rouge"]] as DayColor[][]) {
      const days = week(cs);
      const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
      for (const d of days) {
        const fat = Object.fromEntries(MEALS.map((sl) => [sl, byId.get(menu[d.date]![sl].recipeId!)!.macros_athlete.fat_g])) as Record<MealSlot, number>;
        const dishes = MEALS.reduce((t, sl) => t + fat[sl], 0);
        const range = DAY_TARGETS[KIND_OF_COLOR[d.colors.dejeuner]].fat;
        for (const low of [[], ["dejeuner"], ["dejeuner", "diner"]] as MealSlot[][]) {
          const advice = oilMargin(fat, low, range);
          const total = dishes + MEALS.reduce((t, sl) => t + oilShareG(advice, sl), 0);
          // Plancher 60 g ; un jour aux plats déjà riches peut finir à l'arrondi de la demi-cuillère près.
          expect(total, `${d.date} allégés : ${low.join("+") || "aucun"}`).toBeGreaterThanOrEqual(range[0]);
          expect(total, d.date).toBeLessThanOrEqual(range[1]);
          totals.push(total - (range[0] + range[1]) / 2);
        }
      }
    }
    // En moyenne, à 3 g près du milieu de la plage du jour.
    expect(Math.abs(totals.reduce((a, b) => a + b, 0) / totals.length)).toBeLessThanOrEqual(3);
  });

  it("petits-déjeuners aux œufs : Athlète seule, protéines, leucine et lipides dans les cibles, dont des boîtes bureau", () => {
    const eggs = plain.filter((r) => r.slots.includes("petit_dejeuner") && r.protein_main === "oeuf");
    expect(eggs.length).toBeGreaterThanOrEqual(6);
    expect(eggs.filter((r) => /omelette/i.test(r.title)).length).toBeGreaterThanOrEqual(3);
    for (const r of eggs) {
      expect(r.egg_status, r.slug).toBe("athlete_seule");
      expect(r.slots, r.slug).toEqual(["petit_dejeuner"]);
      expect(lintRecipe(r).map((w) => w.message), r.slug).toEqual([]);
      // Jamais un repas « dense » : il n'empêche aucun plat du déjeuner ou du dîner.
      expect(r.macros_athlete.fat_g, r.slug).toBeLessThanOrEqual(FAT_BUDGET.denseAbove);
      expect(richeProfile(r).digestion, r.slug).toBe("douce");
    }
    expect(eggs.filter((r) => r.office_friendly && r.allowed_colors.includes("vert")).length).toBeGreaterThanOrEqual(3);
    // Cadre Riché, 48 h avant une course A : au moins un petit-déjeuner et une collation sans gluten ni lait de vache par couleur utile.
    const raceOk = (slot: MealSlot, c: DayColor) => plain.filter((r) => r.slots.includes(slot) && r.allowed_colors.includes(c) && raceIssues(richeProfile(r)).length === 0);
    for (const c of ["jaune", "rouge"] as const) {
      expect(raceOk("petit_dejeuner", c).length, c).toBeGreaterThanOrEqual(1);
      expect(raceOk("collation", c).length, c).toBeGreaterThanOrEqual(1);
    }
  });

  it("petits-déjeuners variés : 7 recettes différentes par semaine, trois semaines de suite, dont des œufs", () => {
    for (const cs of [["vert", "vert", "vert", "vert", "vert", "vert", "vert"], ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"]] as DayColor[][]) {
      let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
      for (let w = 0; w < 3; w++) {
        const start = addDays(WEEK, 7 * w);
        const days = week(cs).map((d, i) => ({ ...d, date: addDays(start, i) }));
        const menu = generateWeekMenu({ weekStart: start, days, recipes: plain, history });
        const breakfasts = days.map((d) => byId.get(menu[d.date]!.petit_dejeuner.recipeId!)!);
        expect(new Set(breakfasts.map((r) => r.slug)).size, `semaine ${w + 1}`).toBe(7);
        expect(breakfasts.filter((r) => r.protein_main === "oeuf").length, `semaine ${w + 1}`).toBeGreaterThanOrEqual(2);
        history = [...history, ...menuUsages(menu)];
      }
    }
  });

  it("plats de midi / soir aux œufs : œufs durs partageables, omelette / frittata / œufs pochés « Sans conjoint » ; tout le reste partageable", () => {
    const mains = plain.filter((r) => r.slots.includes("diner") || r.slots.includes("dejeuner"));
    const alone = mains.filter((r) => r.egg_status === "athlete_seule");
    // « Sans conjoint » : uniquement des plats dont la protéine est l'œuf (jamais une viande ou une base cachant des œufs).
    expect(alone.map((r) => r.protein_main)).toEqual(alone.map(() => "oeuf"));
    // Gnocchi et quenelles du commerce : mangés par le conjoint (Athlète, 17 décembre 2026) → partageables.
    for (const slug of ["gnocchi-poeles-poulet-courgettes-tomates", "gratin-quenelles-jambon-brocoli"]) expect(bySlug.get(slug)?.egg_status, slug).toBe("aucun");
    expect(alone.length).toBeGreaterThanOrEqual(3);
    // Végétariens partageables : œufs durs seulement (contexte toléré par le conjoint), au moins 3 plats.
    const shared = mains.filter((r) => r.protein_main === "oeuf" && r.egg_status === "aucun");
    expect(shared.length).toBeGreaterThanOrEqual(3);
    for (const r of shared) expect(r.title, r.slug).toMatch(/œufs durs/i);
    // Verrou : sur un repas partagé, aucun plat « Sans conjoint » n'est candidat.
    const day = week(["jaune", "jaune", "jaune", "jaune", "jaune", "jaune", "jaune"], [false, false, false, false, false, false, false])[0]!;
    for (const slot of ["dejeuner", "diner"] as const)
      expect(hardCandidates(plain, { ...day, partnerPresent: { dejeuner: true, diner: true } }, slot).filter((r) => r.egg_status === "athlete_seule")).toEqual([]);
  });

  for (const [name, cs] of [
    ["semaine calme (verte)", ["vert", "vert", "vert", "vert", "vert", "vert", "vert"]],
    ["semaine type", ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"]],
    ["semaine chargée", ["jaune", "rouge", "jaune", "rouge", "jaune", "rouge", "rouge"]],
  ] as const) {
    it(`${name} : aucun repas vide, protéines et glucides du jour dans les cibles`, () => {
      const days = week([...cs]);
      const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
      expect(emptySlots(menu, days)).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
      for (const day of days) {
        const picks = (["petit_dejeuner", "dejeuner", "collation", "diner"] as const).map((s) => byId.get(menu[day.date]![s].recipeId!)!);
        const color = day.colors.dejeuner;
        const protein = picks.reduce((t, r) => t + r.macros_athlete.protein_g, 0);
        const lego = picks.filter((r, i) => (i === 1 || i === 3) && !r.starch_included).length * STARCH_PER_MEAL[color].value * COOKED_STARCH_CARB_RATIO;
        const carbs = picks.reduce((t, r) => t + r.macros_athlete.carbs_g, 0) + lego;
        expect(protein, `${day.date} protéines`).toBeGreaterThanOrEqual(PROTEIN.dayHeldFromG);
        expect(protein, `${day.date} protéines`).toBeLessThanOrEqual(PROTEIN.dailyRange[1]);
        // Tolérance de ± 15 g autour de la fourchette d'assiette du jour.
        expect(carbs, `${day.date} glucides (${color})`).toBeGreaterThanOrEqual(DAILY_PLATE_CARBS[color][0] - 15);
        expect(carbs, `${day.date} glucides (${color})`).toBeLessThanOrEqual(DAILY_PLATE_CARBS[color][1] + 15);
      }
    });
  }
});

describe("catalogue de départ : un vrai batch, pas plus de 2 h de travail", () => {
  for (const [name, cs, office] of [
    ["semaine calme, 5 jours de Bureau", ["vert", "vert", "vert", "vert", "vert", "vert", "vert"], [true, true, true, true, true, false, false]],
    ["semaine type, 3 jours de Bureau", ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"], [true, true, false, true, false, false, false]],
    ["semaine chargée, télétravail", ["jaune", "rouge", "jaune", "rouge", "jaune", "rouge", "rouge"], [false, false, false, false, false, false, false]],
  ] as const) {
    it(name, () => {
      const days = week([...cs], [...office]).map((d, i) => ({ ...d, batchAgeDays: i + 1, cookFresh: i >= 5 }));
      let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
      // Trois semaines de suite : l'anti-répétition fait tourner le catalogue, l'objectif doit tenir à chaque fois.
      for (let w = 0; w < 3; w++) {
        const ws = addDays(WEEK, 7 * w);
        const wd = days.map((d, i) => ({ ...d, date: addDays(ws, i) }));
        // Le générateur fait au mieux ; quand le batch dépasse, le service (`services/menu.ts`) relance avec un
        // objectif resserré, 4 essais au plus : même boucle ici.
        let menu = generateWeekMenu({ weekStart: ws, days: wd, recipes: plain, history, batch: { maxWorkMin: BATCH_WORK_MAX_MIN } });
        let best = weekBatchLoad(menu, plain).activeMin;
        let target = Math.min(BATCH_WORK_MAX_MIN, best);
        for (let attempt = 0; attempt < 4 && best > BATCH_WORK_MAX_MIN && target > 0; attempt++) {
          target = Math.max(0, target - Math.max(5, best - BATCH_WORK_MAX_MIN));
          const retry = generateWeekMenu({ weekStart: ws, days: wd, recipes: plain, history, batch: { maxWorkMin: target } });
          const got = weekBatchLoad(retry, plain).activeMin;
          if (got >= best || Object.values(emptySlots(retry, wd)).some((n) => n > 0)) continue;
          menu = retry;
          best = got;
        }
        expect(emptySlots(menu, wd), `semaine ${w + 1}`).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
        const mains = menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner");
        const used = [...new Set(menuUsages(menu).map((u) => byId.get(u.recipeId)!))];
        const cooked = used.filter((r) => r.batch_cooking);
        // Bases des plats d'assemblage : cuites au batch, elles comptent dans le travail.
        const usedBases = [...new Set(used.flatMap((r) => r.ingredients.map((i) => i.base).filter((b): b is string => !!b)))].map((b) => bySlug.get(b)!);
        const starches = mains.map((u) => byId.get(u.recipeId)!).filter((r) => !r.starch_included).map((r) => r.lego.starch_options[0] ?? "riz_basmati");
        const load = batchLoad([...cooked, ...usedBases], starches);
        expect(load.activeMin, `semaine ${w + 1} : travail`).toBeLessThanOrEqual(BATCH_WORK_MAX_MIN);
        // Le travail tient dans l'objectif ; la dernière cuisson longue (Doufeu) peut être lancée 5 min après.
        expect(load.launchedMin, `semaine ${w + 1} : tout est lancé`).toBeLessThanOrEqual(BATCH_WORK_MAX_MIN + 5);
        // Un vrai batch : au moins 4 plats cuisinés d'avance ou finis à partir des bases du batch, qui couvrent
        // au moins 4 dîners de la semaine de travail.
        const prepared = (r: (typeof catalog)[number]) => r.batch_cooking || isAssembly(r);
        const dishes = used.filter((r) => prepared(r) && r.slots.includes("diner"));
        // (3 suffisent depuis décembre 2026 : volaille et légumineuses d'abord, chaque plat du batch sert ses 3 repas.)
        expect(dishes.length, `semaine ${w + 1} : plats du batch`).toBeGreaterThanOrEqual(3);
        const dinner = (i: number) => byId.get(menu[wd[i]!.date]!.diner.recipeId!)!;
        // (3 depuis décembre 2026 : avec la viande rouge plafonnée, une cuisson du jour rapide peut prendre un 2e soir de semaine.)
        expect([0, 1, 2, 3, 4].filter((i) => prepared(dinner(i))).length, `semaine ${w + 1} : dîners du batch`).toBeGreaterThanOrEqual(3);
        // Week-end : cuisson du jour (ou finition d'une base).
        expect(dinner(5).batch_cooking || dinner(6).batch_cooking, `semaine ${w + 1} : week-end`).toBe(false);
        // Fraîcheur : aucun plat du batch servi au-delà de sa conservation.
        for (const u of menuUsages(menu)) {
          const r = byId.get(u.recipeId)!;
          const age = wd.findIndex((d) => d.date === u.date) + 1;
          if (r.batch_cooking && r.storage) expect(r.storage.keeps_days, `${r.slug} servi à J+${age}`).toBeGreaterThanOrEqual(age);
        }
        // Boîte bureau : toujours prête (plat du batch ou reste du dîner de la veille), jamais une cuisson du jour.
        for (const [i, d] of wd.entries()) {
          if (!d.isOffice) continue;
          const lunch = byId.get(menu[d.date]!.dejeuner.recipeId!)!;
          // Le lundi, la veille est le dimanche de la semaine précédente (historique).
          const veille = i > 0 ? menu[wd[i - 1]!.date]!.diner.recipeId : (history.find((u) => u.date === addDays(d.date, -1) && u.slot === "diner")?.recipeId ?? null);
          expect(lunch.batch_cooking || isAssembly(lunch) || veille === lunch.id, `${d.date} : boîte bureau « ${lunch.slug} »`).toBe(true);
        }
        // Un plat du batch : au plus son rendement, plus une portion en plus pour une boîte bureau.
        for (const r of cooked) expect(mains.filter((u) => u.recipeId === r.id).length, r.slug).toBeLessThanOrEqual(r.yield_athlete_meals + 1);
        // Les 4 prises restent dans les cibles de protéines.
        for (const d of wd) {
          const protein = (["petit_dejeuner", "dejeuner", "collation", "diner"] as const).reduce((t, s) => t + byId.get(menu[d.date]![s].recipeId!)!.macros_athlete.protein_g, 0);
          expect(protein, `${d.date} protéines`).toBeGreaterThanOrEqual(PROTEIN.dayHeldFromG);
        }
        history = [...history, ...menuUsages(menu)];
      }
    }, 30_000);
  }

  it("plats du batch : peu de travail, cuisson autonome ; les sautés minute sont des cuissons du jour", () => {
    const batch = plain.filter((r) => r.batch_cooking && r.slots.includes("diner"));
    expect(batch.length).toBeGreaterThanOrEqual(14);
    // Au moins 8 plats à lancer en 15 min ou moins, dont 6 qui couvrent 3 repas.
    expect(batch.filter((r) => r.prep_active_min <= 15).length).toBeGreaterThanOrEqual(8);
    expect(batch.filter((r) => r.prep_active_min <= 15 && r.yield_athlete_meals >= 3).length).toBeGreaterThanOrEqual(6);
    // Sauté minute (wok, ou poêle sans cuisson à couvert) : toujours une cuisson du jour ; une poêlée mijotée à couvert se cuit au batch.
    for (const r of plain.filter((x) => (x.appliance === "wok_inox" || (x.appliance === "poele_fonte" && x.temps_cuisson_autonome_min < 15)) && x.slots.includes("diner")))
      expect(r.batch_cooking, r.slug).toBe(false);
    // Alternance des protéines les soirs serrés : au moins 6 « gros batch » (≤ 15 min, 3 repas) au porc ou au bœuf.
    expect(batch.filter((r) => r.prep_active_min <= 15 && r.yield_athlete_meals >= 3 && ["porc", "boeuf"].includes(r.protein_main)).length).toBeGreaterThanOrEqual(6);
    // Assez de cuissons du jour pour deux week-ends sans répétition.
    expect(plain.filter((r) => !r.batch_cooking && r.slots.includes("diner")).length).toBeGreaterThanOrEqual(6);
  });
});

describe("catalogue de départ : bases, sauces et plats d'assemblage (étape 6)", () => {
  const bases = catalog.filter((r) => r.kind === "base");
  const assemblies = plain.filter((r) => isAssembly(r));
  it("bases complètes (au moins 3 protéines, légumes fondants et croquants, 8 à 14 sauces) ; chaque base sert au moins un plat", () => {
    const of = (t: string) => bases.filter((b) => b.base_type === t);
    expect(of("proteine").length).toBeGreaterThanOrEqual(3);
    expect(of("sauce").length).toBeGreaterThanOrEqual(8);
    expect(of("sauce").length).toBeLessThanOrEqual(14);
    const veg = of("legume").map((b) => richeProfile(b).digestion);
    expect(veg).toContain("douce");
    expect(veg).toContain("standard");
    for (const b of bases) expect(assemblies.some((a) => a.ingredients.some((i) => i.base === b.slug)), b.slug).toBe(true);
  });

  it("références croisées : chaque base citée existe, est une base, et l'allergie se propage", () => {
    const entries = new Map(catalog.map((r) => [r.slug, catalogEntry(r)]));
    expect(catalog.flatMap((r) => baseReferenceIssues(r, entries).map((i) => `${r.slug}: ${i.message}`))).toEqual([]);
    expect(assemblies.length).toBeGreaterThanOrEqual(8);
  });

  it("plats d'assemblage : finition ≤ 10 min, protéines dans la cible, lipides portés par la sauce", () => {
    for (const a of assemblies) {
      expect(a.prep_active_min + a.temps_cuisson_autonome_min, a.slug).toBeLessThanOrEqual(10);
      expect(a.macros_athlete.protein_g, a.slug).toBeGreaterThanOrEqual(37);
      expect(a.office_friendly, a.slug).toBe(true);
      // Base « Sans conjoint » interdite : tous partageables.
      expect(a.egg_status, a.slug).toBe("aucun");
    }
    // Au moins 2 plats pauvres en graisses (veille de séance) et au moins 4 plats « digestion douce » (cadre Riché).
    expect(assemblies.filter((a) => a.macros_athlete.fat_g <= FAT.lowFatMealMaxG).length).toBeGreaterThanOrEqual(2);
    const profile = (a: (typeof assemblies)[number]) => richeProfile(a, bySlug);
    expect(assemblies.filter((a) => profile(a).digestion === "douce").length).toBeGreaterThanOrEqual(4);
    // Légumes wok croquants : le plat hérite de « standard » (pas avant une séance dure).
    for (const a of assemblies.filter((x) => x.ingredients.some((i) => i.base === "base-legumes-wok-precuits"))) expect(profile(a).digestion, a.slug).toBe("standard");
    // Sans gluten ni caséine possible avant une compétition (féculent riz) pour au moins 3 plats.
    expect(assemblies.filter((a) => raceIssues(profile(a)).length === 0).length).toBeGreaterThanOrEqual(3);
  });

  const EVENINGS = [15, 15, 15, 15, 30, 60, 60];
  it("soirs serrés (15 min du lundi au jeudi) : plats du batch et plats d'assemblage se complètent ; batch bases comprises ≤ 2 h, boîtes bureau prêtes", () => {
    let history: { date: string; slot: MealSlot; recipeId: number }[] = [];
    let seen = 0;
    for (let w = 0; w < 3; w++) {
      const ws = addDays(WEEK, 7 * w);
      const office = [true, true, true, true, false, false, false];
      const days = week(["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"], office).map((d, i) => ({
        ...d, date: addDays(ws, i), batchAgeDays: i + 1, cookFresh: i >= 5, eveningMin: EVENINGS[i]!, prevEveningMin: i > 0 ? EVENINGS[i - 1] : undefined,
        nextDayOffice: office[i + 1] ?? false,
      }));
      // Comme le serveur (`generateWeek`) : si le batch mesuré dépasse l'objectif, nouvel essai avec un budget réduit du dépassement.
      let menu = generateWeekMenu({ weekStart: ws, days, recipes: plain, history, batch: { maxWorkMin: BATCH_WORK_MAX_MIN } });
      for (let t = 0, budget = BATCH_WORK_MAX_MIN; t < 3; t++) {
        const over = weekBatchLoad(menu, plain).activeMin - BATCH_WORK_MAX_MIN;
        if (over <= 0) break;
        budget -= over;
        const retry = generateWeekMenu({ weekStart: ws, days, recipes: plain, history, batch: { maxWorkMin: budget } });
        if (weekBatchLoad(retry, plain).activeMin < weekBatchLoad(menu, plain).activeMin) menu = retry;
      }
      expect(emptySlots(menu, days), `semaine ${w + 1}`).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
      const used = [...new Set(menuUsages(menu).map((u) => byId.get(u.recipeId)!))];
      seen += used.filter((r) => isAssembly(r)).length;
      const usedBases = [...new Set(used.flatMap((r) => r.ingredients.map((i) => i.base).filter((b): b is string => !!b)))].map((b) => bySlug.get(b)!);
      const mains = menuUsages(menu).filter((u) => u.slot === "dejeuner" || u.slot === "diner").map((u) => byId.get(u.recipeId)!);
      const starches = mains.filter((r) => !r.starch_included).map((r) => r.lego.starch_options[0] ?? "riz_basmati");
      // Diversité : jamais le même plat plus de 2 fois dans la semaine, et au moins 8 plats différents sur 14 repas.
      for (const r of new Set(mains)) expect(mains.filter((x) => x === r).length, `semaine ${w + 1} : ${r.slug}`).toBeLessThanOrEqual(2);
      expect(new Set(mains).size, `semaine ${w + 1} : plats différents`).toBeGreaterThanOrEqual(8);
      const load = batchLoad([...used.filter((r) => r.batch_cooking), ...usedBases], starches);
      if (load.activeMin > BATCH_WORK_MAX_MIN) console.log("DBG", w, starches.join(","), used.filter((r) => r.batch_cooking).map((r) => r.slug + " " + r.prep_active_min).join(" | "), "BASES", usedBases.map((b) => b.slug).join(" | "), JSON.stringify(weekBatchLoad(menu, plain)));
      expect(load.activeMin, `semaine ${w + 1} : travail`).toBeLessThanOrEqual(BATCH_WORK_MAX_MIN);
      for (const d of days.filter((x) => x.isOffice)) {
        const lunch = byId.get(menu[d.date]!.dejeuner.recipeId!)!;
        const i = days.indexOf(d);
        const veille = i > 0 ? menu[days[i - 1]!.date]!.diner.recipeId : (history.find((u) => u.date === addDays(d.date, -1) && u.slot === "diner")?.recipeId ?? null);
        expect(lunch.batch_cooking || isAssembly(lunch) || veille === lunch.id, `${d.date} : boîte « ${lunch.slug} »`).toBe(true);
      }
      history = [...history, ...menuUsages(menu)];
    }
    // Les plats d'assemblage complètent les plats du batch sans faire déborder l'objectif (essai « frugal »).
    expect(seen).toBeGreaterThanOrEqual(1);
  }, 30_000);
});

describe("cibles de glucides par prise", () => {
  it("milieu de la fourchette du jour, moins les féculents Lego, réparti entre les prises", () => {
    const vert = slotCarbTargets(DAILY_PLATE_CARBS.vert, { dejeuner: 110, diner: 110 }, COOKED_STARCH_CARB_RATIO);
    expect(vert.lego).toEqual({ petit_dejeuner: 0, dejeuner: 31, collation: 0, diner: 31 });
    expect(vert.target).toEqual({ petit_dejeuner: 46, dejeuner: 46, collation: 26, diner: 46 });
    const rouge = slotCarbTargets(DAILY_PLATE_CARBS.rouge, { dejeuner: 220, diner: 220 }, COOKED_STARCH_CARB_RATIO);
    expect(rouge.target.petit_dejeuner).toBeGreaterThan(60);
    expect(rouge.target.collation).toBeGreaterThan(30);
  });
  it("Jour Rouge : le petit-déjeuner et la collation les plus glucidiques passent devant", () => {
    const days = week(["rouge", "vert", "vert", "vert", "vert", "vert", "vert"]);
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
    expect(byId.get(menu[WEEK]!.petit_dejeuner.recipeId!)!.macros_athlete.carbs_g).toBeGreaterThanOrEqual(60);
    expect(byId.get(menu[WEEK]!.collation.recipeId!)!.macros_athlete.carbs_g).toBeGreaterThanOrEqual(35);
  });
});

describe("catalogue : ingrédients bannis par l'Athlète", () => {
  it("aucune recette (plat, petit-déjeuner, collation, base) ne contient de blancs d'œufs en brique ni de whey aromatisée", () => {
    const bad = catalog.flatMap((r) => r.ingredients.filter((i) => /blancs? d.(oe|œ)ufs?|whey (vanille|chocolat)/i.test(i.name)).map((i) => `${r.slug} : ${i.name}`));
    expect(bad).toEqual([]);
  });

  it("étapes lisibles une à une : jamais de retour à la ligne écrit en toutes lettres", () => {
    expect(catalog.filter((r) => r.steps_md?.includes("\\n")).map((r) => r.slug)).toEqual([]);
  });

  it("pas de veau, nulle part (« Je ne mange pas de veau », 12 décembre 2026)", () => {
    const veal = /\b(veau|escalopes? milanaise|osso.?buco)\b/i;
    expect(catalog.filter((r) => veal.test(r.title) || r.ingredients.some((i) => veal.test(i.name))).map((r) => r.slug)).toEqual([]);
  });

  it("pas de terre et mer (« Mais pas de terre et mer », 12 décembre 2026) : jamais de viande ni de charcuterie avec des fruits de mer ou du poisson", () => {
    const sea = /crevette|moule|colin|saumon|cabillaud|thon|gambas|calamar/i;
    const land = /poulet|dinde|b(oe|œ)uf|porc|jambon|lardon|chorizo|saucisse|bacon|steak/i;
    const names = (r: (typeof catalog)[number]) => [r.title, ...r.ingredients.map((i) => i.name)];
    expect(catalog.filter((r) => names(r).some((n) => sea.test(n)) && names(r).some((n) => land.test(n))).map((r) => r.slug)).toEqual([]);
  });

  it("le riz n'est jamais le féculent servi d'office (« je ne veux pas saturer du riz ») : seule la fiche SOS le garde", () => {
    const riceFirst = plain.filter((r) => (r.slots.includes("diner") || r.slots.includes("dejeuner")) && isRiceMeal(r)).map((r) => r.slug);
    expect(riceFirst).toEqual([]);
    expect(plain.filter((r) => r.ingredients.some((i) => /\briz\b/i.test(i.name) && !/galettes? de riz|vinaigre de riz|nouilles de riz/i.test(i.name))).map((r) => r.slug)).toEqual([]);
  });
});
