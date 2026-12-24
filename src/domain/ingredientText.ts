import { de, oneWay } from "./text";

/** « 1 pièce » d'ail ou de persil se lit « 1 gousse », « 1 bouquet ». */
const PACKS = [
  { re: /^ail\b/i, one: "gousse" },
  { re: /^thym\b/i, one: "branche" },
  { re: /^(persil|menthe|basilic|coriandre|ciboulette|aneth)\b/i, one: "bouquet" },
  { re: /^levure\b/i, one: "sachet" },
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

/** « 305 g de skyr 0 % », « 1 pomme », « 2 gousses d'ail » : ce qu'il faut sortir, même produit additionné, sans le dessert. */
export function ingredientTexts(list: readonly { name: string; quantity: number; unit: string }[]): string[] {
  const all = new Map<string, { name: string; quantity: number; unit: string }>();
  for (const i of list) {
    if (isAthleteDessert(i.name)) continue;
    const same = all.get(`${i.name}|${i.unit}`);
    if (same) same.quantity += i.quantity;
    else all.set(`${i.name}|${i.unit}`, { name: oneWay(i.name), quantity: i.quantity, unit: i.unit });
  }
  const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  return [...all.values()].map((i) => {
    if (i.unit !== "piece") return `${(i.unit === "ml" && spoons(i.quantity)) || `${fr(i.quantity)} ${i.unit}`} ${de(i.name)}`;
    const many = i.quantity > 1;
    const pack = PACKS.find((p) => p.re.test(i.name));
    if (pack) return `${fr(i.quantity)} ${pack.one}${many ? "s" : ""} ${de(i.name)}`;
    return `${fr(i.quantity)} ${inNumber(i.name, many)}`;
  });
}
