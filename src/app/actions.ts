"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  isRole,
  LoginRateLimiter,
  SESSION_COOKIE,
  SESSION_TTL_S,
  signSession,
  VIEW_COOKIE,
  type Role,
} from "@/server/auth/core";
import { roleForPinInput, setPins, setupNeeded, versionForRole } from "@/server/auth/pins";
import { getDb } from "@/server/runtime";
import { cookieSecure, getEnv } from "@/server/env";
import { clientKey, currentRole } from "@/server/session";

const g = globalThis as unknown as { __fuelmeLimiter?: LoginRateLimiter; __fuelmeGlobalLimiter?: LoginRateLimiter };
const limiter = (g.__fuelmeLimiter ??= new LoginRateLimiter(5));
const globalLimiter = (g.__fuelmeGlobalLimiter ??= new LoginRateLimiter(20));
const GLOBAL = "*";

// Rappel : les Server Actions sont joignables même depuis /login (exclue du proxy).
// Toute action autre que la connexion DOIT vérifier currentRole() elle-même.

async function openSession(role: Role): Promise<void> {
  const env = getEnv();
  const [c, h] = await Promise.all([cookies(), headers()]);
  const secure = cookieSecure(env, h.get("x-forwarded-proto"));
  c.set(SESSION_COOKIE, await signSession(role, env.SESSION_SECRET, versionForRole(getDb(), env)(role)), {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S,
  });
  c.set(VIEW_COOKIE, role, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_TTL_S });
}

export async function loginAction(formData: FormData): Promise<void> {
  const env = getEnv();
  if (env.AUTH_MODE !== "pin") redirect("/");
  const db = getDb();
  if (setupNeeded(db, env)) redirect("/installation");
  const ip = await clientKey();
  if (limiter.isBlocked(ip) || globalLimiter.isBlocked(GLOBAL)) redirect("/login?error=blocked");

  const role = roleForPinInput(db, env, String(formData.get("pin") ?? ""));
  if (!role) {
    limiter.recordFailure(ip);
    globalLimiter.recordFailure(GLOBAL);
    redirect("/login?error=pin");
  }
  await openSession(role);
  redirect("/");
}

/**
 * Première installation : choix des PIN sur le site. Possible UNIQUEMENT tant qu'aucun PIN Athlète
 * n'existe (revérifié ici) ; ensuite la page est fermée et les PIN se changent dans Réglages.
 */
export async function setupAction(formData: FormData): Promise<void> {
  const env = getEnv();
  const db = getDb();
  if (!setupNeeded(db, env)) redirect("/login");
  const ip = await clientKey();
  if (limiter.isBlocked(ip) || globalLimiter.isBlocked(GLOBAL)) redirect("/installation?error=blocked");
  const athlete = String(formData.get("athlete_pin") ?? "").trim();
  const conjoint = String(formData.get("conjoint_pin") ?? "").trim();
  if (athlete !== String(formData.get("athlete_pin_confirm") ?? "").trim()) redirect(`/installation?error=${encodeURIComponent("Les deux saisies du PIN Athlète ne correspondent pas")}`);
  if (!athlete) redirect(`/installation?error=${encodeURIComponent("PIN Athlète : 6 à 12 chiffres")}`);
  const res = setPins(db, env, { athlete, ...(conjoint ? { conjoint } : {}) });
  if (!res.ok) {
    limiter.recordFailure(ip);
    redirect(`/installation?error=${encodeURIComponent(res.error)}`);
  }
  await openSession("athlete");
  redirect("/reglages?bienvenue=1");
}

/** Réglages → Sécurité : changer les PIN (profil Athlète, PIN Athlète actuel exigé). */
export async function changePinsAction(formData: FormData): Promise<void> {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") throw new Error("Action réservée au profil Athlète");
  const env = getEnv();
  const db = getDb();
  const ip = await clientKey();
  const fail = (msg: string) => redirect(`/reglages?error=${encodeURIComponent(msg)}#securite`);
  if (limiter.isBlocked(ip) || globalLimiter.isBlocked(GLOBAL)) fail("Trop d'essais. Réessaie dans 15 minutes.");
  if (roleForPinInput(db, env, String(formData.get("current_pin") ?? "")) !== "athlete") {
    limiter.recordFailure(ip);
    globalLimiter.recordFailure(GLOBAL);
    fail("PIN Athlète actuel incorrect");
  }
  const athlete = String(formData.get("athlete_pin") ?? "").trim();
  const conjoint = String(formData.get("conjoint_pin") ?? "").trim();
  if (!athlete && !conjoint) fail("Saisis au moins un nouveau PIN");
  const res = setPins(db, env, { ...(athlete ? { athlete } : {}), ...(conjoint ? { conjoint } : {}) });
  if (!res.ok) fail(res.error);
  // Changer un PIN déconnecte les sessions de ce rôle : la session en cours est rouverte.
  await openSession("athlete");
  redirect("/reglages?pins=1#securite");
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
      httpOnly: true, secure: cookieSecure(getEnv(), (await headers()).get("x-forwarded-proto")), sameSite: "lax", path: "/", maxAge: SESSION_TTL_S,
    });
  }
  redirect("/");
}
