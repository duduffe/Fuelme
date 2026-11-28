"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  isRole,
  LoginRateLimiter,
  roleForPin,
  SESSION_COOKIE,
  SESSION_TTL_S,
  signSession,
  VIEW_COOKIE,
} from "@/server/auth/core";
import { versionForRole } from "@/server/auth/resolve";
import { cookieSecure, getEnv } from "@/server/env";
import { clientKey, currentRole } from "@/server/session";

const g = globalThis as unknown as { __fuelmeLimiter?: LoginRateLimiter; __fuelmeGlobalLimiter?: LoginRateLimiter };
const limiter = (g.__fuelmeLimiter ??= new LoginRateLimiter(5));
const globalLimiter = (g.__fuelmeGlobalLimiter ??= new LoginRateLimiter(20));
const GLOBAL = "*";

// Rappel : les Server Actions sont joignables même depuis /login (exclue du proxy).
// Toute action autre que la connexion DOIT vérifier currentRole() elle-même.

export async function loginAction(formData: FormData): Promise<void> {
  const env = getEnv();
  if (env.AUTH_MODE !== "pin") redirect("/");
  const ip = await clientKey();
  if (limiter.isBlocked(ip) || globalLimiter.isBlocked(GLOBAL)) redirect("/login?error=blocked");

  const role = roleForPin(String(formData.get("pin") ?? ""), { athlete: env.ATHLETE_PIN, conjoint: env.CONJOINT_PIN });
  if (!role) {
    limiter.recordFailure(ip);
    globalLimiter.recordFailure(GLOBAL);
    redirect("/login?error=pin");
  }
  const c = await cookies();
  const secure = cookieSecure(env);
  c.set(SESSION_COOKIE, await signSession(role, env.SESSION_SECRET, versionForRole(env)(role)), {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S,
  });
  c.set(VIEW_COOKIE, role, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S });
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  const c = await cookies();
  c.delete(SESSION_COOKIE);
  c.delete(VIEW_COOKIE);
  redirect("/login");
}

export async function setViewAction(formData: FormData): Promise<void> {
  if (!(await currentRole())) redirect("/login");
  const view = formData.get("view");
  if (isRole(view)) {
    (await cookies()).set(VIEW_COOKIE, view, {
      httpOnly: true, secure: cookieSecure(getEnv()), sameSite: "lax", path: "/", maxAge: SESSION_TTL_S,
    });
  }
  redirect("/");
}
