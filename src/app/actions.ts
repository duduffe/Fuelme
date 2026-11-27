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
import { cookieSecure, getEnv } from "@/server/env";
import { clientKey } from "@/server/session";

const g = globalThis as unknown as { __fuelmeLimiter?: LoginRateLimiter };
const limiter = (g.__fuelmeLimiter ??= new LoginRateLimiter());

export async function loginAction(formData: FormData): Promise<void> {
  const env = getEnv();
  if (env.AUTH_MODE !== "pin") redirect("/");
  const ip = await clientKey();
  if (limiter.isBlocked(ip)) redirect("/login?error=blocked");

  const role = roleForPin(String(formData.get("pin") ?? ""), { athlete: env.ATHLETE_PIN, conjoint: env.CONJOINT_PIN });
  if (!role) {
    limiter.recordFailure(ip);
    redirect("/login?error=pin");
  }
  limiter.reset(ip);
  const c = await cookies();
  const secure = cookieSecure(env);
  c.set(SESSION_COOKIE, await signSession(role, env.SESSION_SECRET), {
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
  const view = formData.get("view");
  if (isRole(view)) {
    (await cookies()).set(VIEW_COOKIE, view, {
      httpOnly: true, secure: cookieSecure(getEnv()), sameSite: "lax", path: "/", maxAge: SESSION_TTL_S,
    });
  }
  redirect("/");
}
