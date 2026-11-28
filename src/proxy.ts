import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "./server/auth/core";
import { resolveRole } from "./server/auth/resolve";
import { getEnv } from "./server/env";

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
  if (PUBLIC_PATHS.has(req.nextUrl.pathname)) return NextResponse.next();
  const env = getEnv();
  const role = await resolveRole(
    {
      sessionCookie: req.cookies.get(SESSION_COOKIE)?.value,
      cfJwt: req.headers.get("cf-access-jwt-assertion") ?? undefined,
    },
    env,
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
