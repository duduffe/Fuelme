import type { BatchAppliance } from "./batch";
import { STARCH_INFO } from "./constants";
import { parseSteps, stepTimers } from "./cookView";
import type { Recipe } from "./recipe.schema";
import type { Starch } from "./shopping";
import { normalizeText, oneWay } from "./text";

/**
 * Les étapes d'une fiche, réparties pour le batch du dimanche : ce qui lance chaque cuisson, ce qui s'ajoute en cours de
 * route, ce qui se fait dans l'appareil à la fin, puis avant de mettre en boîtes. Ce qui n'a de sens qu'au moment de
 * manger est gardé à part, et dit au repas.
 */
export interface CookingText {
  /** Minutes entre le lancement et la fin de la cuisson, lues sur la fiche. */
  minutes: number;
  launch: string[];
  /** À faire tant de minutes avant la fin de la cuisson. */
  midway: { beforeEndMin: number; text: string }[];
  /** À la fin de la cuisson, avant de vider l'appareil. */
  closing: string[];
}
export interface DishText {
  /** La cuisson principale, puis chaque cuisson en plus de la fiche. */
  cookings: CookingText[];
  /** Avant de mettre en boîtes. */
  finish: string[];
  /** Au moment de manger. */
  serving: string[];
}

export type BatchTextRecipe = Pick<Recipe, "title" | "steps_md" | "appliance" | "temps_cuisson_autonome_min"> & Partial<Pick<Recipe, "extra_tasks">>;

const TAG_RE = /^\[(prep|cuisson|fin)\]\s*/i;
const SENTENCE_RE = /(?<=[.!])\s+(?=[A-ZÀ-ÖØ-ÞŒ0-9])/;

/** Conservation et parts : la mise en boîte du jour les donne, repas par repas. */
const STORE_RE = /\b(sous vide|en boites?|par repas|(?:pots?|sachets) de \d+|bocal|petits? pots?|repartir(?! dans)|portionner|conge(?:ler?|les|lent|lateur)|frigo|au frais|j ?\+ ?\d+|(?:un|deux) (?:diner|repas) ?\+|une boite|deux boites)\b/;
const STORE_FIRST_RE = /^(pots?|sachets|bocal|petits? pots?|peser|un diner|un repas|\d+ jours)\b/;
/** Se fait à table, ou le jour même. */
const SERVING_RE = /\b(au moment de servir|a table|le jour meme|le soir)\b|^(servir|dresser|assembler en bols?)\b/;
/** Commentaires de la fiche : rien à faire. */
const COMMENT_RE = /^(dessert de l.athlete|contient des oeufs|se mange|encore meilleur|tres pauvre|plus gras|plat gras|charcuterie|sans gluten|par portion|par collation|assiette athlete|portion athlete|part athlete|toujours ajoutee?|une fournee|rectifier|froids? ou)\b|pour ceux qui aiment|remplacent? le feculent|petit gout|\bpropose/;
/** Se termine dans le bol, la cocotte ou la poêle, avant de les vider. */
const CLOSING_RE = /\b(en fin de cuisson|hors du feu|vitesse|mixer|fecule|redui(?:re|t)|fremissement|egoutter|ajouter)\b|\d ?°c/;
const POT: ReadonlySet<BatchAppliance> = new Set(["cocotte_doufeu", "monsieur_cuisine", "wok_inox", "poele_fonte"]);

/** Commence par un verbe, donne une rubrique (« Sauce : … ») ou se cuit à part : la phrase se suffit. */
const ORDER_RE = /^(?!beurre|poivre|gingembre|concombre|sucre|vinaigre)\S+(?:er|ir|re)\b|^[^,.]{1,24} : |\b(?:a l.eau|a la poele|a la casserole)\b/;

const norm = (t: string) => normalizeText(t);
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const sentence = (t: string) => `${capital(t.trim().replace(/[\s,;:.]+$/, ""))}.`;
/** « Crème et moutarde. » devient « Ajoute : crème et moutarde. » */
const adding = (t: string) => (ORDER_RE.test(norm(t)) ? t : `Ajoute : ${t.charAt(0).toLowerCase()}${t.slice(1)}`);

interface Sentence { text: string; tag: string | null }

/** Phrases de la fiche ; une ligne sans marque suit la marque de la précédente. */
function sentences(md: string | null): Sentence[] {
  const steps = parseSteps(md);
  let tag: string | null = steps.some((s) => TAG_RE.test(s.text)) ? "prep" : null;
  return steps.flatMap(({ text }) => {
    const own = TAG_RE.exec(text)?.[1]?.toLowerCase();
    if (own) tag = own;
    return text.replace(TAG_RE, "").split(SENTENCE_RE).map((t) => ({ text: t, tag }));
  });
}

