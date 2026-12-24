import { de, oneWay } from "./text";

/** « 1 pièce » d'ail ou de persil se lit « 1 gousse », « 1 bouquet ». */
const PACKS = [
  { re: /^ail\b/i, one: "gousse" },
  { re: /^thym\b/i, one: "branche" },
  { re: /^(persil|menthe|basilic|coriandre|ciboulette|aneth)\b/i, one: "bouquet" },
  { re: /^levure\b/i, one: "sachet" },
];

/** « 305 g de skyr 0 % », « 1 pomme », « 2 gousses d'ail » : ce qu'il faut sortir, même produit additionné, sans le dessert. */
export function ingredientTexts(list: readonly { name: string; quantity: number; unit: string }[]): string[] {
  const all = new Map<string, { name: string; quantity: number; unit: string }>();
  for (const i of list) {
    if (/dessert de l.athl[eè]te/i.test(i.name)) continue;
    const same = all.get(`${i.name}|${i.unit}`);
    if (same) same.quantity += i.quantity;
    else all.set(`${i.name}|${i.unit}`, { name: oneWay(i.name), quantity: i.quantity, unit: i.unit });
  }
  const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  return [...all.values()].map((i) => {
    if (i.unit !== "piece") return `${fr(i.quantity)} ${i.unit} ${de(i.name)}`;
    const many = i.quantity > 1;
    const pack = PACKS.find((p) => p.re.test(i.name));
    if (pack) return `${fr(i.quantity)} ${pack.one}${many ? "s" : ""} ${de(i.name)}`;
    return `${fr(i.quantity)} ${many ? i.name.replace(/^(\p{L}+[^sxz\s])(?=\s|$)/u, "$1s") : i.name.replace(/^(?!ananas\b)(\p{L}{3,})s\b/u, "$1")}`;
  });
}
