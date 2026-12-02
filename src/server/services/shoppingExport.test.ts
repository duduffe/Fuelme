import { describe, expect, it, vi } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import type { OutgoingMessage } from "../telegram/format";
import type { Notifier } from "../telegram/notifier";
import { generateWeek, getWeek, liveWeek, swapMeal, toggleShoppingItem } from "./menu";
import { sendShoppingTelegram, sendShoppingTodoist, shoppingLines } from "./shoppingExport";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};

describe("courses : « Déjà à la maison », chariot et export", () => {
  it("deux états indépendants, conservés après « Changer » ; export = restant à acheter", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const items = liveWeek(db, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items).filter((i) => !i.pantry);
    const [a, b] = items;
    const all = shoppingLines(db, WEEK, NOW)!;
    expect(all).toHaveLength(items.length);
    expect(all.every((l) => /^\[[^\]]+\] .+ — .+$/.test(l))).toBe(true);
    toggleShoppingItem(db, WEEK, a!.key, "home");
    toggleShoppingItem(db, WEEK, b!.key, "cart");
    expect(getWeek(db, WEEK)!.shopping).toMatchObject({ home: [a!.key], checked: [b!.key] });
    expect(shoppingLines(db, WEEK, NOW)).toHaveLength(items.length - 2);
    swapMeal(db, WEEK, "2026-12-08", "dejeuner", NOW);
    const after = getWeek(db, WEEK)!.shopping;
    expect(after.home?.length ?? 0).toBeLessThanOrEqual(1);
    toggleShoppingItem(db, WEEK, a!.key, "home");
    expect(getWeek(db, WEEK)!.shopping.home).not.toContain(a!.key);
  });

  it("Telegram : liste filtrée à l'Athlète ou au Conjoint ; message clair si rien à envoyer", async () => {
    const db = fresh();
    expect((await sendShoppingTelegram(db, null, WEEK, NOW, "athlete")).message).toMatch(/génère d'abord/);
    generateWeek(db, WEEK, NOW);
    const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
    expect(await sendShoppingTelegram(db, notifier, WEEK, NOW, "conjoint")).toMatchObject({ ok: true });
    expect(outbox[0]!.chatId).toBe("2");
    expect(outbox[0]!.msg.text).toContain("Courses — semaine du 07/12");
    for (const l of shoppingLines(db, WEEK, NOW)!) toggleShoppingItem(db, WEEK, liveWeek(db, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items).find((i) => l.includes(i.name))!.key, "home");
    expect(await sendShoppingTelegram(db, notifier, WEEK, NOW, "athlete")).toMatchObject({ ok: false, message: expect.stringContaining("Rien à acheter") });
  });

  it("Todoist : une tâche par article (API v1), jeton jamais dans le message d'erreur", async () => {
    const calls: { url: string; body: unknown; auth: string }[] = [];
    const ok = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).Authorization) });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await sendShoppingTodoist(["[GMS] œufs — 6 pc", "[GMS] skyr — 300 g"], { token: "secret-tok", projectId: "42" }, ok)).toEqual({ ok: true, message: "2 articles ajoutés à Todoist" });
    expect(calls[0]).toEqual({ url: "https://api.todoist.com/api/v1/tasks", body: { content: "[GMS] œufs — 6 pc", project_id: "42" }, auth: "Bearer secret-tok" });
    const denied = vi.fn(async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const res = await sendShoppingTodoist(["a", "b"], { token: "secret-tok", projectId: "42" }, denied);
    expect(res).toMatchObject({ ok: false, message: expect.stringContaining("jeton refusé") });
    expect(res.message).not.toContain("secret-tok");
    expect(await sendShoppingTodoist([], { token: "t", projectId: "p" }, ok)).toMatchObject({ ok: false });
  });

  it("Todoist : X-Request-Id déterministe (un renvoi après échec partiel ne duplique pas)", async () => {
    const ids: string[] = [];
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      ids.push((init.headers as Record<string, string>)["X-Request-Id"]!);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await sendShoppingTodoist(["a", "b"], { token: "t", projectId: "42" }, f, "2026-12-07");
    await sendShoppingTodoist(["a", "b"], { token: "t", projectId: "42" }, f, "2026-12-07");
    expect(ids[0]).toBe(ids[2]);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
