import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/server/connections";
import { getEnv } from "@/server/env";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { withingsAuthorizeUrl } from "@/server/withings/client";
import { settingsUrl, newWithingsState, publicOrigin, withingsRedirectUri, WITHINGS_CALLBACK_PATH, WITHINGS_STATE_COOKIE, WITHINGS_STATE_MAX_AGE_S } from "@/server/withings/oauth";

export const dynamic = "force-dynamic";

/** Départ de l'autorisation Withings (profil Athlète) : redirige vers la page de consentement de Withings. */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req.headers, req.nextUrl.origin);
  const back = (error: string) => NextResponse.redirect(settingsUrl(origin, `error=${encodeURIComponent(error)}`));
  if ((await currentRole()) !== "athlete") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const env = getConfig(getDb(), getEnv());
  if (!env.WITHINGS_CLIENT_ID || !env.WITHINGS_CLIENT_SECRET) return back("Withings : enregistre d'abord le Client ID et le secret");
  const state = newWithingsState(env.SESSION_SECRET);
  const res = NextResponse.redirect(withingsAuthorizeUrl(env.WITHINGS_CLIENT_ID, withingsRedirectUri(origin), state));
  res.cookies.set(WITHINGS_STATE_COOKIE, state, { httpOnly: true, secure: origin.startsWith("https://"), sameSite: "lax", path: WITHINGS_CALLBACK_PATH, maxAge: WITHINGS_STATE_MAX_AGE_S });
  return res;
}
