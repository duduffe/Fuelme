import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintRecipe } from "./recipe.lint";
import { PHASE_BY_APPLIANCE, RecipeFileSchema, RecipeSchema, type RecipeInput } from "./recipe.schema";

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
    const recipes = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8")));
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

describe("RecipeSchema — allergie œufs (bloquant)", () => {
  const withEggs = { ...base, ingredients: [...base.ingredients, { name: "Œufs BBC", quantity: 4, unit: "piece", store: "gms", scope: "famille" }] };

  it("des œufs sans statut sont refusés", () => {
    expect(messages(withEggs)).toEqual(["egg_status: Contient des œufs : précise le statut œuf (allergie conjoint)"]);
  });
  it("mayonnaise détectée comme œuf, et interdite dans la part famille", () => {
    expect(messages({ ...base, ingredients: [{ name: "mayonnaise maison", quantity: 50, unit: "g", store: "gms", scope: "famille" }] })).toEqual([
      "ingredients.0.scope: Allergie conjoint : œuf cru / non cuit à cœur interdit dans la part famille (ou statut « Sans conjoint / œufs libres »)",
      "egg_status: Contient des œufs : précise le statut œuf (allergie conjoint)",
    ]);
  });
  it("œuf détecté dans le titre ou via la protéine principale", () => {
    expect(messages({ ...base, title: "Omelette du dimanche" })).toContain("egg_status: Contient des œufs : précise le statut œuf (allergie conjoint)");
    expect(messages({ ...base, protein_main: "oeuf" })).toEqual(["egg_status: Contient des œufs : précise le statut œuf (allergie conjoint)"]);
    expect(messages({ ...base, ingredients: [{ name: "Omelette nature", quantity: 2, unit: "piece", store: "gms", scope: "famille" }] }).some((m) => m.startsWith("egg_status: Contient des œufs"))).toBe(true);
  });
  it("cuit à cœur au four ne couvre pas une mayonnaise crue dans la part famille", () => {
    const quiche = {
      ...withEggs, egg_status: "cuit_a_coeur_four", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40,
    };
    expect(messages(quiche)).toEqual([]);
    expect(messages({ ...quiche, ingredients: [...quiche.ingredients, { name: "Mayonnaise maison (jaune d'œuf cru)", quantity: 50, unit: "g", store: "gms", scope: "famille" }] }))
      .toEqual(["ingredients.2.scope: Allergie conjoint : œuf cru / non cuit à cœur interdit dans la part famille (ou statut « Sans conjoint / œufs libres »)"]);
    expect(messages({ ...quiche, ingredients: [...quiche.ingredients, { name: "oeuf mollet", quantity: 1, unit: "piece", store: "gms", scope: "athlete" }] })).toEqual([]);
  });
  it("cuit à cœur exige four ≥ 180 °C pendant ≥ 35 min", () => {
    expect(messages({ ...withEggs, egg_status: "cuit_a_coeur_four" })).toHaveLength(1); // air fry 20 min
    expect(messages({ ...withEggs, egg_status: "cuit_a_coeur_four", appliance: "four_180", oven_temp_c: 170, temps_cuisson_autonome_min: 40 })).toHaveLength(1);
    expect(messages({ ...withEggs, egg_status: "cuit_a_coeur_four", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 34 })).toHaveLength(1);
    expect(messages({ ...withEggs, egg_status: "cuit_a_coeur_four", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 35 })).toEqual([]);
  });
  it("cuit à cœur accepté via une tâche secondaire au four", () => {
    expect(messages({
      ...withEggs, egg_status: "cuit_a_coeur_four",
      extra_tasks: [{ label: "Clafoutis", appliance: "four_180", oven_temp_c: 180, prep_active_min: 10, temps_cuisson_autonome_min: 40 }],
    })).toEqual([]);
  });
  it("« Sans conjoint / œufs libres » : omelette, mayo, œufs mollets acceptés, même dans la part famille", () => {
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
  it("sans statut, ou « cuit à cœur » avec préparation crue en part famille : toujours bloqué", () => {
    expect(messages({ ...base, title: "Omelette aux herbes", protein_main: "oeuf" })).toContain("egg_status: Contient des œufs : précise le statut œuf (allergie conjoint)");
    expect(messages({ ...withEggs, egg_status: "cuit_a_coeur_four" })[0]).toMatch(/four ≥ 180 °C/);
  });
});

describe("RecipeSchema — exclusions (bloquant)", () => {
  it.each(["Pavé de saumon", "filet de cabillaud", "Tofu fumé", "escalope de veau", "gigot d'agneau", "Pois chiches", "pâte de curry", "lait de coco",
    "Falafels", "Crème coco", "Gigot", "Haddock fumé", "Lieu jaune", "dos de colin", "poulet tikka"])(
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
    expect(lintRecipe(RecipeSchema.parse({ ...base, slots: ["collation"], lego: undefined, macros_athlete: { protein_g: 40, carbs_g: 5, fat_g: 8 } }))[0]?.message).toMatch(/hors cible collation/);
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

describe("détection des œufs élargie (relecture jalon 5)", () => {
  it.each(["Crêpes jambon-fromage", "Pancakes protéinés", "Gaufres", "Pâtes fraîches carbonara", "Céleri rémoulade", "Salade César", "Pain perdu", "Cordon bleu maison", "Eggs benedict", "Lemon curd"])(
    "« %s » sans statut œuf → refusé",
    (title) => {
      expect(messages({ ...base, title }).some((m) => m.startsWith("egg_status"))).toBe(true);
    },
  );
  it("œuf mentionné seulement dans les étapes → statut obligatoire", () => {
    expect(messages({ ...base, steps_md: "Servir avec un œuf mollet." }).some((m) => m.startsWith("egg_status"))).toBe(true);
  });
  it("« cuit à cœur » ne couvre pas un œuf mollet / dur / omelette, même avec une tâche au four valide", () => {
    const oven = { appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40, egg_status: "cuit_a_coeur_four" };
    expect(messages({ ...base, ...oven, title: "Bowl œuf mollet & légumes rôtis" })[0]).toMatch(/préparation d'œuf non cuite au four/);
    expect(messages({ ...base, ...oven, title: "Salade et œufs durs" })[0]).toMatch(/« oeufs durs »/);
    expect(messages({ ...base, ...oven, title: "Légumes rôtis", steps_md: "Ajouter une omelette baveuse." })[0]).toMatch(/omelette/);
  });
  it("pas de faux positif : quiche cuite à cœur dont les étapes parlent de légumes crus", () => {
    const quiche = {
      ...base, title: "Quiche lorraine", appliance: "four_180", oven_temp_c: 180, temps_cuisson_autonome_min: 40, egg_status: "cuit_a_coeur_four",
      ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "famille" }], steps_md: "Servir avec des légumes crus.",
    };
    expect(messages(quiche)).toEqual([]);
  });
});
