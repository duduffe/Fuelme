import { describe, expect, it, vi } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { getSetting } from "./db/settings";
import { fetchGarminCycle, GARMIN_BASE_URL } from "./garmin/client";
import { clearGarminCycle, syncGarminCycle } from "./garmin/sync";
import { retentionLikely } from "./plan";
import { connectionStatus, saveConnections } from "./connections";
import { getEnv } from "./env";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const KEY = "gpk_secret-personal-key-123456";
const DAYVIEW = { daySummary: { startDate: "2026-12-01", predictedCycleLength: 28, periodLength: 5 } };
const fetchStub = (cycle: { status?: number; body?: unknown }, tokenStatus = 200) =>
  vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/personal-api-key/token")) return new Response(tokenStatus === 200 ? "jwt.token.value\n" : "no", { status: tokenStatus });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer jwt.token.value");
    return new Response(cycle.status === 204 ? null : JSON.stringify(cycle.body ?? {}), { status: cycle.status ?? 200 });
  }) as unknown as typeof fetch;

describe("Garmin Connect, clé personnelle : lecture du cycle", () => {
  it("échange la clé contre un jeton, puis lit la vue du jour", async () => {
    const f = fetchStub({ body: DAYVIEW });
    expect(await fetchGarminCycle(KEY, "2026-12-17", f)).toEqual({ ok: true, cycle: { startDate: "2026-12-01", cycleLengthDays: 28, periodLengthDays: 5 } });
    const calls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0]![0]).toBe(`${GARMIN_BASE_URL}/personalapitoken-service/personal-api/personal-api-key/token`);
    expect(calls[0]![1]).toMatchObject({ method: "POST", headers: { Authorization: `ApiKey ${KEY}` } });
    expect(calls[1]![0]).toBe(`${GARMIN_BASE_URL}/periodichealth-service/menstrualcycle/dayview/2026-12-17?todayDate=2026-12-17`);
  });
  it("échecs : message clair, jamais la clé ni le jeton", async () => {
    const results = [
      await fetchGarminCycle(KEY, "2026-12-17", fetchStub({}, 401)),
      await fetchGarminCycle(KEY, "2026-12-17", fetchStub({ status: 204 })),
      await fetchGarminCycle(KEY, "2026-12-17", fetchStub({ body: { daySummary: null } })),
      await fetchGarminCycle(KEY, "2026-12-17", fetchStub({ status: 500 })),
      await fetchGarminCycle(KEY, "2026-12-17", (async () => { throw new Error(`boom ${KEY}`); }) as unknown as typeof fetch),
    ];
    expect(results.map((r) => r.ok)).toEqual([false, false, false, false, false]);
    expect(results[0]).toMatchObject({ error: expect.stringContaining("refusée ou expirée") });
    expect(results[1]).toMatchObject({ error: "aucun suivi du cycle dans Garmin Connect" });
    expect(JSON.stringify(results)).not.toContain(KEY);
    expect(JSON.stringify(results)).not.toContain("jwt.token");
  });
  it("synchro : cycle rangé, au plus une lecture toutes les 6 h, dernier cycle gardé en cas d'échec", async () => {
    const db = fresh();
    const ok = vi.fn(async () => ({ ok: true as const, cycle: { startDate: "2026-12-01", cycleLengthDays: 28, periodLengthDays: 5 } }));
    const t0 = Date.parse("2026-12-17T08:00:00Z");
    expect(await syncGarminCycle(db, KEY, "2026-12-17", { nowMs: t0, fetcher: ok })).toMatchObject({ ok: true });
    expect(await syncGarminCycle(db, KEY, "2026-12-17", { nowMs: t0 + 3600_000, fetcher: ok })).toMatchObject({ skipped: true });
    expect(ok).toHaveBeenCalledTimes(1);
    const ko = vi.fn(async () => ({ ok: false as const, error: "Garmin injoignable" }));
    expect(await syncGarminCycle(db, KEY, "2026-12-17", { nowMs: t0 + 7 * 3600_000, fetcher: ko })).toMatchObject({ ok: false });
    expect(getSetting(db, "garmin_cycle")).toMatchObject({ cycle: { startDate: "2026-12-01" }, error: "Garmin injoignable" });
    expect(JSON.stringify(getSetting(db, "garmin_cycle"))).not.toContain(KEY);
    // Case « Rétention d'eau » : règles (3 décembre), 5 jours avant les suivantes (26 décembre), pas au milieu du cycle.
    expect(["2026-12-03", "2026-12-15", "2026-12-26"].map((d) => retentionLikely(db, d))).toEqual([true, false, true]);
    clearGarminCycle(db);
    expect(retentionLikely(db, "2026-12-03")).toBe(false);
  });
  it("clé saisie dans Réglages → Connexions : chiffrée, jamais réaffichée", () => {
    const db = fresh();
    expect(saveConnections(db, { GARMIN_PERSONAL_API_KEY: "avec espace dedans 1234567" }, [])).toMatchObject({ ok: false });
    expect(saveConnections(db, { GARMIN_PERSONAL_API_KEY: KEY }, [])).toEqual({ ok: true, changed: ["GARMIN_PERSONAL_API_KEY"] });
    const s = connectionStatus(db, getEnv()).find((x) => x.key === "GARMIN_PERSONAL_API_KEY")!;
    expect(s).toMatchObject({ source: "interface", hint: "····3456" });
  });
});
