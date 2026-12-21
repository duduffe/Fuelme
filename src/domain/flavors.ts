import { normalizeText } from "./text";

/**
 * Variété des saveurs (Athlète, 21 décembre 2026 : « je veux avoir de la diversité au sein de ma semaine et entre mes
 * semaines […] Je veux aussi goûter des choses dont je n'ai pas l'habitude »). Fonctions pures : la saveur d'un plat est
 * lue dans son titre puis dans ses ingrédients (rien à saisir, les recettes ajoutées à la main sont reconnues aussi).
 * `discovery` : cuisine d'ailleurs, hors des plats habituels du foyer.
 */
export interface Flavor { id: string; label: string; discovery: boolean; re: RegExp }

/** Ordre = priorité : la première saveur reconnue l'emporte (les plus typées d'abord). */
export const FLAVORS: readonly Flavor[] = [
  { id: "coree", label: "Corée", discovery: true, re: /\b(bulgogi|coreen(ne)?s?|gochujang|bibimbap)\b/ },
  { id: "japon", label: "Japon", discovery: true, re: /\b(miso|japonais(es?)?|japon|yakitori|donburi)\b/ },
  { id: "chine", label: "Chine", discovery: true, re: /\b(cinq epices|kung pao|chinois(es?)?|chine)\b/ },
  { id: "asie_sud_est", label: "Asie du Sud-Est", discovery: true, re: /\b(citronnelle|larb|bo bun|gado gado|thaie?s?|vietnam|vietnamien(ne)?s?|laos|indonesie|satay)\b/ },
  { id: "grece", label: "Grèce", discovery: true, re: /\b(souvlakis?|saganaki|tzatziki|moussaka|grec(que)?s?|grece|feta)\b/ },
  { id: "orient", label: "Maghreb et Levant", discovery: true, re: /\b(tajines?|shawarma|keftas?|ras el hanout|tahin|zaatar|sumac|turque?s?|turquie|levant|marocain(e)?s?|libanais(es?)?)\b/ },
  { id: "afrique", label: "Afrique de l'Ouest", discovery: true, re: /\b(yassa|mafe|senegal|mali)\b/ },
  { id: "europe_est", label: "Europe de l'Est", discovery: true, re: /\b(goulash|hongrois(es?)?|georgien(ne)?s?|tchakhokhbili|polonais(es?)?)\b/ },
  { id: "nord", label: "Scandinavie", discovery: true, re: /\b(suedois(es?)?|airelles?|scandinaves?)\b/ },
  { id: "portugal", label: "Portugal", discovery: true, re: /\b(piri piri|portugais(es?)?|portugal)\b/ },
  { id: "espagne", label: "Espagne", discovery: true, re: /\b(al ajillo|espagnole?s?|espagne|romesco)\b/ },
  { id: "argentine", label: "Argentine", discovery: true, re: /\b(chimichurri|argentine?s?)\b/ },
  { id: "rome", label: "Italie romaine", discovery: true, re: /\b(a la romaine|artichauts?|panzanella)\b/ },
  // Saveurs habituelles du foyer.
  { id: "moutarde", label: "moutarde", discovery: false, re: /\bmoutarde\b/ },
  { id: "soja_gingembre", label: "soja et gingembre", discovery: false, re: /\b(soja|teriyaki|gingembre)\b/ },
  { id: "aigre_doux", label: "aigre-doux et barbecue", discovery: false, re: /\b(aigre doux|barbecue|ananas)\b/ },
  { id: "champignons", label: "champignons", discovery: false, re: /\bchampignons?\b/ },
  { id: "provence", label: "Provence", discovery: false, re: /\b(provencales?|ratatouille|olives?|pesto)\b/ },
  { id: "paprika", label: "paprika et chili", discovery: false, re: /\b(paprika|chili)\b/ },
  { id: "citron", label: "citron", discovery: false, re: /\bcitrons?\b/ },
  { id: "tomate", label: "sauce tomate", discovery: false, re: /\b(tomates?|bolognaise)\b/ },
];
const BY_ID = new Map(FLAVORS.map((f) => [f.id, f]));
export const flavorLabel = (id: string) => BY_ID.get(id)?.label ?? id;

interface FlavorRecipe { title: string; ingredients?: readonly { name?: string }[] }
const flat = (t: string) => normalizeText(t).replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Saveur d'un plat, `null` si aucune n'est reconnue. Les ingrédients ne servent qu'aux saveurs « à découvrir » : un filet
 * de citron ou une cuillère de moutarde dans la fiche ne fait pas la saveur du plat, le titre oui.
 */
export function flavorOf(r: FlavorRecipe | undefined): Flavor | null {
  if (!r) return null;
  // Le classement du menu relit chaque fiche des centaines de fois par semaine : une seule lecture par fiche.
  let found = KNOWN.get(r);
  if (found === undefined) KNOWN.set(r, (found = readFlavor(r)));
  return found;
}

const KNOWN = new WeakMap<FlavorRecipe, Flavor | null>();
function readFlavor(r: FlavorRecipe): Flavor | null {
  const title = flat(r.title);
  const byTitle = FLAVORS.find((f) => f.re.test(title));
  if (byTitle?.discovery) return byTitle;
  const names = (r.ingredients ?? []).map((i) => flat(i.name ?? ""));
  return FLAVORS.find((f) => f.discovery && names.some((n) => f.re.test(n))) ?? byTitle ?? null;
}

export const isDiscovery = (r: FlavorRecipe | undefined): boolean => flavorOf(r)?.discovery === true;

/** Au-delà de ce nombre de plats différents de la même saveur dans la semaine, les autres passent devant. */
export const FLAVOR_WEEK_SOFT_MAX = 2;
/** Plats « à découvrir » visés chaque semaine : de quoi goûter du nouveau sans bousculer toute la semaine. */
export const DISCOVERY_WEEK_TARGET = 3;

/** Plats à découvrir de la semaine (plats différents), avec leur saveur : résumé de la page Menu. */
export function weekDiscoveries<T extends FlavorRecipe>(recipes: readonly (T | undefined)[]): { recipe: T; label: string }[] {
  return [...new Set(recipes)].flatMap((r) => {
    const f = flavorOf(r);
    return r && f?.discovery ? [{ recipe: r, label: f.label }] : [];
  });
}
