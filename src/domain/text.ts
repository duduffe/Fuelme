/**
 * Normalisation texte : minuscules, sans accents, ligatures éclatées (œ → oe, æ → ae),
 * apostrophes unifiées. Indispensable pour la détection fiable des œufs (allergie).
 */
export function normalizeText(s: string): string {
  return s
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "") // caractères invisibles (o\u200Beuf → oeuf)
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[’`]/g, "'")
    .trim();
}

/** Espaces insécables, à l'écran : ni « : » en début de ligne, ni « 180 » d'un côté et « °C » de l'autre. */
export const unbroken = (text: string): string =>
  text
    .replace(/ ([:;!?»])/g, "\u00a0$1")
    .replace(/« /g, "«\u00a0")
    .replace(/(\d) (?=(?:g|kg|ml|L|cm|min|h|s|%|°C)(?![\p{L}\d]))/gu, "$1\u00a0")
    .replace(/(\d\u00a0h) (?=\d)/g, "$1\u00a0");

/** « lundi, mardi et jeudi ». */
export const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : (names[0] ?? ""));

/** « de skyr », « d'œufs », « de haricots » : la préposition devant un aliment, h aspiré compris. */
export const de = (name: string): string => (/^(?:[aeiouàâéèêëîïôûœ]|h(?!aricot|arissa|ach|oumous|areng|omard))/i.test(name) ? `d'${name}` : `de ${name}`);

/**
 * Une seule façon de faire, la première écrite : « chaud ou froid » se lit « chaud », « (ou 10 min au four) » disparaît.
 * De « 16 à 18 min », il reste la durée la plus longue ; ce qui est « (facultatif) » n'est pas dans le plan. Les fiches
 * gardent les variantes ; une consigne n'en propose pas.
 */
export function oneWay(text: string): string {
  const other = /,?\s+ou\b(?:[^,;.:()]|[.,](?=\d)|\([^)]*\))*?(?=\s*(?:[;:)]|[.,](?!\d)|$))/;
  if (/\(facultatif\)/i.test(text)) return "";
  let t = text
    .replace(/\s*\((?:ou\b|[^)]*\bau choix\b)[^)]*\)/g, "")
    .replace(/(\d+(?:,\d+)?)\s*(?:à|–|-)\s*(\d+(?:,\d+)?)(?=\s*(?:min|h|s|g|ml|cl|L|cm)\b)/g, "$2");
  while (other.test(t)) t = t.replace(other, "");
  return t.trim();
}
