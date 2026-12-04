/**
 * Hébergement sous un sous-chemin (ex. `/outil/fuelme`) : préfixe fixé à la construction par la variable
 * `FUELME_BASE_PATH` (voir `next.config.ts`, qui la recopie dans le code construit). Vide : servi à la racine.
 *
 * Next préfixe seul `<Link>`, `redirect()`, `router.push`, les actions de formulaire et `/_next/…`.
 * Toute autre adresse absolue du site (icônes, manifeste, lien de téléchargement `<a>`, fichier de
 * `public/`) passe par `withBase` ; le test `basePath.guard.test.ts` y veille.
 */
export const BASE_PATH = normalizeBasePath(process.env.FUELME_BASE_PATH);

/** « /a/b/ » → « /a/b » ; vide, « / » ou absent → « ». */
export function normalizeBasePath(raw: string | undefined): string {
  const v = (raw ?? "").trim().replace(/\/+$/, "");
  if (!v) return "";
  return v.startsWith("/") ? v : `/${v}`;
}

/** Adresse absolue du site (`/icon.svg`, `/api/…`) préfixée du sous-chemin d'hébergement. */
export function withBase(path: `/${string}`, base: string = BASE_PATH): string {
  if (!base) return path;
  return path === "/" ? `${base}/` : `${base}${path}`;
}
