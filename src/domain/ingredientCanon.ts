import { STORES } from "./recipe.schema";
import { normalizeText } from "./text";

type Store = (typeof STORES)[number];

/**
 * Forme d'achat unique d'un ingrédient (demande de l'Athlète, décembre 2026) : la liste de courses ne
 * doit jamais demander le même produit sous deux formes (« haricots verts » ET « haricots verts
 * extra-fins surgelés »), les légumes fragiles s'achètent surgelés (vitamines mieux gardées qu'un
 * légume frais qui attend), et un article est rangé dans un magasin où il se trouve vraiment.
 *
 * S'applique à l'affichage et à l'agrégation (courses, pesées du batch, fiche « Cuisiner ») pour
 * toutes les recettes, y compris celles saisies à la main : les fiches ne sont pas réécrites.
 * Les crudités gardent leur nom propre (« carottes râpées », « oignon rouge cru »…) : seul le nom
 * exact d'un légume destiné à la cuisson est remplacé.
 */
interface CanonRule { re: RegExp; name: string; store?: Store }

const RULES: readonly CanonRule[] = [
  // Légumes à cuire : surgelés bruts, une seule forme.
  { re: /^haricots? verts?( extra fins)?( surgeles)?$/, name: "haricots verts extra-fins surgelés", store: "picard" },
  { re: /^oignons?( jaunes?| rouges?)?( eminces)?( surgeles)?$/, name: "oignons émincés surgelés", store: "picard" },
  { re: /^carottes?( en rondelles)?( surgelees)?$/, name: "carottes en rondelles surgelées", store: "picard" },
  { re: /^champignons?( de paris)?( eminces)?( surgeles)?$/, name: "champignons émincés surgelés", store: "picard" },
  { re: /^poivrons?( rouges?| verts?| jaunes?)?( en lanieres)?( surgeles)?$/, name: "poivrons en lanières surgelés", store: "picard" },
  { re: /^brocolis?( en fleurettes)?( surgeles?)?$/, name: "brocolis en fleurettes surgelés", store: "picard" },
  { re: /^pois gourmands?( surgeles)?$/, name: "pois gourmands surgelés", store: "picard" },
  // Introuvables en grande surface.
  { re: /^whey( vanille| nature| neutre)?$/, name: "whey nature", store: "en_ligne" },
  { re: /^blancs? d oeufs?( liquides?)?( \(brique\)| en brique)?$/, name: "blancs d'œufs liquides", store: "en_ligne" },
  // Même produit écrit de deux façons.
  { re: /^citrons?$/, name: "citron" },
  { re: /^salade( verte)?$/, name: "salade verte" },
  { re: /^(steaks? haches?|boeuf hache) 5 %( mg)?$/, name: "bœuf haché 5 % MG" },
  { re: /^wraps? (semi complets?|au ble complet|complets?)$/, name: "wraps au blé complet" },
  { re: /^filets? de poulet( bleu blanc coeur)?$/, name: "filets de poulet" },
  { re: /^boeuf a braiser maigre( en cubes)?$/, name: "bœuf à braiser maigre" },
  { re: /^filet mignon de porc( en medaillons)?$/, name: "filet mignon de porc" },
];

const keyOf = (name: string) => normalizeText(name).replace(/['’-]/g, " ").replace(/\s+/g, " ").trim();

/** Nom et magasin d'achat d'un ingrédient ; inchangés si aucune règle ne s'applique. */
export function canonicalIngredient<S extends string>(name: string, store: S): { name: string; store: S | Store } {
  const k = keyOf(name);
  const rule = RULES.find((r) => r.re.test(k));
  return rule ? { name: rule.name, store: rule.store ?? store } : { name, store };
}

/** Nom d'achat seul (pesées du batch, fiche « Cuisiner »). */
export const canonicalName = (name: string) => canonicalIngredient(name, "gms").name;
