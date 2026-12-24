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
    return `${fr(i.quantity)} ${many ? i.name.replace(/^(\p{L}+[^sxz\s])(?=\s|$)/u, "$1s") : i.name.replace(/^(?!ananas\b)(\p{L}{3,})s\b/u, "$1")}`;
  });
}
