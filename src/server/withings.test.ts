import { describe, expect, it, vi } from "vitest";
import { compositionLines, weightTrend } from "@/domain/bodyTrend";
import { openDb, runMigrations } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { getConfig, saveConnections } from "./connections";
import { getEnv } from "./env";
import { listMeasures, saveMeasure } from "./services/body";
import { withingsAuthorizeUrl, withingsExchangeCode, withingsRefresh, withingsWeights } from "./withings/client";
import { newWithingsState, publicOrigin, withingsRedirectUri, withingsStateValid } from "./withings/oauth";
import { forgetWithingsAccess, importWeighIns, syncWithings } from "./withings/sync";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const APP = { clientId: "c".repeat(32), clientSecret: "s".repeat(32) };
const REFRESH = "refresh-token-000000000000000000000001";
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const grp = (iso: string, kg: number, extra: { type: number; value: number; unit: number }[] = []) => ({
  grpid: sec(iso), date: sec(iso), category: 1, measures: [{ type: 1, value: Math.round(kg * 1000), unit: -3 }, ...extra],
});

describe("Withings : autorisation", () => {
  it("adresse de consentement, adresse publique derrière le tunnel, état signé", () => {
    const h = new Headers({ "x-forwarded-host": "fuelme.exemple.fr", "x-forwarded-proto": "https" });
    const origin = publicOrigin(h, "http://localhost:3000");
    expect(withingsRedirectUri(origin)).toBe("https://fuelme.exemple.fr/api/withings/callback");
    expect(publicOrigin(new Headers({ host: "localhost:3000" }), "x")).toBe("http://localhost:3000");
    expect(publicOrigin(new Headers({ host: "evil.com/@x" }), "https://secours")).toBe("https://secours");
    const u = new URL(withingsAuthorizeUrl(APP.clientId, withingsRedirectUri(origin), "abc"));
    expect(`${u.origin}${u.pathname}`).toBe("https://account.withings.com/oauth2_user/authorize2");
    expect(Object.fromEntries(u.searchParams)).toEqual({ response_type: "code", client_id: APP.clientId, scope: "user.metrics", redirect_uri: "https://fuelme.exemple.fr/api/withings/callback", state: "abc" });
    const state = newWithingsState("secret-1");
    expect(withingsStateValid(state, state, "secret-1")).toBe(true);
    expect(withingsStateValid(state, state, "autre-secret")).toBe(false);
    expect(withingsStateValid(state, newWithingsState("secret-1"), "secret-1")).toBe(false);
    expect(withingsStateValid(null, state, "secret-1")).toBe(false);
  });
  it("échange du code et rafraîchissement : formulaire attendu, erreurs Withings traduites, secrets absents des messages", async () => {
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const p = new URLSearchParams(String(init?.body));
      if (p.get("grant_type") === "authorization_code") return json({ status: 0, body: { access_token: "acc-1", refresh_token: "ref-1", expires_in: 10800 } });
      return json({ status: 343 });
    }) as unknown as typeof fetch;
    expect(await withingsExchangeCode(APP, "code-12345", "https://x/api/withings/callback", f)).toEqual({ ok: true, value: { accessToken: "acc-1", refreshToken: "ref-1", expiresIn: 10800 } });
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe("https://wbsapi.withings.net/v2/oauth2");
    expect(Object.fromEntries(new URLSearchParams(String(call[1].body)))).toEqual({
      action: "requesttoken", grant_type: "authorization_code", client_id: APP.clientId, client_secret: APP.clientSecret, code: "code-12345", redirect_uri: "https://x/api/withings/callback",
    });
    const r = await withingsRefresh(APP, REFRESH, f);
    expect(r).toMatchObject({ ok: false, reauthorize: true });
    expect(JSON.stringify(r)).not.toContain(APP.clientSecret);
    expect(await withingsRefresh(APP, REFRESH, (async () => { throw new Error(APP.clientSecret); }) as unknown as typeof fetch)).toEqual({ ok: false, error: "Withings injoignable" });
  });
});

