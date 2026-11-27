/**
 * Normalisation texte : minuscules, sans accents, ligatures éclatées (œ → oe, æ → ae),
 * apostrophes unifiées. Indispensable pour la détection fiable des œufs (allergie).
 */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[’`]/g, "'")
    .trim();
}