/** Où finit la cuisson : la phrase qui cite la plus longue durée, ou les marques de la fiche ; et cette durée. */
function cookedFrom(list: readonly Sentence[], cooksAlone: boolean): { isCooked: (s: Sentence, i: number) => boolean; longest: number } {
  let cut = list.length;
  let longest = 0;
  const tagged = list.some((s) => s.tag !== null);
  if (cooksAlone)
    list.forEach((s, i) => {
      const min = Math.max(0, ...stepTimers(oneWay(s.text)));
      if (min > 0 && min >= longest && s.tag !== "fin") [cut, longest] = [i + 1, min];
    });
  return { isCooked: tagged ? (s) => s.tag === "fin" : (_, i) => i >= cut, longest };
}

/** Une phrase sans ce qui parle de conservation ni de parts ; vide s'il ne reste rien à faire. */
function withoutStorage(text: string): string {
  const kept: string[] = [];
  for (const part of text.split(/\s*;\s*/)) {
    const clauses = part.split(/\s*[,:]\s+/);
    if (!clauses.some((c) => STORE_RE.test(norm(c)))) {
      kept.push(part);
      continue;
    }
    const good = STORE_FIRST_RE.test(norm(clauses[0]!)) ? [] : clauses.filter((c) => !STORE_RE.test(norm(c)));
    if (good.length) kept.push(good.join(", "));
    break; // La suite d'une phrase de rangement parle encore de rangement.
  }
  return kept.join(" ; ");
}

/** Une seule façon de faire, sans geste au milieu d'une cuisson qui s'en passe. */
const clean = (text: string): string =>
  oneWay(text.replace(/,?\s*(?:(?:en )?(?:remuant|remuer|retournant|retourner|secouant|secouer)[^,;.]*à mi-cuisson|arroser une fois|sans surveillance)/gi, "")).replace(/\s+([,.])/g, "$1");

