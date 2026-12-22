/**
 * Avis de l'Athlète sur une recette (12 décembre 2026 : « On va mettre des notes nous sur les recettes et avoir la
 * possibilité de retirer la recette, soit du catalogue général, soit de mon catalogue à moi (comme ça si ensuite
 * d'autres utilisateurs aiment, ils l'auront) »).
 * - Note de 1 à 5 : le menu sert moins souvent une recette notée 1 ou 2, et un peu plus souvent une recette notée 4 ou 5.
 * - Retrait : la recette n'est plus jamais proposée (menu, « Changer », « Choisir »), mais la fiche est gardée.
 *   `mine` = de mon catalogue seulement ; `general` = signalée comme à retirer pour tout le monde.
 */
export const RATINGS = [1, 2, 3, 4, 5] as const;
export type Rating = (typeof RATINGS)[number];
export type Retired = "mine" | "general";

export const RATING_LABEL: Record<Rating, string> = { 1: "À oublier", 2: "Bof", 3: "Correct", 4: "Bon", 5: "Excellent" };
export const RETIRED_LABEL: Record<Retired, string> = { mine: "Retirée de mon catalogue", general: "À retirer du catalogue général" };

export const isRating = (n: unknown): n is Rating => typeof n === "number" && (RATINGS as readonly number[]).includes(n);

/** Recette mal notée (1 ou 2) : servie en dernier, à contraintes égales. */
export const isDisliked = (r: { rating?: number | null }) => r.rating === 1 || r.rating === 2;
/** Recette bien notée (4 ou 5) : passe devant à priorités égales. */
export const isLiked = (r: { rating?: number | null }) => r.rating === 4 || r.rating === 5;
/** Recette retirée : plus jamais proposée. Une base du batch ne se retire pas (des plats s'en servent). */
export const isRetired = (r: { retired?: Retired | null; kind?: "plat" | "base" }) => !!r.retired && r.kind !== "base";

/**
 * Saisons (Athlète, 12 décembre 2026 : « une salade composée en hiver et un bœuf bourguignon en été, c'est pas
 * adapté, donc pouvoir dire : à ne proposer qu'en saison, et pouvoir choisir à choix multiple »). Aucune saison
 * cochée = toute l'année. Saisons météorologiques : printemps mars à mai, été juin à août, automne septembre à
 * novembre, hiver décembre à février.
 */
export const SEASONS = ["printemps", "ete", "automne", "hiver"] as const;
export type Season = (typeof SEASONS)[number];
export const SEASON_LABEL: Record<Season, string> = { printemps: "Printemps", ete: "Été", automne: "Automne", hiver: "Hiver" };

/** Saison d'une date `AAAA-MM-JJ`. */
export function seasonOf(date: string): Season {
  const m = Number(date.slice(5, 7));
  return m >= 3 && m <= 5 ? "printemps" : m >= 6 && m <= 8 ? "ete" : m >= 9 && m <= 11 ? "automne" : "hiver";
}

/** La recette peut-elle être proposée à cette date ? */
export const inSeason = (r: { seasons?: readonly Season[] | null }, date: string) => !r.seasons || r.seasons.length === 0 || r.seasons.includes(seasonOf(date));

/**
 * « Noter tes plats » (Athlète, 22 décembre 2026) : une touche après le repas, sur les mêmes notes que la fiche.
 * « Plus jamais » retire aussi le plat de mon catalogue : le menu ne le propose plus.
 */
export const TASTES = ["adore", "correct", "bof", "jamais"] as const;
export type Taste = (typeof TASTES)[number];
export const TASTE_LABEL: Record<Taste, string> = { adore: "😍 J'adore", correct: "🙂 Ça va", bof: "😐 Bof", jamais: "🚫 Plus jamais" };
export const TASTE_EFFECT: Record<Taste, string> = {
  adore: "le menu le proposera plus volontiers",
  correct: "rien ne change dans tes menus",
  bof: "le menu le proposera en dernier",
  jamais: "le menu ne te le proposera plus",
};

/** Avis déjà donné, lu dans la note et le retrait de la fiche ; `null` si le plat n'est pas noté. */
export function tasteOf(r: { rating?: number | null; retired?: Retired | null }): Taste | null {
  if (r.retired) return "jamais";
  if (r.rating == null) return null;
  return r.rating >= 4 ? "adore" : r.rating === 3 ? "correct" : "bof";
}

/** Ce que l'avis change sur la fiche. Un retrait « catalogue général » n'est jamais rétrogradé par « Plus jamais ». */
export function tastePatch(taste: Taste, retired: Retired | null): { rating: Rating; retired: Retired | null } {
  if (taste === "jamais") return { rating: 1, retired: retired ?? "mine" };
  return { rating: taste === "adore" ? 5 : taste === "correct" ? 3 : 2, retired: null };
}
