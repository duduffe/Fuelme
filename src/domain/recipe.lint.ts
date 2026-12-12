import { PROTEIN } from "./constants";
import { RAW_ONLY_RE, type Recipe } from "./recipe.schema";
import { keepDays } from "./riche";
import { normalizeText } from "./text";

export interface LintWarning {
  path: (string | number)[];
  message: string;
}

/** Leucine du repas complet : celle de la fiche, plus le minimum apporté par le féculent Lego servi à côté d'un plat. */
export function mealLeucineG(r: Pick<Recipe, "macros_athlete" | "slots" | "starch_included" | "lego">): number | undefined {
  const leu = r.macros_athlete.leucine_g;
  if (leu === undefined) return undefined;
  const withStarch = r.slots.some((s) => s === "dejeuner" || s === "diner") && !r.starch_included && (r.lego?.starch_options.length ?? 0) > 0;
  return Math.round((leu + (withStarch ? PROTEIN.legoStarchLeucineG : 0)) * 100) / 100;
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
  if (r.macros_athlete.leucine_g !== undefined && mealLeucineG(r)! < PROTEIN.leucineMinG - 1e-9)
    w.push({ path: ["macros_athlete", "leucine_g"], message: `Leucine < ${PROTEIN.leucineMinG} g par prise` });
  const cooks = r.appliance !== "aucun" || r.extra_tasks.some((t) => t.appliance !== "aucun");
  r.ingredients.forEach((ing, i) => {
    if (cooks && RAW_ONLY_RE.test(normalizeText(ing.name)))
      w.push({ path: ["ingredients", i, "name"], message: "Épinards / endives : à servir crus uniquement" });
  });
  if (r.batch_cooking && r.slots.includes("diner") && r.storage === null)
    w.push({ path: ["storage"], message: "Plat batch-cooké sans mode de conservation" });
  const keep = keepDays(r);
  if (r.storage && keep !== null && keep < r.storage.keeps_days)
    w.push({
      path: ["storage", "keeps_days"],
      message: `Cadre Riché : viande cuite ${r.storage.mode === "sous_vide" ? "≤ 5 j sous vide" : "≤ 72 h au frigo"} → servie jusqu'à J+${keep} après le batch, au-delà congélateur`,
    });
  return w;
}