const extraWord = (label: string) => norm(label).split(/[\s(]+/)[0]!;
const isRound = (label: string) => /^\d+e cuisson/.test(label);

export function dishText(r: BatchTextRecipe): DishText {
  const extras = (r.extra_tasks ?? []).filter((t) => !isRound(t.label));
  const cookings: CookingText[] = [r, ...(r.extra_tasks ?? [])].map((t) => ({ minutes: t.temps_cuisson_autonome_min, launch: [], midway: [], closing: [] }));
  const main = cookings[0]!;
  const finish: string[] = [];
  const serving: string[] = [];
  // Une cuisson à part a sa propre étape : sa phrase n'est pas dans celle du plat.
  const list = sentences(r.steps_md).filter(({ text }) => {
    const plain = norm(text);
    const k = extras.findIndex((t) => plain.includes(extraWord(t.label)) && /varoma|monsieur cuisine|panier/.test(plain));
    if (k >= 0) cookings[(r.extra_tasks ?? []).indexOf(extras[k]!) + 1]!.launch.push(sentence(clean(text.replace(/^(?:en parallèle\s*:|pendant ce temps\s*,)\s*/i, ""))));
    return k < 0;
  });
  const { isCooked, longest } = cookedFrom(list, r.temps_cuisson_autonome_min > 0);

  list.forEach((s, i) => {
    const raw = s.text;
    const plain = norm(raw);
    if (COMMENT_RE.test(plain)) return;
    if (SERVING_RE.test(plain)) {
      const text = clean(withoutStorage(raw));
      return void (text && serving.push(sentence(text)));
    }
    const meanwhile = /^pendant ce temps\s*,\s*/i.exec(raw);
    if (meanwhile) return void main.midway.push({ beforeEndMin: r.temps_cuisson_autonome_min, text: sentence(clean(raw.slice(meanwhile[0].length))) });
    const late = Number(/(\d+) min (?:de plus|avant la fin)/.exec(plain)?.[1] ?? 0);
    if (late > 0 && late < r.temps_cuisson_autonome_min)
      return void main.midway.push({ beforeEndMin: late, text: adding(sentence(clean(raw.replace(/,?\s*(\d+ min) avant la fin/i, ", $1 de plus")))) });
    const text = clean(withoutStorage(raw));
    if (!text.replace(/[\s.;,]/g, "")) return;
    if (isCooked(s, i)) return void (POT.has(r.appliance) && CLOSING_RE.test(norm(text)) ? main.closing : finish).push(adding(sentence(text.replace(/ en fin de cuisson/i, ""))));
    // « … 35 min, sans y toucher ; reposer 5 min, trancher » : la fin attend la sortie du four.
    const [, cook, rest] = /^(.*?\d+ ?(?:min|h)\b.*?)(?:\s*;\s*|,\s*(?:puis\s+)?)((?:reposer|égoutter|mixer|trancher)\b.*)$/i.exec(text) ?? [];
    main.launch.push(sentence(rest && r.temps_cuisson_autonome_min > 0 ? cook! : text));
    if (rest && r.temps_cuisson_autonome_min > 0) (/^(?:mixer|égoutter)/i.test(rest) ? main.closing : finish).push(sentence(rest));
  });
  // La fiche compte parfois la mise en route dans la durée du plan : une fois lancé, c'est la durée écrite qui vaut.
  const late = main.midway.reduce((m, x) => Math.max(m, x.beforeEndMin < r.temps_cuisson_autonome_min ? x.beforeEndMin : 0), 0);
  if (longest > 0 && longest + late < r.temps_cuisson_autonome_min) {
    main.minutes = longest + late;
    for (const x of main.midway) x.beforeEndMin = Math.min(x.beforeEndMin, main.minutes);
  }

  (r.extra_tasks ?? []).forEach((t, i) => {
    const c = cookings[i + 1]!;
    if (isRound(t.label)) {
      c.minutes = main.minutes;
      c.launch.push(...main.launch);
      c.midway.push(...main.midway);
      c.closing.push(...main.closing);
    } else if (/\(varoma\)$/i.test(t.label)) {
      // Durée comptée avec la montée en vapeur : celle du minuteur, pas celle de la fiche.
      const what = t.label.replace(/\s*\(varoma\)|\s*vapeur/gi, "").trim();
      c.launch = [`Verse 1 L d'eau chaude dans le bol du Monsieur Cuisine, mets dans le Varoma : ${what.charAt(0).toLowerCase()}${what.slice(1)}.`, `Vapeur : ${t.temps_cuisson_autonome_min} min.`];
    } else if (c.launch.length === 0) c.launch.push(sentence(t.label));
  });
  return { cookings, finish, serving };
}

/** Cuisson d'un féculent, du poids cru à l'égouttage ; l'eau qui bout compte dans la durée du plan (`STARCH_INFO.cookMin`). */
export const starchText = (starch: Starch, rawG: number, pot: boolean): CookingText => ({ minutes: STARCH_INFO[starch].cookMin, ...starchOrders(starch, rawG, pot) });
function starchOrders(starch: Starch, rawG: number, pot: boolean): Omit<CookingText, "minutes"> {
  const raw = `${rawG.toLocaleString("fr-FR")} g`;
  const boil = (what: string, min: number, drain: string) => ({
    launch: ["Remplis une grande casserole d'eau, sale-la, couvre, feu fort."],
    midway: [{ beforeEndMin: min, text: `L'eau bout : verse ${raw} de ${what}, sans couvercle.` }],
    closing: [drain],
  });
  switch (starch) {
    case "riz_basmati": return boil("riz basmati rincé", 12, "Éteins et égoutte le riz.");
    case "pates_semi_completes": return boil("pâtes semi-complètes", 9, "Éteins et égoutte les pâtes.");
    case "quinoa": return boil("quinoa rincé", 12, "Éteins et égoutte le quinoa.");
    case "semoule":
      return { launch: [`Mets ${raw} de semoule dans un saladier.`, `Verse ${Math.round(rawG * 1.5 / 10) * 10} ml d'eau bouillante salée, couvre.`], midway: [], closing: ["Égrène la semoule à la fourchette."] };
    case "lentilles":
      return {
        launch: [`Rince ${raw} de lentilles, mets-les dans le bol du Monsieur Cuisine.`, `Verse ${(Math.max(2, Math.ceil(rawG * 3 / 500)) / 2).toLocaleString("fr-FR")} L d'eau chaude : 35 min à 100 °C, sens inverse, vitesse 1.`],
        midway: [], closing: ["Égoutte les lentilles, vide le bol."],
      };
    case "pomme_de_terre":
      return pot
        ? { launch: [`Coupe ${raw} de pommes de terre en morceaux, mets-les dans une casserole.`, "Couvre-les d'eau froide salée, couvercle, feu fort : 30 min."], midway: [], closing: ["Éteins et égoutte les pommes de terre."] }
        : { launch: [`Coupe ${raw} de pommes de terre en quartiers, mets-les dans le Varoma.`, "Verse 1 L d'eau chaude dans le bol du Monsieur Cuisine. Vapeur : 30 min."], midway: [], closing: ["Sors les pommes de terre du Varoma, vide le bol."] };
    case "patate_douce":
      return { launch: [`Épluche ${raw} de patate douce, coupe-la en dés de 2 cm sur une plaque.`, "Air Fry 200 °C, 25 min."], midway: [], closing: ["Sors la patate douce du four."] };
  }
}
