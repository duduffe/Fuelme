import { canonicalLine } from "./ingredientCanon";
import { de, normalizeText, oneWay } from "./text";

/** « 1 pièce » de levure se lit « 1 sachet ». */
const PACKS = [{ re: /^levure\b/i, one: "sachet" }];
/** Épices, miel, moutarde : personne ne pèse 3 g. Grammes d'une cuillère à café. */
const SPOONFULS = [
  { re: /^(herbes de provence|origan)\b/, g: 1 },
  { re: /^(paprika|cannelle|cumin|curcuma|melange cinq-epices|cacao|zaatar)\b/, g: 2.5 },
  { re: /^(fecule|graines de sesame|capres)\b/, g: 3 },
  { re: /^sucre\b/, g: 4 },
  { re: /^(moutarde|concentre de tomate)\b/, g: 5 },
  { re: /^(miel|miso)\b/, g: 7 },
];

/** Le dessert de l'Athlète est écrit dans la fiche, mais se sert à part. */
export const isAthleteDessert = (name: string): boolean => /dessert de l.athl[eè]te/i.test(name);

/** « 2 c. à soupe » : un liquide se compte en cuillères jusqu'à cinq, à la demi-cuillère près ; au-delà, en ml. */
function spoons(ml: number): string | null {
  if (ml > 75) return null;
  if (ml < 12.5) return `${Math.max(1, Math.round(ml / 5))} c. à café`;
  const half = Math.round(ml / 7.5);
  return `${Math.floor(half / 2)}${half % 2 ? " ½" : ""} c. à soupe`;
}

const STOP_RE = /^(?:de|du|des|au|aux|à|en|pour|avec|sans|et)$|^[dl]'|[^\p{L}-]/iu;
const INVARIABLE_RE = /^(?:ananas|radis|maïs|pois|frais|gros|gris|épais|bio|nature|pita|[A-Z]{2,})$/;
/** Le nom et ses adjectifs, jusqu'à la première préposition : « 2 salades vertes », « 1 wrap semi-complet », « 2 barres protéinées de 45 g ». */
function inNumber(name: string, many: boolean): string {
  const words = name.split(" ");
  const stop = words.findIndex((w) => STOP_RE.test(w));
  return words.map((w, k) => {
    if ((stop >= 0 && k >= stop) || INVARIABLE_RE.test(w)) return w;
    return many ? (/[sxz]$/.test(w) ? w : `${w}s`) : w.replace(/^(\p{L}[\p{L}-]{2,})s$/u, "$1");
  }).join(" ");
}

/** « 1 pincée », « 2 c. à café » ; `null` : ça se pèse, ou il en faut plus que quelques cuillères. */
function spoonfuls(name: string, g: number): string | null {
  const one = SPOONFULS.find((s) => s.re.test(normalizeText(name)));
  if (!one) return null;
  return g < one.g / 2 ? "1 pincée" : spoons((g / one.g) * 5);
}

/**
 * « 305 g de skyr 0 % », « 1 pomme », « 10 g d'ail coupé surgelé » : ce qu'il faut sortir, sous la forme achetée, même
 * produit additionné, sans le dessert.
 */
export function ingredientTexts(list: readonly { name: string; quantity: number; unit: "g" | "ml" | "piece" }[]): string[] {
  const all = new Map<string, { name: string; quantity: number; unit: string }>();
  for (const raw of list) {
    if (isAthleteDessert(raw.name)) continue;
    const i = canonicalLine(raw.name, raw.quantity, raw.unit, true);
    const same = all.get(`${i.name}|${i.unit}`);
    if (same) same.quantity += i.quantity;
    else all.set(`${i.name}|${i.unit}`, { ...i, name: oneWay(i.name).replace(" environ", "") });
  }
  const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  return [...all.values()].map((i) => {
    if (i.unit !== "piece") return `${(i.unit === "ml" ? spoons(i.quantity) : spoonfuls(i.name, i.quantity)) ?? `${fr(i.quantity)} ${i.unit}`} ${de(i.name)}`;
    const many = i.quantity > 1;
    const pack = PACKS.find((p) => p.re.test(i.name));
    if (pack) return `${fr(i.quantity)} ${pack.one}${many ? "s" : ""} ${de(i.name)}`;
    return `${fr(i.quantity)} ${inNumber(i.name, many)}`;
  });
}
