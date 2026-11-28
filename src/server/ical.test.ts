import { describe, expect, it, vi } from "vitest";
import { assertPublicUrl, fetchIcalEvents } from "./ical";

const WINDOW = { pastDays: 1, futureDays: 15 };
const FEED = "BEGIN:VCALENDAR\r\nEND:VCALENDAR";

describe("anti-SSRF des liens iCal", () => {
  it("refuse http, adresses privées (IPv4, IPv6, IPv4 mappée, CGNAT, lien-local) ; jamais l'URL dans l'erreur", async () => {
    for (const u of [
      "http://93.184.216.34/a.ics", "https://127.0.0.1/a.ics", "https://10.0.0.5/a.ics", "https://192.168.1.10/a.ics", "https://169.254.169.254/latest",
      "https://100.64.0.1/a.ics", "https://[::1]/a.ics", "https://[::ffff:127.0.0.1]/a.ics", "https://[::ffff:10.0.0.1]/a.ics", "https://[fe80::1]/a.ics",
      "https://[fd00::1]/a.ics", "https://[::]/a.ics", "file:///etc/passwd", "pas une url",
    ]) {
      const err = await assertPublicUrl(u, false).then(() => null, (e: Error) => e.message);
      expect(err, u).not.toBeNull();
      expect(err).not.toContain("a.ics");
    }
    await expect(assertPublicUrl("https://93.184.216.34/secret.ics", false)).resolves.toBeUndefined();
    await expect(assertPublicUrl("https://[2606:2800:220:1:248:1893:25c8:1946]/x", false)).resolves.toBeUndefined();
  });

  it("localhost : seulement hors production", async () => {
    await expect(assertPublicUrl("http://localhost:4000/a.ics", true)).resolves.toBeUndefined();
    await expect(assertPublicUrl("http://localhost:4000/a.ics", false)).rejects.toThrow();
  });

  it("redirections suivies à la main : chaque saut est vérifié, 3 au plus", async () => {
    const seen: string[] = [];
    const guard = async (u: string) => {
      seen.push(u);
      if (u.includes("169.254")) throw new Error("adresse locale ou privée refusée");
    };
    const redirectTo = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    const toMetadata = vi.fn(async () => redirectTo("http://169.254.169.254/latest")) as unknown as typeof fetch;
    await expect(fetchIcalEvents("https://cal.example/secret.ics", "agenda", "2026-12-07", "Europe/Paris", WINDOW, toMetadata, guard)).rejects.toThrow("agenda : adresse locale ou privée refusée");
    expect(seen).toEqual(["https://cal.example/secret.ics", "http://169.254.169.254/latest"]);

    let n = 0;
    const once = vi.fn(async () => (n++ === 0 ? redirectTo("/moved.ics") : new Response(FEED))) as unknown as typeof fetch;
    await expect(fetchIcalEvents("https://cal.example/secret.ics", "agenda", "2026-12-07", "Europe/Paris", WINDOW, once, async () => undefined)).resolves.toEqual([]);

    const loop = vi.fn(async () => redirectTo("https://cal.example/again.ics")) as unknown as typeof fetch;
    const err = await fetchIcalEvents("https://cal.example/secret.ics", "agenda", "2026-12-07", "Europe/Paris", WINDOW, loop, async () => undefined).then(() => "", (e: Error) => e.message);
    expect(err).toBe("agenda : trop de redirections");
    expect(loop).toHaveBeenCalledTimes(4);
  });
});
