import type { FridgeUnit } from "./fridge";
import { isRawProtein } from "./rawFood";
import { normalizeText } from "./text";

/**
 * Restes des courses, sans jamais demander d'inventaire : ce qui s'achète en paquet, ce qui n'est plus qu'une miette,
 * ce qui ne se garde pas. Dans le doute, la liste rachète : un aliment en trop se garde, un aliment qui manque est un
 * imprévu de plus.
 */

/**
 * Petits produits qui se gardent, vendus en paquet : acheter « 10 g de persil surgelé », c'est rentrer avec un sachet.
 * « Mon frigo » compte le paquet, et la liste ne le redemande qu'une fois fini. Tailles (g ou ml) : une petite taille
 * courante en France (Open Food Facts, 25 décembre 2026) ; trop petite, la liste en rachète un peu tôt, rien de plus.
 */
const PACKS: readonly (readonly [RegExp, number])[] = [
  [/^(persil|basilic|ciboulette|coriandre|menthe|aneth) coupee? surgelee?$/, 50],
  [/^(ail|echalotes?) coupee?s? surgelee?s?$/, 100],
  [/^(zaatar|ras el hanout|paprika|melange cinq-epices)\b/, 35],
  [/^(amandes|noisettes|cerneaux de noix|noix de coco rapee|pistaches|cacahuetes|graines de sesame|huile de sesame|eau de fleur d'oranger)\b/, 100],
  [/^(dattes|pruneaux|tahin|miso|moutarde|beurre de cacahuete|airelles)\b/, 200],
  [/^muesli\b/, 375],
  [/^(flocons d'avoine|semoule fine|huile de colza)\b/, 500],
];

/** Taille du paquet d'un petit produit qui se garde, `null` pour le reste : acheté à la quantité de la liste. */
export function packSize(name: string, unit: FridgeUnit | null): number | null {
  const n = normalizeText(name);
  return unit === "g" || unit === "ml" ? (PACKS.find(([re]) => re.test(n))?.[1] ?? null) : null;
}

/** Ce qui rentre vraiment à la maison quand on achète cet article. */
export function boughtQuantity(item: { name: string; quantity: number; unit: FridgeUnit }): number {
  const pack = packSize(item.name, item.unit);
  return pack === null ? item.quantity : Math.ceil(item.quantity / pack) * pack;
}

/** En dessous, un reste ne fait plus un repas : viande, poisson ou base déjà cuite (g), le reste (g ou ml), pièce entamée. */
export const CRUMB = { proteinG: 100, otherG: 50, piece: 0.9 } as const;

/** Reste d'un article entamé qui ne compte plus. Un paquet qui se garde sert jusqu'au bout. */
export function isCrumb(name: string, unit: FridgeUnit | null, left: number): boolean {
  if (packSize(name, unit) !== null) return false;
  return left < (unit === "piece" ? CRUMB.piece : isRawProtein(name) ? CRUMB.proteinG : CRUMB.otherG);
}

/** Surgelé, sec ou en boîte. Tout autre nom est pris pour un produit frais. */
const KEEPS_RE = /\bsurgelee?s?\b|^(quinoa|semoule|riz|pates|lentilles|vermicelles|galettes de riz|haricots (blancs|rouges)|tomates concassees|coulis|mais|ananas|compotes?|soupe|vin|olives|huile)\b/;

/** Un reste de ce produit sert encore des semaines après l'achat. */
export const keepsLong = (name: string, unit: FridgeUnit | null): boolean => packSize(name, unit) !== null || KEEPS_RE.test(normalizeText(name));
