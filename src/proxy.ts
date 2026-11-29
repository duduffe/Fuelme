import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "./server/auth/core";
import { resolveRole } from "./server/auth/resolve";
import { setupNeeded } from "./server/auth/pins";
import { getEnv } from "./server/env";
import { getDb } from "./server/runtime";

/** Page d'installation : ouverte seulement tant qu'aucun PIN Athlète n'existe. */
export const SETUP_PATH = "/installation";

/** Chemins publics, comparés à l'identique (jamais par préfixe). */
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/api/health",
  "/icon.svg",
  "/favicon.ico",
  "/manifest.webmanifest",
]);

/** Garde d'authentification de toutes les routes (sauf login, santé et ressources PWA). */
export async function proxy(req: NextRequest): Promise<NextResponse> {
  const path = req.nextUrl.pathname;
  if (PUBLIC_PATHS.has(path) && path !== "/login") return NextResponse.next();
  const env = getEnv();
  const db = getDb();
  // Première installation (aucun PIN) : tout mène à la page d'installation, seule page ouverte.
  if (setupNeeded(db, env)) {
    if (path === SETUP_PATH) return NextResponse.next();
    if (path.startsWith("/api/")) return NextResponse.json({ error: "setup_required" }, { status: 503 });
    const url = req.nextUrl.clone();
    url.pathname = SETUP_PATH;
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (path === "/login") return NextResponse.next();
  const role = await resolveRole(
    {
      sessionCookie: req.cookies.get(SESSION_COOKIE)?.value,
      cfJwt: req.headers.get("cf-access-jwt-assertion") ?? undefined,
    },
    env,
    db,
  );
  if (role) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (env.AUTH_MODE === "cloudflare") {
    return new NextResponse("Accès refusé : compte Cloudflare Access non autorisé.", { status: 403 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  // Seuls les assets du build sont exclus ici ; les chemins publics sont filtrés à l'identique dans `proxy`.
  matcher: ["/((?!_next/static/|_next/image/).*)"],
};
