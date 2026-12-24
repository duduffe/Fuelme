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
interface CanonRule {
  re: RegExp; name: string; store?: Store;
  /** Regroupement sur la liste de courses seulement : en cuisine, la fiche garde son libellé (« courgette pelée »). */
  listOnly?: boolean;
  /** Produit vendu au poids alors que la fiche compte en pièces (gousse, échalote) : grammes par pièce. */
  perPieceG?: number;
  /**
   * Produit que l'Athlète ne veut plus acheter sous cette forme : sur la liste de courses seulement, la
   * ligne devient `name` à la pièce (grammes ÷ `gPerPiece`, arrondi au-dessus). La fiche « Cuisiner » et
   * les pesées du batch gardent le nom et les grammes d'origine.
   */
  gPerPiece?: number;
}

const RULES: readonly CanonRule[] = [
  // Courgette « pelée » (avant une séance dure) : le même légume à l'achat.
  { re: /^courgettes?( pelees?)?$/, name: "courgettes", store: "grand_frais", listOnly: true },
  // Légumes à cuire : surgelés bruts, une seule forme.
  { re: /^haricots? verts?( extra fins)?( surgeles)?$/, name: "haricots verts extra-fins surgelés", store: "picard" },
  { re: /^oignons?( jaunes?| rouges?)?( eminces)?( surgeles)?$/, name: "oignons émincés surgelés", store: "picard" },
  { re: /^carottes?( en rondelles)?( surgelees)?$/, name: "carottes en rondelles surgelées", store: "picard" },
  { re: /^champignons?( de paris)?( eminces)?( surgeles)?$/, name: "champignons émincés surgelés", store: "picard" },
  { re: /^poivrons?( rouges?| verts?| jaunes?)?( en lanieres)?( surgeles)?$/, name: "poivrons en lanières surgelés", store: "picard" },
  { re: /^brocolis?( en fleurettes)?( surgeles?)?$/, name: "brocolis en fleurettes surgelés", store: "picard" },
  { re: /^petits pois( doux)?( extra fins)?( surgeles)?$/, name: "petits pois doux extra-fins surgelés", store: "picard" },
  { re: /^pois gourmands?( surgeles)?$/, name: "pois gourmands surgelés", store: "picard" },
  // Aromates : coupés surgelés (boîtes de 100 g chez Picard), comptés en grammes (1 gousse ≈ 5 g, 1 échalote ≈ 25 g).
  { re: /^(gousses? d )?ail( frais| coupe)?( surgele)?$/, name: "ail coupé surgelé", store: "picard", perPieceG: 5 },
  { re: /^echalotes?( coupees?| ciselees?)?( surgelees?)?$/, name: "échalote coupée surgelée", store: "picard", perPieceG: 25 },
  // Herbes aromatiques : coupées surgelées (boîtes de 50 g chez Picard). Une « pièce » de fiche = un bouquet
  // tel qu'on s'en sert dans une recette (estimation), pas la botte entière du primeur.
  { re: /^persil( plat| frise)?( frais| coupe)?( surgele)?$/, name: "persil coupé surgelé", store: "picard", perPieceG: 20 },
  { re: /^basilic( frais| coupe)?( surgele)?$/, name: "basilic coupé surgelé", store: "picard", perPieceG: 25 },
  { re: /^ciboulette( fraiche| coupee)?( surgelee)?$/, name: "ciboulette coupée surgelée", store: "picard", perPieceG: 15 },
  { re: /^thym( frais| coupe)?( surgele)?$/, name: "thym coupé surgelé", store: "picard", perPieceG: 5 },
  { re: /^menthe( douce)?( fraiche| coupee)?( surgelee)?$/, name: "menthe coupée surgelée", store: "picard", perPieceG: 15 },
  { re: /^coriandre( fraiche| coupee)?( surgelee)?$/, name: "coriandre coupée surgelée", store: "picard", perPieceG: 15 },
  { re: /^estragon( frais| coupe)?( surgele)?$/, name: "estragon coupé surgelé", store: "picard", perPieceG: 10 },
  { re: /^aneth( fraiche?| coupee?)?( surgelee?)?$/, name: "aneth coupé surgelé", store: "picard", perPieceG: 10 },
  // Introuvables en grande surface.
  { re: /^whey( vanille| nature| neutre)?$/, name: "whey nature", store: "en_ligne" },
  // Plus jamais de blancs d'œufs en brique sur la liste (demande de l'Athlète) : une fiche qui en contient
  // encore fait acheter des œufs entiers (1 blanc ≈ 33 g), dont on ne garde que les blancs.
  { re: /^blancs? d oeufs?( liquides?| pasteurises?)?( \(brique\)| en brique)?$/, name: "œufs", store: "gms", gPerPiece: 33 },
  // Laitage du dessert : le même skyr que le reste de la semaine, sur une seule ligne.
  { re: /^skyr 0 % ou yaourt( \(dessert de l athlete\))?$/, name: "skyr 0 %", store: "gms", listOnly: true },
  // Une seule marque à lire dans le rayon.
  { re: /^barre proteinee de 45 g environ \(esn designer ou nutripure\)$/, name: "barre protéinée de 45 g (ESN Designer)", store: "en_ligne", listOnly: true },
  // Même produit écrit de deux façons.
  { re: /^citrons?$/, name: "citron" },
  { re: /^citrons? verts?$/, name: "citron vert" },
  { re: /^salade( verte)?$/, name: "salade verte" },
  { re: /^(steaks? haches?|boeuf hache) 5 %( mg)?$/, name: "bœuf haché 5 % MG" },
  { re: /^wraps? (semi complets?|au ble complet|complets?)$/, name: "wraps au blé complet" },
  { re: /^filets? de poulet( bleu blanc coeur)?$/, name: "filets de poulet" },
  { re: /^boeuf a braiser maigre( en cubes)?$/, name: "bœuf à braiser maigre" },
  { re: /^filet mignon de porc( en medaillons)?$/, name: "filet mignon de porc" },
];