describe("Withings : pesées et composition", () => {
  it("getmeas : valeur × 10^unité, composition de la même pesée, pagination, valeurs aberrantes écartées", async () => {
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const p = new URLSearchParams(String(init?.body));
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer acc-1");
      expect(p.get("meastypes")).toBe("1,5,6,8,76,77,88");
      if (!p.get("offset"))
        return json({ status: 0, body: { more: 1, offset: 7, measuregrps: [grp("2026-12-16T06:10:00Z", 79.4, [{ type: 6, value: 3125, unit: -2 }, { type: 8, value: 2481, unit: -2 }, { type: 5, value: 5459, unit: -2 }, { type: 76, value: 5180, unit: -2 }, { type: 77, value: 3990, unit: -2 }, { type: 88, value: 279, unit: -2 }])] } });
      return json({ status: 0, body: { more: 0, measuregrps: [grp("2026-12-15T06:00:00Z", 79.8), grp("2026-12-14T06:00:00Z", 12), { date: sec("2026-12-13T06:00:00Z"), category: 2, measures: [{ type: 1, value: 70000, unit: -3 }] }] } });
    }) as unknown as typeof fetch;
    const r = await withingsWeights("acc-1", 0, 1, f);
    expect(r).toEqual({
      ok: true,
      value: [
        { at: sec("2026-12-15T06:00:00Z"), weightKg: 79.8, composition: {} },
        { at: sec("2026-12-16T06:10:00Z"), weightKg: 79.4, composition: { fatPct: 31.25, fatMassKg: 24.81, leanMassKg: 54.59, muscleKg: 51.8, waterKg: 39.9, boneKg: 2.79 } },
      ],
    });
  });
  it("import : première pesée du jour, saisie manuelle jamais remplacée, composition toujours prise, rétention d'après le cycle", () => {
    const db = fresh();
    setSetting(db, "garmin_cycle", { cycle: { startDate: "2026-12-15", periodLengthDays: 5, cycleLengthDays: 28 }, at: "2026-12-16T00:00:00Z", error: null });
    saveMeasure(db, { date: "2026-12-14", weightKg: 80.2, waistCm: 91, hipsCm: null });
    const res = importWeighIns(db, [
      { at: sec("2026-12-14T06:00:00Z"), weightKg: 80.5, composition: { fatMassKg: 25 } },
      { at: sec("2026-12-16T06:10:00Z"), weightKg: 79.4, composition: { fatMassKg: 24.8, boneKg: 2.8 } },
      { at: sec("2026-12-16T19:00:00Z"), weightKg: 80.3, composition: {} },
    ], "Europe/Paris");
    expect(res.imported).toBe(2);
    expect(listMeasures(db, "2026-12-01", "2026-12-31")).toEqual([
      { date: "2026-12-14", weightKg: 80.2, waistCm: 91, hipsCm: null, fatMassKg: 25 },
      { date: "2026-12-16", weightKg: 79.4, waistCm: null, hipsCm: null, retention: true, fatMassKg: 24.8, boneKg: 2.8 },
    ]);
    // Même lecture : rien à réécrire. Pesée corrigée côté Withings : la valeur importée suit.
    expect(importWeighIns(db, [{ at: sec("2026-12-16T06:10:00Z"), weightKg: 79.4, composition: { fatMassKg: 24.8, boneKg: 2.8 } }], "Europe/Paris").imported).toBe(0);
    expect(importWeighIns(db, [{ at: sec("2026-12-16T06:10:00Z"), weightKg: 79.6, composition: { fatMassKg: 24.8, boneKg: 2.8 } }], "Europe/Paris").imported).toBe(1);
    // Tour de taille ajouté à la main sans toucher au poids : le poids reste « importé ». Poids corrigé à la main : il devient manuel.
    saveMeasure(db, { date: "2026-12-16", weightKg: 79.6, waistCm: 90, hipsCm: null, retention: true });
    expect(importWeighIns(db, [{ at: sec("2026-12-16T06:10:00Z"), weightKg: 79.5, composition: {} }], "Europe/Paris").imported).toBe(1);
    saveMeasure(db, { date: "2026-12-16", weightKg: 79, waistCm: null, hipsCm: null, retention: true });
    importWeighIns(db, [{ at: sec("2026-12-16T06:10:00Z"), weightKg: 81, composition: {} }], "Europe/Paris");
    expect(listMeasures(db, "2026-12-16", "2026-12-16")[0]).toMatchObject({ weightKg: 79, waistCm: 90 });
  });
  it("synchro : jeton renouvelé et réenregistré chiffré, jeton d'accès gardé en mémoire, 30 jours puis 7", async () => {
    const db = fresh();
    const env = getEnv();
    saveConnections(db, { WITHINGS_CLIENT_ID: APP.clientId, WITHINGS_CLIENT_SECRET: APP.clientSecret }, [], env);
    expect(await syncWithings(db, "2026-12-17", { env })).toMatchObject({ ok: false, message: expect.stringContaining("autorisation") });
    saveConnections(db, { WITHINGS_REFRESH_TOKEN: REFRESH }, [], env);
    const NEW = "refresh-token-000000000000000000000002";
    const refresh = vi.fn(async () => ({ ok: true as const, value: { accessToken: "acc-1", refreshToken: NEW, expiresIn: 10800 } }));
    const weights = vi.fn(async (_t: string, _from: number, _to: number) => ({ ok: true as const, value: [{ at: sec("2026-12-17T06:00:00Z"), weightKg: 79.1, composition: {} }] }));
    const t0 = Date.parse("2026-12-17T07:00:00Z");
    forgetWithingsAccess(db);
    expect(await syncWithings(db, "2026-12-17", { env, nowMs: t0, fetchers: { refresh, weights } })).toEqual({ ok: true, message: "1 pesée lue, 1 importée" });
    expect(getConfig(db, env).WITHINGS_REFRESH_TOKEN).toBe(NEW);
    expect(Math.round((t0 / 1000 - weights.mock.calls[0]![1]) / 86400)).toBe(30);
    expect(await syncWithings(db, "2026-12-17", { env, nowMs: t0 + 1800_000, fetchers: { refresh, weights } })).toEqual({ ok: true, message: "1 pesée lue, 0 importée" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(Math.round((t0 / 1000 + 1800 - weights.mock.calls[1]![1]) / 86400)).toBe(7);
    expect(JSON.stringify(getSetting(db, "withings_sync_status"))).not.toContain("acc-1");
    // Autorisation retirée chez Withings : message clair, à redonner.
    const denied = vi.fn(async () => ({ ok: false as const, error: "autorisation Withings expirée ou retirée", reauthorize: true }));
    await syncWithings(db, "2026-12-17", { env, nowMs: t0 + 3600_000, fetchers: { refresh, weights: denied } });
    expect(getSetting(db, "withings_sync_status")).toMatchObject({ ok: false, reauthorize: true });
  });
});

describe("composition corporelle : tendances du Suivi", () => {
  it("moyenne sur 7 jours hors rétention, écart sur 4 semaines", () => {
    const day = (d: string, fat: number, extra = {}) => ({ date: d, weightKg: 80, waistCm: null, hipsCm: null, fatMassKg: fat, fatPct: 31, boneKg: 2.8, ...extra });
    const m = [
      ...["2026-11-17", "2026-11-18", "2026-11-19"].map((d) => day(d, 25.4)),
      ...["2026-12-15", "2026-12-16", "2026-12-17"].map((d) => day(d, 24.8)),
      day("2026-12-14", 30, { retention: true }),
    ];
    expect(compositionLines(m, "2026-12-17")).toEqual(["Masse grasse : 24,8 kg, 31 % (−0,6 kg en 4 semaines)", "Os : 2,8 kg (±0 kg en 4 semaines)"]);
    expect(compositionLines(m.slice(0, 4), "2026-12-17")).toEqual([]);
    expect(weightTrend(m, "2026-12-17")?.averageKg).toBe(80);
  });
});
