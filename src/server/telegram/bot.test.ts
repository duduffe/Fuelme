import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { dayOverrides, workoutOverrides, workouts } from "../db/schema";
import { createBot } from "./bot";

const TODAY = "2026-12-08";
const ATHLETE = 111;
const CONJOINT = 222;

function setup(now = { date: TODAY, time: "07:00" }) {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  const bot = createBot("123:TEST", { getDb: () => h.db, now: () => now, chatIds: { athlete: String(ATHLETE), conjoint: String(CONJOINT) }, notifier: () => null }, {
    id: 1, is_bot: true, first_name: "Fuelme", username: "fuelme_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
  } as never);
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: (method === "sendMessage" ? { message_id: 9, date: 0, chat: { id: 1, type: "private" }, text: "" } : true) as never };
  });
  let uid = 0;
  const chat = (id: number) => ({ id, type: "private" as const, first_name: "x" });
  const from = (id: number) => ({ id, is_bot: false, first_name: "x" });
  const command = (id: number, text: string): Update => ({
    update_id: ++uid,
    message: { message_id: uid, date: 0, chat: chat(id), from: from(id), text, entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] },
  });
  const press = (id: number, data: string): Update => ({
    update_id: ++uid,
    callback_query: { id: String(uid), chat_instance: "c", from: from(id), data, message: { message_id: 5, date: 0, chat: chat(id), text: "" } },
  });
  const sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.payload.text));
  return { db: h.db, bot, calls, command, press, sent };
}