const keyOf = (name: string) => normalizeText(name).replace(/['’-]/g, " ").replace(/\s+/g, " ").trim();

type Unit = "g" | "ml" | "piece";
const ruleFor = (name: string) => { const k = keyOf(name); return RULES.find((r) => r.re.test(k)); };

/** Nom et magasin d'achat d'un ingrédient ; inchangés si aucune règle ne s'applique. */
export function canonicalIngredient<S extends string>(name: string, store: S): { name: string; store: S | Store } {
  const rule = ruleFor(name);
  return rule ? { name: rule.name, store: rule.store ?? store } : { name, store };
}

/** Nom d'achat seul. */
export const canonicalName = (name: string) => canonicalIngredient(name, "gms").name;

/** Unité d'achat : une fiche en pièces (3 gousses d'ail) s'achète et se pèse en grammes (15 g d'ail coupé). */
export function canonicalUnit(name: string, unit: Unit): Unit {
  const rule = ruleFor(name);
  if (unit === "piece" && rule?.perPieceG) return "g";
  return unit !== "piece" && rule?.gPerPiece ? "piece" : unit;
}

/**
 * Ligne d'achat complète : nom, quantité et unité d'achat. `cooking` (pesées du batch, fiche
 * « Cuisiner ») : une règle « courses seulement » (`gPerPiece`) ne s'applique pas.
 */
export function canonicalLine(name: string, quantity: number, unit: Unit, cooking = false): { name: string; quantity: number; unit: Unit } {
  const rule = ruleFor(name);
  if (!rule || (rule.listOnly && cooking)) return { name, quantity, unit };
  if (rule.gPerPiece) return cooking || unit === "piece" ? { name, quantity, unit } : { name: rule.name, quantity: Math.ceil(quantity / rule.gPerPiece - 1e-9), unit: "piece" };
  return unit === "piece" && rule.perPieceG ? { name: rule.name, quantity: quantity * rule.perPieceG, unit: "g" } : { name: rule.name, quantity, unit };
}
