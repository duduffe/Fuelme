import { NextResponse, type NextRequest } from "next/server";
import { getConfig, saveConnections } from "@/server/connections";
import { setSetting } from "@/server/db/settings";
import { getEnv } from "@/server/env";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { restartScheduler } from "@/server/scheduler";
import { currentRole } from "@/server/session";
import { withingsExchangeCode } from "@/server/withings/client";
import { settingsUrl, publicOrigin, withingsRedirectUri, withingsStateValid, WITHINGS_CALLBACK_PATH, WITHINGS_STATE_COOKIE } from "@/server/withings/oauth";
import { forgetWithingsAccess, syncWithings } from "@/server/withings/sync";

export const dynamic = "force-dynamic";

/** Retour de Withings : vérifie l'état, échange le code (valable 30 s), chiffre l'autorisation et lance une première lecture. */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req.headers, req.nextUrl.origin);
  const finish = (query: string) => {
    const res = NextResponse.redirect(settingsUrl(origin, query));
    res.cookies.set(WITHINGS_STATE_COOKIE, "", { path: WITHINGS_CALLBACK_PATH, maxAge: 0 });
    return res;
  };
  const fail = (error: string) => finish(`error=${encodeURIComponent(`Withings : ${error}`)}`);
  if ((await currentRole()) !== "athlete") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = getDb();
  const env = getConfig(db, getEnv());
  const q = req.nextUrl.searchParams;
  if (!withingsStateValid(q.get("state"), req.cookies.get(WITHINGS_STATE_COOKIE)?.value, env.SESSION_SECRET)) return fail("demande expirée ou invalide, recommence l'autorisation");
  const code = q.get("code");
  if (!code || !/^[A-Za-z0-9._-]{8,400}$/.test(code)) return fail("autorisation refusée");
  if (!env.WITHINGS_CLIENT_ID || !env.WITHINGS_CLIENT_SECRET) return fail("Client ID et secret manquants");
  const t = await withingsExchangeCode({ clientId: env.WITHINGS_CLIENT_ID, clientSecret: env.WITHINGS_CLIENT_SECRET }, code, withingsRedirectUri(origin));
  if (!t.ok) return fail(t.error);
  const saved = saveConnections(db, { WITHINGS_REFRESH_TOKEN: t.value.refreshToken }, []);
  if (!saved.ok) return fail("autorisation non enregistrée");
  forgetWithingsAccess(db);
  setSetting(db, "withings_sync_status", null);
  const s = await syncWithings(db, localNow().date);
  await restartScheduler();
  return s.ok ? finish("withings=ok") : fail(s.message);
}
