import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintRecipe } from "./recipe.lint";
import { EGG_STATUS, PHASE_BY_APPLIANCE, RecipeFileSchema, RecipeSchema, type RecipeInput } from "./recipe.schema";

const base: RecipeInput = {
  slug: "poulet-air-fry",
  title: "Poulet Air Fry",
  slots: ["diner"],
  allowed_colors: ["vert"],
  protein_main: "poulet",
  appliance: "air_fry",
  oven_temp_c: 200,
  prep_active_min: 10,
  temps_cuisson_autonome_min: 20,
  ingredients: [{ name: "filets de poulet", quantity: 800, unit: "g", store: "ferme_collonges", scope: "famille" }],
  lego: { starch_options: ["riz_basmati"], instructions: "" },
  macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 8 },
  storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
};

const messages = (input: unknown) => {
  const r = RecipeSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("seed_recipes.json", () => {
  it("le fichier livré est valide (2 plats + 3 fiches SOS)", () => {
    const recipes = RecipeFileSchema.parse(JSON.parse(readFileSync("src/test-fixtures/seed-minimal.json", "utf8")));
    expect(recipes).toHaveLength(5);
    expect(recipes.filter((r) => r.is_sos).map((r) => r.sos_kind).sort()).toEqual([
      "batch_express_35min",
      "placard_5min",
      "secours_bureau",
    ]);
  });
});

describe("RecipeSchema — format", () => {
  it("accepte une recette minimale et applique les valeurs par défaut", () => {
    const r = RecipeSchema.parse(base);
    expect(r).toMatchObject({ office_friendly: false, is_sos: false, egg_status: "aucun", batch_cooking: true, servings_famille: 4, extra_tasks: [] });
    expect(r.ingredients[0]?.pantry).toBe(false);
  });

  it("accepte les alias français (appareil, temps_actif_min, tache_enfants, slot)", () => {
    const { appliance, prep_active_min, slots, ...rest } = base;
    const r = RecipeSchema.parse({ ...rest, appareil: appliance, temps_actif_min: prep_active_min, slot: "diner", tache_enfants: "Laver la salade" });
    expect(r).toMatchObject({ appliance: "air_fry", prep_active_min: 10, slots: ["diner"], kids_task: "Laver la salade" });
  });

  it("normalise kg / cl / l", () => {
    const r = RecipeSchema.parse({
      ...base,
      ingredients: [
        { name: "bœuf haché 5 %", quantity: 1.2, unit: "kg", store: "ferme_collonges", scope: "famille" },
        { name: "sauce soja", quantity: 5, unit: "cl", store: "gms", scope: "famille" },
        { name: "eau", quantity: 1.5, unit: "L", store: "gms", scope: "famille" },
      ],
    });
    expect(r.ingredients.map((i) => [i.quantity, i.unit])).toEqual([[1200, "g"], [50, "ml"], [1500, "ml"]]);
  });

  it("refuse slug invalide, enseigne inconnue, unité inconnue", () => {
    expect(messages({ ...base, slug: "Poulet Air Fry" })).toHaveLength(1);
    expect(messages({ ...base, ingredients: [{ ...base.ingredients[0], store: "lidl" }] })).toHaveLength(1);
    expect(messages({ ...base, ingredients: [{ ...base.ingredients[0], unit: "tasse" }] })).toHaveLength(1);
  });

  it("refuse un four sans température", () => {
    expect(messages({ ...base, oven_temp_c: null })).toEqual(["oven_temp_c: Température du four obligatoire"]);
  });

  it("déduit la phase de batch-cooking de l'appareil", () => {
    expect(PHASE_BY_APPLIANCE.cocotte_doufeu).toBe(1);
    expect(PHASE_BY_APPLIANCE.monsieur_cuisine).toBe(2);
    expect(PHASE_BY_APPLIANCE.wok_inox).toBe(3);
    expect(PHASE_BY_APPLIANCE.foodsaver).toBe(4);
  });
});

const EGG_ERR = /^egg_status: Contient des œufs \(« .+ »\) : statut « Sans conjoint \(autres plats avec œufs\) » obligatoire \(allergie conjoint\) — seuls crêpes, pancakes, œufs durs et gâteaux sont partageables$/;
const oven = { appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40 };

describe("RecipeSchema — allergie œufs : aucun œuf avec le conjoint, quelle que soit la cuisson (bloquant)", () => {
  const withEggs = { ...base, ingredients: [...base.ingredients, { name: "Œufs BBC", quantity: 4, unit: "piece", store: "gms", scope: "famille" }] };

  it("deux statuts seulement : « aucun » et « athlete_seule »", () => {
    expect(EGG_STATUS).toEqual(["aucun", "athlete_seule"]);
  });

  it("des œufs (ligature Œ comprise) sans statut sont refusés", () => {
    const m = messages(withEggs);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(EGG_ERR);
  });

  it.each(["Quiche lorraine", "Clafoutis aux cerises", "Muffins salés jambon-brocoli", "Flan pâtissier"])(
    "« %s » cuit au four 180 °C / 40 min : statut « Sans conjoint » obligatoire",
    (title) => {
      expect(messages({ ...withEggs, ...oven, title })[0]).toMatch(EGG_ERR);
      expect(messages({ ...withEggs, ...oven, title, egg_status: "athlete_seule" })).toEqual([]);
    },
  );

  it("ancien statut « cuit_a_coeur_four » (import d'un vieux JSON) → converti en « contient des œufs »", () => {
    expect(RecipeSchema.parse({ ...withEggs, ...oven, title: "Quiche", egg_status: "cuit_a_coeur_four" }).egg_status).toBe("athlete_seule");
  });

  it("œuf détecté dans le titre, la protéine principale, les étapes ou un ingrédient composé", () => {
    expect(messages({ ...base, title: "Omelette du dimanche" })[0]).toMatch(EGG_ERR);
    expect(messages({ ...base, protein_main: "oeuf" })[0]).toMatch(EGG_ERR);
    expect(messages({ ...base, steps_md: "Servir avec un œuf mollet." })[0]).toMatch(EGG_ERR);
    expect(messages({ ...base, ingredients: [{ name: "mayonnaise maison", quantity: 50, unit: "g", store: "gms", scope: "famille" }] })[0]).toMatch(EGG_ERR);
  });

  it("« contient des œufs » : omelette, mayo, œufs mollets acceptés, y compris en part famille", () => {
    const omelette = {
      ...base, title: "Omelette aux herbes", protein_main: "oeuf", egg_status: "athlete_seule",
      ingredients: [
        { name: "œufs", quantity: 8, unit: "piece", store: "gms", scope: "famille" },
        { name: "mayonnaise maison", quantity: 50, unit: "g", store: "gms", scope: "famille" },
        { name: "oeufs mollets", quantity: 2, unit: "piece", store: "gms", scope: "athlete" },
      ],
    };
    expect(messages(omelette)).toEqual([]);
  });

  it("recette sans œuf : statut « aucun » accepté", () => {
    expect(messages(base)).toEqual([]);
  });
});

describe("RecipeSchema — exclusions (bloquant)", () => {
  it.each(["Pavé de saumon", "filet de sole", "Tofu fumé", "escalope de veau", "gigot d'agneau", "Pois chiches", "pâte de curry", "lait de coco",
    "Falafels", "Crème coco", "Gigot", "Haddock fumé", "Filet de truite", "dos de dorade", "poulet tikka"])(
    "refuse « %s »",
    (name) => {
      expect(messages({ ...base, ingredients: [{ name, quantity: 100, unit: "g", store: "gms", scope: "famille" }] })[0]).toMatch(/Aliment exclu/);
    },
  );
  it("pas de faux positif sur des mots contenant un terme exclu", () => {
    expect(messages({ ...base, title: "Nouveau poulet croustillant", ingredients: [{ name: "haricots coco", quantity: 1, unit: "piece", store: "gms", scope: "famille" }] })).toEqual([]);
  });
  it("vérifie aussi le titre", () => {
    expect(messages({ ...base, title: "Poulet curry" })).toEqual(["title: Aliment exclu : « curry »"]);
  });
  it("coco : refusée dans un plat salé, autorisée en petit-déjeuner / collation ; huile de coco partout", () => {
    const ing = (name: string) => [{ name, quantity: 20, unit: "g" as const, store: "gms" as const, scope: "famille" as const }];
    expect(messages({ ...base, title: "Poulet coco" })[0]).toMatch(/^title: Aliment exclu : « coco » \(plat salé/);
    expect(messages({ ...base, ingredients: ing("noix de coco râpée") })[0]).toMatch(/Aliment exclu/);
    expect(messages({ ...base, ingredients: ing("huile de coco") })).toEqual([]);
    expect(messages({ ...base, ingredients: ing("huile vierge de noix de coco") })).toEqual([]);
    const sweet = { ...base, slots: ["collation" as const], title: "Energy balls coco" };
    expect(messages({ ...sweet, ingredients: ing("lait de coco") })).toEqual([]);
    expect(messages({ ...sweet, slots: ["petit_dejeuner" as const, "collation" as const], ingredients: ing("coco râpée") })).toEqual([]);
    // Un plat proposé au déjeuner reste salé, même s'il est aussi en collation.
    expect(messages({ ...sweet, slots: ["dejeuner" as const, "collation" as const], ingredients: ing("lait de coco") })[0]).toMatch(/Aliment exclu/);
  });
});

describe("RecipeSchema — cohérence", () => {
  it("office_friendly autorisé sur petit-déjeuner, déjeuner et collation", () => {
    expect(messages({ ...base, slots: ["petit_dejeuner"], office_friendly: true, lego: undefined })).toEqual([]);
    expect(messages({ ...base, slots: ["collation"], office_friendly: true, lego: undefined })).toEqual([]);
    expect(messages({ ...base, slots: ["dejeuner"], office_friendly: true })).toEqual([]);
  });
  it("office_friendly refusé sur un dîner seul", () => {
    expect(messages({ ...base, office_friendly: true })).toEqual(["office_friendly: Bureau : uniquement pour un petit-déjeuner, un déjeuner ou une collation"]);
  });
  it("dîner avec crudités → remplacement J-1 obligatoire, jamais épinards/endives", () => {
    expect(messages({ ...base, crudites: true })).toHaveLength(1);
    expect(messages({ ...base, crudites: true, cooked_veg_swap: "Épinards à la crème" })).toEqual(["cooked_veg_swap: Épinards et endives : crus uniquement"]);
    expect(messages({ ...base, crudites: true, cooked_veg_swap: "Courgettes vapeur" })).toEqual([]);
  });
  it("déjeuner / dîner hors SOS → au moins un féculent Lego", () => {
    expect(messages({ ...base, lego: { starch_options: [], instructions: "" } })).toEqual(["lego.starch_options: Au moins un féculent Lego pour un déjeuner / dîner"]);
  });
  it("is_sos et sos_kind cohérents", () => {
    expect(messages({ ...base, is_sos: true })).toEqual(["sos_kind: Fiche SOS : type de SOS obligatoire"]);
    expect(messages({ ...base, sos_kind: "placard_5min" })).toHaveLength(1);
  });
});

describe("RecipeFileSchema", () => {
  it("accepte un tableau brut ou l'enveloppe versionnée", () => {
    expect(RecipeFileSchema.parse([base])).toHaveLength(1);
    expect(RecipeFileSchema.parse({ version: 1, recipes: [base] })).toHaveLength(1);
  });
  it("erreurs localisées par recette, même dans l'enveloppe versionnée, en français", () => {
    const r = RecipeFileSchema.safeParse({ version: 1, recipes: [base, { ...base, slug: "b", title: "x" }] });
    expect(r.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([["1.title", expect.stringMatching(/trop petit|caractères/i)]]);
    expect(RecipeFileSchema.safeParse({ foo: 1 }).error?.issues[0]?.message).toMatch(/^Format attendu/);
  });

  it("refuse les slugs dupliqués avec le chemin de l'erreur", () => {
    const r = RecipeFileSchema.safeParse([base, base]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual([1, "slug"]);
  });
});

describe("lintRecipe — avertissements non bloquants", () => {
  it("protéines hors cible repas / collation", () => {
    expect(lintRecipe(RecipeSchema.parse({ ...base, macros_athlete: { protein_g: 30, carbs_g: 5, fat_g: 8 } }))[0]?.message).toMatch(/hors cible repas/);
    expect(lintRecipe(RecipeSchema.parse({ ...base, slots: ["collation"], lego: undefined, macros_athlete: { protein_g: 30, carbs_g: 5, fat_g: 8 } }))[0]?.message).toMatch(/hors cible collation/);
  });
  it("leucine < 3 g, épinards cuits, dîner batch sans conservation", () => {
    const r = RecipeSchema.parse({
      ...base,
      storage: null,
      macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 8, leucine_g: 2.5 },
      ingredients: [...base.ingredients, { name: "pousses d'épinards", quantity: 100, unit: "g", store: "grand_frais", scope: "famille" }],
    });
    expect(lintRecipe(r).map((w) => w.path.join("."))).toEqual(["macros_athlete.leucine_g", "ingredients.1.name", "storage"]);
  });
  it("recette conforme → aucun avertissement", () => {
    expect(lintRecipe(RecipeSchema.parse(base))).toEqual([]);
  });
});

describe("détection des œufs élargie", () => {
  it.each(["Gaufres", "Pâtes fraîches carbonara", "Céleri rémoulade", "Salade César", "Pain perdu", "Cordon bleu maison", "Eggs benedict", "Lemon curd"])(
    "« %s » sans statut œuf → refusé",
    (title) => {
      expect(messages({ ...base, title }).some((m) => m.startsWith("egg_status"))).toBe(true);
    },
  );
  it("pas de faux positif sur un plat sans œuf qui parle de légumes crus", () => {
    expect(messages({ ...base, steps_md: "Servir avec des légumes crus." })).toEqual([]);
  });
});

describe("détection des œufs : non-régression (relecture « aucun œuf, quelle que soit la cuisson »)", () => {
  it.each([
    "pâte fraîche", "tagliatelles fraîches", "raviolis", "ravioles du Dauphiné", "gnocchis", "spaetzle", "lasagnes", "nouilles chinoises",
    "escalope panée", "escalope milanaise", "tempura de légumes", "croque-madame", "quenelles", "nems", "wontons", "pad thaï",
    "cookies", "biscuits cuillère", "boudoirs", "crème brûlée", "île flottante", "pâte à choux",
    "profiteroles", "macarons", "viennoiseries", "blanc en neige", "jaune battu", "œuf mimosa", "albumine", "ovoproduit",
    "jaune_oeuf", "chapelure et dorure", "farce", "sablés", "pâte sablée", "galette des rois", "galette complète", "éclair", "o​euf",
  ])("ingrédient « %s » → statut « contient des œufs » obligatoire", (name) => {
    expect(messages({ ...base, ingredients: [{ name, quantity: 100, unit: "g", store: "gms", scope: "famille" }] }).some((m) => m.startsWith("egg_status"))).toBe(true);
  });
  it("œufs cités dans l'atelier enfants, une tâche secondaire, ou collés à un chiffre", () => {
    expect(messages({ ...base, kids_task: "Casser les œufs dans le saladier" })[0]).toMatch(EGG_ERR);
    expect(messages({ ...base, extra_tasks: [{ label: "Cuire les œufs mollets", appliance: "monsieur_cuisine", prep_active_min: 2, temps_cuisson_autonome_min: 10 }] })[0]).toMatch(EGG_ERR);
    expect(messages({ ...base, steps_md: "Ajouter 2oeufs battus" })[0]).toMatch(EGG_ERR);
  });
  it("pas de faux positif courant : choux de Bruxelles, poireaux fondants, chou-fleur, wrap de blé", () => {
    for (const name of ["choux de Bruxelles", "poireaux fondants", "chou-fleur", "tortillas de blé", "galettes de riz soufflé"])
      expect(messages({ ...base, ingredients: [{ name, quantity: 100, unit: "g", store: "gms", scope: "famille" }] })).toEqual([]);
  });
});

describe("exceptions tolérées par le conjoint : crêpes, pancakes, œufs durs (statut « Partageable »)", () => {
  const eggs = { name: "œufs", quantity: 3, unit: "piece", store: "gms", scope: "famille" };
  const ok = (r: Record<string, unknown>) => expect(messages(r)).toEqual([]);
  const ko = (r: Record<string, unknown>) => expect(messages(r).some((m) => m.startsWith("egg_status"))).toBe(true);

  it("crêpes et pancakes aux œufs : partageables", () => {
    ok({ ...base, title: "Crêpes jambon-fromage", ingredients: [...base.ingredients, eggs], steps_md: "Battre les œufs avec la farine et le lait." });
    ok({ ...base, title: "Pancakes protéinés", ingredients: [...base.ingredients, eggs] });
    ok({ ...base, title: "Galettes", steps_md: "Pâte à crêpes : 3 œufs, 250 g de farine.", ingredients: [...base.ingredients, eggs] });
  });
  it.each(["Gâteau au yaourt", "Cake citron", "Brownie", "Génoise fraises", "Madeleines", "Financiers", "Quatre-quarts", "Moelleux au chocolat", "Fondant au chocolat", "Cannelés"])(
    "« %s » aux œufs : partageable (tous types de gâteaux)",
    (title) => ok({ ...base, title, ingredients: [...base.ingredients, eggs] }),
  );

  it("œufs durs : partageables (salade, protéine principale œuf)", () => {
    ok({ ...base, title: "Salade niçoise aux œufs durs", protein_main: "oeuf", ingredients: [...base.ingredients, { ...eggs, name: "œufs durs" }] });
    ok({ ...base, title: "Bowl poulet", steps_md: "Écaler 2 œufs durs.", ingredients: [...base.ingredients, eggs] });
  });
  it("la moindre préparation interdite fait basculer en « Sans conjoint »", () => {
    ko({ ...base, title: "Crêpes", ingredients: [...base.ingredients, eggs], steps_md: "Servir avec une omelette." });
    ko({ ...base, title: "Œufs durs mayonnaise", ingredients: [...base.ingredients, eggs] });
    ko({ ...base, title: "Salade", ingredients: [...base.ingredients, { ...eggs, name: "œufs mollets" }, { ...eggs, name: "œufs durs" }] });
    ko({ ...base, title: "Pancakes", ingredients: [...base.ingredients, eggs, { name: "crème pâtissière", quantity: 1, unit: "piece", store: "gms", scope: "famille" }] });
    ko({ ...base, title: "Gâteau au chocolat", ingredients: [...base.ingredients, eggs], steps_md: "Napper de crème anglaise." });
    ko({ ...base, title: "Muffins aux myrtilles", ingredients: [...base.ingredients, eggs] });
    ko({ ...base, title: "Quiche aux crêpes", ingredients: [...base.ingredients, eggs] });
  });
  it("des œufs sans contexte crêpe / pancake / œuf dur : « Sans conjoint »", () => {
    ko({ ...base, title: "Gratin de légumes", ingredients: [...base.ingredients, eggs] });
    ko({ ...base, protein_main: "oeuf" });
  });
  it("libellés des deux statuts", async () => {
    const { EGG_LABEL } = await import("../components/labels");
    expect(EGG_LABEL).toEqual({
      aucun: "Partageable (sans œuf ou crêpes / pancakes / œufs durs / gâteaux)",
      athlete_seule: "Sans conjoint (autres plats avec œufs)",
    });
  });
});

describe("plat complet hors-Lego (starch_included)", () => {
  it("autorise un déjeuner / dîner sans féculent Lego ; défaut false ; alias « plat_complet »", () => {
    expect(messages({ ...base, starch_included: true, lego: { starch_options: [], instructions: "2 parts" } })).toEqual([]);
    expect(RecipeSchema.parse(base).starch_included).toBe(false);
    expect(RecipeSchema.parse({ ...base, plat_complet: true, lego: { starch_options: [], instructions: "" } } as never).starch_included).toBe(true);
  });
});

describe("relecture : « plat complet » réservé aux déjeuners / dîners", () => {
  it("refusé sur une recette de collation seule", () => {
    expect(messages({ ...base, slots: ["collation"], starch_included: true, lego: { starch_options: [], instructions: "" } })).toContain("starch_included: « Plat complet » réservé aux déjeuners / dîners");
  });
});
