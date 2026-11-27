import { PROTEIN } from "./constants";
import { RAW_ONLY_RE, type Recipe } from "./recipe.schema";
import { normalizeText } from "./text";

export interface LintWarning {
  path: (string | number)[];
  message: string;
}

/** Avertissements non bloquants affichés dans le formulaire CRUD. */
export function lintRecipe(r: Recipe): LintWarning[] {
  const w: LintWarning[] = [];
  const p = r.macros_athlete.protein_g;
  const mains = r.slots.filter((s) => s !== "collation");
  const [mainMin, mainMax] = PROTEIN.mainMeal.range;
  const [colMin, colMax] = PROTEIN.collation.range;
  if (!r.is_sos && mains.length > 0 && (p < mainMin || p > mainMax))
    w.push({ path: ["macros_athlete", "protein_g"], message: `Protéines ${p} g hors cible repas ${mainMin}–${mainMax} g` });
  if (!r.is_sos && r.slots.includes("collation") && (p < colMin || p > colMax))
    w.push({ path: ["macros_athlete", "protein_g"], message: `Protéines ${p} g hors cible collation ${colMin}–${colMax} g` });
  if (r.macros_athlete.leucine_g !== undefined && r.macros_athlete.leucine_g < PROTEIN.leucineMinG)
    w.push({ path: ["macros_athlete", "leucine_g"], message: `Leucine < ${PROTEIN.leucineMinG} g par prise` });
  const cooks = r.appliance !== "aucun" || r.extra_tasks.some((t) => t.appliance !== "aucun");
  r.ingredients.forEach((ing, i) => {
    if (cooks && RAW_ONLY_RE.test(normalizeText(ing.name)))
      w.push({ path: ["ingredients", i, "name"], message: "Épinards / endives : à servir crus uniquement" });
  });
  if (r.batch_cooking && r.slots.includes("diner") && r.storage === null)
    w.push({ path: ["storage"], message: "Plat batch-cooké sans mode de conservation" });
  return w;
}
