import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { describe, expect, it } from "vitest";
import { LoginRateLimiter, roleForEmail, roleForPin, sessionVersion, signSession, verifyCfAccessJwt, verifySession } from "./core";

const SECRET = "x".repeat(40);
const V = (pin: string) => sessionVersion(SECRET, pin);
const versions = (athlete: string, conjoint: string) => (r: "athlete" | "conjoint") => (r === "athlete" ? V(athlete) : V(conjoint));
const current = versions("123456", "654321");

describe("cookie de session signé", () => {
  it("aller-retour signature / vérification", async () => {
    expect(await verifySession(await signSession("conjoint", SECRET, V("654321")), SECRET, current)).toBe("conjoint");
  });
  it("refuse une mauvaise clé, un jeton altéré ou expiré", async () => {
    const token = await signSession("athlete", SECRET, V("123456"));
    expect(await verifySession(token, "y".repeat(40), current)).toBeNull();
    expect(await verifySession(`${token.slice(0, -2)}xx`, SECRET, current)).toBeNull();
    expect(await verifySession(token, SECRET, current, new Date(Date.now() + 31 * 86_400_000))).toBeNull();
    expect(await verifySession(undefined, SECRET, current)).toBeNull();
  });
  it("changer le PIN d'un rôle révoque ses sessions, pas celles de l'autre rôle", async () => {
    const athlete = await signSession("athlete", SECRET, V("123456"));
    const conjoint = await signSession("conjoint", SECRET, V("654321"));
    const afterChange = versions("999999", "654321");
    expect(await verifySession(athlete, SECRET, afterChange)).toBeNull();
    expect(await verifySession(conjoint, SECRET, afterChange)).toBe("conjoint");
  });
});

describe("PIN", () => {
  const pins = { athlete: "123456", conjoint: "654321" };
  it("le PIN détermine le rôle", () => {
    expect(roleForPin("123456", pins)).toBe("athlete");
    expect(roleForPin(" 654321 ", pins)).toBe("conjoint");
    expect(roleForPin("000000", pins)).toBeNull();
    expect(roleForPin("", pins)).toBeNull();
  });
  it("limite à 5 échecs par 15 min", () => {
    let t = 0;
    const rl = new LoginRateLimiter(5, 15 * 60_000, () => t);
    for (let i = 0; i < 5; i++) rl.recordFailure("ip");
    expect(rl.isBlocked("ip")).toBe(true);
    expect(rl.isBlocked("autre")).toBe(false);
    t += 15 * 60_000 + 1;
    expect(rl.isBlocked("ip")).toBe(false);
  });
  it("mémoire bornée", () => {
    const rl = new LoginRateLimiter(5, 60_000, () => 0, 100);
    for (let i = 0; i < 500; i++) rl.recordFailure(`ip${i}`);
    expect(rl.size).toBe(100);
  });
});

describe("Cloudflare Access", () => {
  it("associe l'e-mail au rôle (insensible à la casse)", () => {
    const lists = { athlete: ["a@x.fr"], conjoint: ["c@x.fr"] };
    expect(roleForEmail("A@X.fr", lists)).toBe("athlete");
    expect(roleForEmail("c@x.fr", lists)).toBe("conjoint");
    expect(roleForEmail("pirate@x.fr", lists)).toBeNull();
  });

  it("vérifie signature, audience et émetteur du JWT", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
    const getKey = createLocalJWKSet({ keys: [jwk] });
    const cfg = { teamDomain: "team.cloudflareaccess.com", aud: "aud-123" };
    const make = (aud: string, iss = "https://team.cloudflareaccess.com") =>
      new SignJWT({ email: "a@x.fr" }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(iss).setAudience(aud).setExpirationTime("1h").sign(privateKey);

    expect(await verifyCfAccessJwt(await make("aud-123"), cfg, getKey)).toBe("a@x.fr");
    expect(await verifyCfAccessJwt(await make("autre-aud"), cfg, getKey)).toBeNull();
    expect(await verifyCfAccessJwt(await make("aud-123", "https://evil.example"), cfg, getKey)).toBeNull();
    expect(await verifyCfAccessJwt(undefined, cfg, getKey)).toBeNull();
  });
});
