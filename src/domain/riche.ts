import { NEGATION_RE } from "./constants";
import type { Recipe } from "./recipe.schema";
import { normalizeText } from "./text";
import { toMinutes, type HHMM, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/**
 * Cadre micronutrition Denis Riché (docs/DECISIONS.md) : santé de la muqueuse intestinale avant la
 * performance. Fonctions pures :
 * - conservation : viande cuite ≤ 72 h au frigo, ≤ 5 j sous vide, au-delà congélateur ;
 * - profil digestif d'une recette (avant une séance dure) et composition (approche d'une compétition) ;
 * - fenêtres : 24 h avant une séance dure, 48 h avant une compétition.
 */

// ---------------------------------------------------------------------------------------------
// Conservation
// ---------------------------------------------------------------------------------------------

/** Viande et produits de la mer cuits : 3 jours au frigo, 5 jours sous vide (histamine). */
export const RICHE_KEEP = { fridgeMaxDays: 3, vacuumMaxDays: 5 } as const;

const ANIMAL_PROTEINS: ReadonlySet<Recipe["protein_main"]> = new Set(["boeuf", "porc", "poulet", "dinde", "jambon", "crevettes", "moules", "bulots", "poisson"]);

/** Le plat (ou la base) contient-il de la viande ou des produits de la mer cuits ? */
export const containsCookedMeat = (r: Pick<Recipe, "protein_main"> & { kind?: Recipe["kind"]; base_type?: Recipe["base_type"] }): boolean =>
  ANIMAL_PROTEINS.has(r.protein_main) || (r.kind === "base" && r.base_type === "proteine");

/**
 * Durée de conservation retenue (jours depuis le batch) : celle de la fiche, plafonnée à 3 j au frigo
 * et 5 j sous vide pour un plat avec viande / produits de la mer ; congélateur inchangé.
 */
export function keepDays(
  r: Pick<Recipe, "protein_main"> & { kind?: Recipe["kind"]; base_type?: Recipe["base_type"]; storage?: Recipe["storage"] | null },
): number | null {
  const s = r.storage;
  if (!s) return null;
  if (!containsCookedMeat(r) || s.mode === "congelateur") return s.keeps_days;
  return Math.min(s.keeps_days, s.mode === "sous_vide" ? RICHE_KEEP.vacuumMaxDays : RICHE_KEEP.fridgeMaxDays);
}

// ---------------------------------------------------------------------------------------------
// Profil d'une recette
// ---------------------------------------------------------------------------------------------

const words = (list: readonly string[]) => new RegExp(`(?<![a-z])(?:${list.join("|")})(?![a-z])`);

/** Crudités (avant séance dure : à éviter). */
const RAW_RE = words([
  "crudites?", "salades?", "mache", "roquette", "laitue", "endives? crues?", "carottes? rapees?", "concombres?", "radis",
  "cresson", "pousses? d epinards?", "epinards? crus", "chou cru", "avocats?", "crudite",
]);
const RAW_EXCEPT_RE = /\bhuile\b.*|\bjambon cru\b/;
/** Légumes croquants (wok al dente) : à éviter avant séance dure. */
const CRUNCHY_RE = words(["al dente", "croquants?", "croquantes?"]);
const HARD_CHEESE_RE = words(["parmesan", "comte", "emmental", "gruyere", "beaufort", "cantal", "mimolette", "abondance", "tomme", "fromage rape", "grana padano"]);
const RED_MEAT_RE = words(["boeuf", "steaks? haches?", "rumsteck", "bavette", "paleron", "gite", "joue de boeuf", "entrecote", "faux filet"]);
const GLUTEN_RE = words([
  "ble", "farine", "pains?", "pates?", "spaghettis?", "tagliatelles?", "penne", "lasagnes?", "coquillettes", "nouilles", "semoule", "boulgour",
  "couscous", "avoine", "son d avoine", "orge", "seigle", "epeautre", "kamut", "triticale", "chapelure", "biscottes?", "tortillas?", "wraps?",
  "granola", "muesli", "gnocchis?", "galettes? de ble", "pate brisee", "pate feuilletee", "pate a pizza", "crackers?",
]);
const GLUTEN_EXCEPT_RE = /\b(farine|nouilles|galettes?|pates?) de (riz|mais|sarrasin|chataigne|lentilles?|pois)\b|\bsans gluten\b|\bpate de (curry|sesame)\b/;
const CASEIN_RE = words([
  "lait", "laits", "fromages?", "skyr", "yaourts?", "yogourts?", "fromage blanc", "faisselle", "cottage", "creme", "mozzarella", "ricotta",
  "mascarpone", "parmesan", "comte", "emmental", "gruyere", "beaufort", "cantal", "raclette", "quark", "hipro", "kefir",
]);
const CASEIN_EXCEPT_RE = /.*\b(chevre|brebis)\b.*|\blait (de|d) (coco|amande|avoine|riz|soja|noisette)\b|\bcreme de (marrons?|coco)\b/;
const POTATO_RE = words(["pommes? de terre", "patates?(?! douces?)", "grenailles?", "frites"]);

const GLUTEN_STARCH: ReadonlySet<string> = new Set(["pates_semi_completes", "semoule"]);
const POTATO_STARCH: ReadonlySet<string> = new Set(["pomme_de_terre"]);
const CASEIN_PROTEINS: ReadonlySet<Recipe["protein_main"]> = new Set(["skyr", "hipro"]);

export type RicheRecipe = Pick<Recipe, "slug" | "title" | "protein_main"> & {
  kind?: Recipe["kind"];
  base_type?: Recipe["base_type"];
  appliance?: Recipe["appliance"];
  extra_tasks?: Recipe["extra_tasks"];
  lego?: Recipe["lego"] | null;
  ingredients?: readonly { name?: string; base?: string | null }[];
  /** Choix de l'Athlète : `null` / absent = déduit de la recette. */
  digestion?: "douce" | "standard" | null;
};

export interface RicheProfile {
  /** Digestion douce : servable avant une séance dure (légumes très cuits, pelés, fondants). */
  digestion: "douce" | "standard";
  /** `true` : la digestion vient d'un choix sur la fiche, pas de la déduction. */
  digestionSet: boolean;
  /** Raisons d'une digestion « standard » déduite (crudités, wok croquant, viande rouge, fromage à pâte dure, base). */
  reasons: string[];
  redMeat: boolean;
  gluten: boolean;
  casein: boolean;
  potato: boolean;
}

const hit = (texts: readonly string[], re: RegExp, except?: RegExp) => texts.some((t) => re.test(except ? t.replace(except, " ") : t));

/**
 * Profil Riché d'une recette, déduit du titre, des ingrédients, de l'appareil et du féculent Lego ;
 * un plat d'assemblage hérite de ses bases (`bases` : bases du catalogue par slug).
 */
export function richeProfile(r: RicheRecipe, bases: ReadonlyMap<string, RicheRecipe> = new Map(), depth = 0): RicheProfile {
  const texts = [r.title, ...(r.ingredients ?? []).map((i) => i.name ?? "")].map((t) => normalizeText(t).replace(/['’-]/g, " "));
  const starch = r.lego?.starch_options[0];
  const used = depth === 0 ? [...new Set((r.ingredients ?? []).map((i) => i.base).filter((b): b is string => !!b))] : [];
  const fromBases = used.map((b) => bases.get(b)).filter((b): b is RicheRecipe => !!b).map((b) => ({ b, p: richeProfile(b, bases, depth + 1) }));

  const redMeat = r.protein_main === "boeuf" || hit(texts, RED_MEAT_RE) || fromBases.some((x) => x.p.redMeat);
  const raw = hit(texts, RAW_RE, RAW_EXCEPT_RE);
  // Une sauce réduite au wok n'a pas de légumes croquants.
  const sauce = r.kind === "base" && r.base_type === "sauce";
  const crunchy = (!sauce && (r.appliance === "wok_inox" || (r.extra_tasks ?? []).some((t) => t.appliance === "wok_inox"))) || hit(texts, CRUNCHY_RE);
  const hardCheese = hit(texts, HARD_CHEESE_RE);
  const reasons: string[] = [];
  if (raw) reasons.push("crudités");
  if (crunchy) reasons.push("légumes croquants (wok)");
  if (redMeat) reasons.push("viande rouge");
  if (hardCheese) reasons.push("fromage à pâte dure");
  for (const { b, p } of fromBases) if (p.digestion === "standard") reasons.push(`base « ${b.title} »`);
  const auto = reasons.length ? "standard" : "douce";
  return {
    digestion: r.digestion ?? auto,
    digestionSet: !!r.digestion,
    reasons: r.digestion ? [] : reasons,
    redMeat,
    gluten: hit(texts, GLUTEN_RE, GLUTEN_EXCEPT_RE) || (!!starch && GLUTEN_STARCH.has(starch)) || fromBases.some((x) => x.p.gluten),
    casein: CASEIN_PROTEINS.has(r.protein_main) || hit(texts, CASEIN_RE, CASEIN_EXCEPT_RE) || fromBases.some((x) => x.p.casein),
    potato: hit(texts, POTATO_RE) || (!!starch && POTATO_STARCH.has(starch)) || fromBases.some((x) => x.p.potato),
  };
}

/** Ce qui gêne avant une compétition (48 h) : gluten, caséine de vache, pommes de terre. */
export function raceIssues(p: Pick<RicheProfile, "gluten" | "casein" | "potato">): string[] {
  return [p.gluten && "gluten", p.casein && "caséine (lait de vache)", p.potato && "pommes de terre"].filter((x): x is string => !!x);
}

// ---------------------------------------------------------------------------------------------
// Séances dures et fenêtres
// ---------------------------------------------------------------------------------------------

/** Séance VO2max (VO2, VMA, PMA) d'après le titre / la description (négations neutralisées). */
const VO2_RE = /\b(vo2\s?max|vo2|vma|pma)\b/;
export function isVo2max(w: { title: string; description?: string | null }): boolean {
  const text = normalizeText(`${w.title} ${w.description ?? ""}`).replace(/[-_/]/g, " ").replace(NEGATION_RE, " ");
  return VO2_RE.test(text);
}

export const RICHE_WINDOWS = { hardBeforeH: 24, raceBeforeH: 48 } as const;

export interface HardEffort {
  date: IsoDate;
  start: HHMM;
  title: string;
  /** `dure` : VO2max ou grosse séance d'un Jour Rouge ; `course` : compétition. */
  kind: "dure" | "course";
}

export interface MealRef {
  date: IsoDate;
  slot: MealSlot;
  time: HHMM;
}

export interface MealWindow {
  /** Séance dure (ou compétition) dans les 24 h qui suivent le repas. */
  preEffort?: string;
  /** Compétition dans les 48 h qui suivent le repas. */
  raceSoon?: string;
}

const at = (date: IsoDate, time: HHMM) => Date.parse(`${date}T00:00:00Z`) / 60_000 + toMinutes(time);

/**
 * Repas concernés : séance dure (ou compétition) dans les 24 h qui suivent → digestion douce ;
 * compétition dans les 48 h → sans gluten, caséine de vache ni pommes de terre. Clé `date#slot`.
 */
export function mealWindows(meals: readonly MealRef[], efforts: readonly HardEffort[]): Map<string, MealWindow> {
  const out = new Map<string, MealWindow>();
  for (const m of meals) {
    const t = at(m.date, m.time);
    const w: MealWindow = {};
    for (const e of [...efforts].sort((a, b) => at(a.date, a.start) - at(b.date, b.start))) {
      const delta = at(e.date, e.start) - t;
      if (delta <= 0) continue;
      if (!w.preEffort && delta <= RICHE_WINDOWS.hardBeforeH * 60) w.preEffort = e.title;
      if (!w.raceSoon && e.kind === "course" && delta <= RICHE_WINDOWS.raceBeforeH * 60) w.raceSoon = e.title;
    }
    if (w.preEffort || w.raceSoon) out.set(`${m.date}#${m.slot}`, w);
  }
  return out;
}

/**
 * Efforts durs d'un jour : compétition, séance VO2max (cardio), et grosse séance d'un Jour Rouge
 * (`big`, voir `bigSession`). Séances zappées ignorées.
 */
/** Course A (objectif) : priorité A, ou inconnue (prudence). */
export const isRaceA = (w: { isRace?: boolean; raceCategory?: "A" | "B" | "C" | null }): boolean => !!w.isRace && (w.raceCategory ?? "A") === "A";

export function hardEffortsOf(
  date: IsoDate,
  sessions: readonly {
    category: string;
    start: HHMM;
    workout: { title: string; description?: string | null; isRace?: boolean; raceCategory?: "A" | "B" | "C" | null };
  }[],
  big: { start: HHMM; title: string } | null,
): HardEffort[] {
  const out: HardEffort[] = [];
  for (const s of sessions) {
    if (s.category !== "cardio") continue;
    // Approche de compétition (48 h) : courses A seulement ; B / C = séance dure (24 h). Priorité inconnue → A.
    if (s.workout.isRace) out.push({ date, start: s.start, title: s.workout.title, kind: isRaceA(s.workout) ? "course" : "dure" });
    else if (isVo2max(s.workout)) out.push({ date, start: s.start, title: s.workout.title, kind: "dure" });
  }
  if (big && !out.some((e) => e.start === big.start)) out.push({ date, start: big.start, title: big.title, kind: "dure" });
  return out.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
}
