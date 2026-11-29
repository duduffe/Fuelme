import type { Db } from "../db/client";
import type { Env } from "../env";
import { roleForEmail, verifyCfAccessJwt, verifySession, type Role } from "./core";
import { versionForRole } from "./pins";

export interface AuthInputs {
  sessionCookie?: string;
  cfJwt?: string;
}

/** Rôle de la requête selon AUTH_MODE (utilisé par le proxy ET par les pages). */
export async function resolveRole(inputs: AuthInputs, env: Env, db: Db): Promise<Role | null> {
  if (env.AUTH_MODE === "cloudflare") {
    const email = await verifyCfAccessJwt(inputs.cfJwt, {
      teamDomain: env.CF_ACCESS_TEAM_DOMAIN ?? "",
      aud: env.CF_ACCESS_AUD ?? "",
    });
    return roleForEmail(email ?? undefined, {
      athlete: env.CF_ACCESS_ATHLETE_EMAILS,
      conjoint: env.CF_ACCESS_CONJOINT_EMAILS,
    });
  }
  return verifySession(inputs.sessionCookie, env.SESSION_SECRET, versionForRole(db, env));
}
