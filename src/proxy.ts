import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "./server/auth/core";
import { resolveRole } from "./server/auth/resolve";
import { getEnv } from "./server/env";

/** Garde d'authentification de toutes les routes (sauf login, santé et ressources PWA). */
export async function proxy(req: NextRequest): Promise<NextResponse> {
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
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.webmanifest|login|api/health).*)"],
};