describe("bot Telegram", () => {
  it("ignore silencieusement un chat non autorisé", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.command(999, "/today"));
    await t.bot.handleUpdate(t.press(999, "zap"));
    expect(t.calls).toEqual([]);
  });

  it("chat privé inconnu : toujours ignoré, mais son identifiant est proposé à la configuration (jamais un groupe)", async () => {
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    const seen: string[] = [];
    const bot = createBot("123:TEST", { getDb: () => h.db, now: () => ({ date: TODAY, time: "07:00" }), chatIds: {}, notifier: () => null, onUnknownChat: (id, name) => seen.push(`${id} ${name}`) }, {
      id: 1, is_bot: true, first_name: "Fuelme", username: "fuelme_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
    } as never);
    const calls: string[] = [];
    bot.api.config.use(async (_p, method) => {
      calls.push(method);
      return { ok: true, result: true as never };
    });
    const t = setup();
    await bot.handleUpdate(t.command(999, "/start"));
    const group = t.command(999, "/start");
    (group.message as { chat: { id: number; type: string } }).chat = { id: -100123, type: "group" } as never;
    await bot.handleUpdate(group);
    expect(seen).toEqual(["999 x"]);
    expect(calls).toEqual([]);
  });

  it("/today : brief Athlète ; refusé poliment au Conjoint", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.command(ATHLETE, "/today"));
    expect(t.sent()[0]).toContain("Jour Vert");
    expect(t.calls[0]!.payload.parse_mode).toBe("HTML");
    await t.bot.handleUpdate(t.command(CONJOINT, "/today"));
    expect(t.sent()[1]).toContain("réservé au profil Athlète");
  });

  it("/conjoint (deux rôles) et /sos", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.command(CONJOINT, "/conjoint"));
    await t.bot.handleUpdate(t.command(ATHLETE, "/conjoint"));
    await t.bot.handleUpdate(t.command(CONJOINT, "/sos"));
    expect(t.sent()[0]).toContain("1. Socle commun famille");
    expect(t.sent()[1]).toContain("1. Socle commun famille");
    expect(t.sent()[2]).toContain("Kit placard");
  });

  it("Zapper : une seule séance éligible → zappée directement", async () => {
    const t = setup();
    const id = t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "18:00", title: "Sweet spot", discipline: "ride", durationMin: 60, tssPlanned: 65 }).returning().get().id;
    await t.bot.handleUpdate(t.press(ATHLETE, `zap:d:${TODAY}`));
    expect(t.db.select().from(workoutOverrides).get()).toMatchObject({ workoutId: id });
    expect(t.sent()[0]).toContain("« Sweet spot » zappée");
    expect(t.sent()[0]).toContain("Aujourd'hui : 🟡 Jour Jaune → 🟢 Jour Vert");
  });

  it("Zapper : plusieurs séances → sous-menu avec le titre de chaque séance, puis choix", async () => {
    const t = setup();
    t.db.insert(workouts).values([
      { eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 },
      { eventId: "b", date: "2026-12-09", startTime: "06:00", title: "HT VO2", discipline: "ride", durationMin: 60, tssPlanned: 70 },
    ]).run();
    await t.bot.handleUpdate(t.press(ATHLETE, `zap:d:${TODAY}`));
    const menu = t.calls.find((c) => c.method === "sendMessage")!.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] };
    expect(menu.inline_keyboard.map((r) => r[0]!.text)).toEqual(["Aujourd'hui 18:00 · Natation", "Demain 06:00 · HT VO2", "Annuler"]);
    await t.bot.handleUpdate(t.press(ATHLETE, menu.inline_keyboard[1]![0]!.callback_data));
    expect(t.sent().at(-1)).toContain("« HT VO2 » zappée");
    expect(t.sent().at(-1)).toContain("anticipation J-1 annulée");
  });

  it("boutons réservés à l'Athlète", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.press(CONJOINT, `office:tt:${TODAY}`));
    expect(t.calls.map((c) => [c.method, c.payload.text])).toEqual([["answerCallbackQuery", "Réservé au profil Athlète"]]);
    expect(t.db.select().from(dayOverrides).all()).toEqual([]);
  });

  it("Passer en Télétravail : plan recalculé et renvoyé", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.press(ATHLETE, `office:tt:${TODAY}`));
    expect(t.db.select().from(dayOverrides).get()?.isOfficeDay).toBe(false);
    expect(t.sent()[0]).toContain("Télétravail 🏠");
    expect(t.sent()[0]).not.toContain("Sac bureau");
  });

  it("Mouvement fait / zappé", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.press(ATHLETE, `move:done:${TODAY}`));
    expect(t.db.select().from(dayOverrides).get()?.movementStatus).toBe("done");
    await t.bot.handleUpdate(t.press(ATHLETE, `move:skip:${TODAY}`));
    expect(t.db.select().from(dayOverrides).get()?.movementStatus).toBe("skipped");
  });

  it("boutons périmés (message d'hier) : rien n'est modifié", async () => {
    const t = setup();
    t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 }).run();
    for (const data of ["zap:d:2026-12-07", "office:tt:2026-12-07", "move:done:2026-12-07", "office:tt:9999-99-99"])
      await t.bot.handleUpdate(t.press(ATHLETE, data));
    expect(t.db.select().from(workoutOverrides).all()).toEqual([]);
    expect(t.db.select().from(dayOverrides).all()).toEqual([]);
    expect(t.calls.filter((c) => c.method === "answerCallbackQuery").every((c) => String(c.payload.text).startsWith("Bouton périmé"))).toBe(true);
  });

  it("ancien bouton d'une séance qui n'est plus zappable (réalisée, ou demain après-midi)", async () => {
    const t = setup();
    const done = t.db.insert(workouts).values({ activityId: "x", date: TODAY, startTime: "06:00", title: "Fait", discipline: "run", durationMin: 40, status: "completed" }).returning().get().id;
    const pm = t.db.insert(workouts).values({ eventId: "pm", date: "2026-12-09", startTime: "18:00", title: "CAP soir", discipline: "run", durationMin: 45 }).returning().get().id;
    await t.bot.handleUpdate(t.press(ATHLETE, `zap:${done}`));
    await t.bot.handleUpdate(t.press(ATHLETE, `zap:${pm}`));
    expect(t.db.select().from(workoutOverrides).all()).toEqual([]);
  });

  it("groupe contenant l'Athlète : ignoré (conversation privée uniquement)", async () => {
    const t = setup();
    const u = t.command(ATHLETE, "/today");
    (u.message as { chat: { id: number } }).chat.id = -100123;
    await t.bot.handleUpdate(u);
    expect(t.calls).toEqual([]);
  });

  it("/sos très long : découpé en plusieurs messages ≤ 4000 caractères", async () => {
    const t = setup();
    const { recipes } = await import("../db/schema");
    t.db.update(recipes).set({ stepsMd: "Étape très détaillée & précise. ".repeat(150) }).run();
    await t.bot.handleUpdate(t.command(ATHLETE, "/sos"));
    const texts = t.sent();
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.every((x) => x.length <= 4000)).toBe(true);
    expect(texts.join("")).not.toMatch(/&a?m?p?$/m);
  });
});
