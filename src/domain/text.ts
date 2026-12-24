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

/** « de skyr », « d'œufs », « de haricots » : la préposition devant un aliment, h aspiré compris. */
export const de = (name: string): string => (/^(?:[aeiouàâéèêëîïôûœ]|h(?!aricot|arissa|ach|oumous|areng|omard))/i.test(name) ? `d'${name}` : `de ${name}`);
