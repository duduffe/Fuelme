import { cookies, headers } from "next/headers";
import { isRole, SESSION_COOKIE, VIEW_COOKIE, type Role } from "./auth/core";
import { resolveRole } from "./auth/resolve";
import { getEnv } from "./env";
import { getDb } from "./runtime";

export async function currentRole(): Promise<Role | null> {
  const [c, h] = await Promise.all([cookies(), headers()]);
  return resolveRole(
    { sessionCookie: c.get(SESSION_COOKIE)?.value, cfJwt: h.get("cf-access-jwt-assertion") ?? undefined },
    getEnv(),
    getDb(),
  );
}

/** Vue affichée (sélecteur Athlète / Conjoint), par défaut celle du rôle connecté. */
export async function currentView(role: Role): Promise<Role> {
  const v = (await cookies()).get(VIEW_COOKIE)?.value;
  return isRole(v) ? v : role;
}

export async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}
