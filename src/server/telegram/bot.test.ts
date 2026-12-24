import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { dayOverrides, mealLogs, workoutOverrides, workouts } from "../db/schema";
import { logMeal, setOfficeDay } from "../services/day";
import { chooseMeal, mealCandidates, startManualWeek } from "../services/menu";
import { getRecipe } from "../services/recipes";
import { listFeelings } from "../services/feeling";
import { createVacation } from "../vacations";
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
  const press = (id: number, data: string, rows?: { text: string; callback_data: string }[][]): Update => ({
    update_id: ++uid,
    callback_query: { id: String(uid), chat_instance: "c", from: from(id), data, message: { message_id: 5, date: 0, chat: chat(id), text: "", ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}) } },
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
    expect(t.sent()[0]).toContain("Assiette de l'Athlète");
    expect(t.sent()[1]).toContain("Assiette de l'Athlète");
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
    // Le brief est mis à jour sur place : pas de nouveau message.
    const edited = String(t.calls.find((c) => c.method === "editMessageText")!.payload.text);
    expect(edited).toContain("Télétravail 🏠");
    expect(edited).not.toContain("🎒");
    expect(t.sent()).toEqual([]);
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

  describe("cocher depuis Telegram", () => {
    type Rows = { text: string; callback_data: string }[][];
    const markup = (c: { payload: Record<string, unknown> } | undefined) => (c!.payload.reply_markup as { inline_keyboard: Rows }).inline_keyboard;
    const edits = (t: ReturnType<typeof setup>) => t.calls.filter((c) => c.method === "editMessageReplyMarkup");

    it("/cocher : prises et marche du jour ; un appui coche, un autre décoche, sans déplacer les autres boutons", async () => {
      const t = setup();
      setOfficeDay(t.db, TODAY, false); // sans vélotaf ni séance : la marche est à faire
      await t.bot.handleUpdate(t.command(ATHLETE, "/cocher"));
      const rows = markup(t.calls[0]);
      expect(rows.flat().map((b) => b.text)).toEqual(expect.arrayContaining(["☐ Petit-déj", "☐ Déjeuner", "☐ Dîner", "☐ Marche"]));
      const withOther = [...rows, [{ text: "📋 Détail", callback_data: `more:${TODAY}` }]];
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:dejeuner`, withOther));
      expect(t.db.select().from(mealLogs).all()).toMatchObject([{ date: TODAY, slot: "dejeuner", status: "valide" }]);
      const after = markup(edits(t)[0]);
      expect(after.at(-1)).toEqual([{ text: "📋 Détail", callback_data: `more:${TODAY}` }]);
      const box = after.flat().find((b) => b.text.includes("Déjeuner"))!;
      expect(box).toEqual({ text: "✅ Déjeuner", callback_data: `chk:off:${TODAY}:dejeuner` });
      await t.bot.handleUpdate(t.press(ATHLETE, box.callback_data, after));
      expect(t.db.select().from(mealLogs).all()).toEqual([]);
      expect(t.sent()).toHaveLength(1);
    });

    it("cocher ne remplace pas une portion notée dans l'appli ; « Autre » note un autre plat", async () => {
      const t = setup();
      logMeal(t.db, TODAY, "dejeuner", "portion_plus", { date: TODAY, time: "13:00" });
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:dejeuner`));
      expect(t.db.select().from(mealLogs).get()?.status).toBe("portion_plus");
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:alt:${TODAY}:diner`));
      expect(t.db.select().from(mealLogs).all().find((l) => l.slot === "diner")?.status).toBe("hors_plan");
    });

    const lastEdit = (t: ReturnType<typeof setup>) => String(t.calls.filter((c) => c.method === "editMessageText").at(-1)?.payload.text);

    it("« Autre » demande la taille, puis donne la suite ; /autre note aussi un extra", async () => {
      const t = setup({ date: TODAY, time: "13:30" });
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:alt:${TODAY}:dejeuner`));
      expect(t.sent()[0]).toContain("Déjeuner : autre chose");
      await t.bot.handleUpdate(t.press(ATHLETE, `off:copieux:${TODAY}:dejeuner`));
      expect(lastEdit(t)).toContain("Prochain repas : collation");
      // Second appui sur « Autre » : la taille est gardée.
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:alt:${TODAY}:dejeuner`));
      expect(t.db.select().from(mealLogs).get()?.snapshot).toMatchObject({ offPlan: "copieux" });
      await t.bot.handleUpdate(t.command(ATHLETE, "/autre"));
      const pick = markup(t.calls.filter((c) => c.method === "sendMessage").at(-1)!).flat().map((b) => b.callback_data);
      expect(pick).toContain(`offpick:${TODAY}:extra`);
      expect(pick).not.toContain(`offpick:${TODAY}:dejeuner`);
      await t.bot.handleUpdate(t.press(ATHLETE, `off:leger:${TODAY}:extra`));
      expect(t.db.select().from(mealLogs).all().map((l) => l.slot)).toEqual(["dejeuner", "extra"]);
      await t.bot.handleUpdate(t.press(ATHLETE, `off:leger:2026-12-01:diner`));
      await t.bot.handleUpdate(t.press(CONJOINT, `off:leger:${TODAY}:diner`));
      expect(t.db.select().from(mealLogs).all()).toHaveLength(2);
    });

    it("faim et énergie : la réponse est notée, la question disparaît, les cases restent", async () => {
      const t = setup({ date: TODAY, time: "18:05" });
      const rows = [[{ text: "☐ Dîner", callback_data: `chk:on:${TODAY}:diner` }], [{ text: "Faim", callback_data: `feel:faim:${TODAY}` }]];
      await t.bot.handleUpdate(t.press(ATHLETE, `feel:faim:${TODAY}`, rows));
      expect(listFeelings(t.db, TODAY)).toEqual([{ date: TODAY, feeling: "faim" }]);
      expect(markup(edits(t).at(-1)!)).toEqual([rows[0]]);
      expect(t.sent()[0]).toContain("Mange à ta faim");
      await t.bot.handleUpdate(t.press(CONJOINT, `feel:ok:${TODAY}`));
      await t.bot.handleUpdate(t.press(ATHLETE, "feel:ok:2026-12-01"));
      expect(listFeelings(t.db, TODAY)).toHaveLength(1);
    });

    it("en vacances : /today donne les repères, /conjoint prévient", async () => {
      const t = setup({ date: TODAY, time: "08:00" });
      createVacation(t.db, TODAY, "2026-12-12", { date: TODAY, time: "08:00" });
      await t.bot.handleUpdate(t.command(ATHLETE, "/today"));
      await t.bot.handleUpdate(t.command(CONJOINT, "/conjoint"));
      expect(t.sent()[0]).toContain("Vacances jusqu'au sam. 12/12");
      expect(t.sent()[1]).toContain("pas de dîner planifié");
    });

    it("plat jamais noté : une seule question après le repas, la réponse va sur la fiche", async () => {
      const t = setup({ date: TODAY, time: "13:30" });
      const now = { date: TODAY, time: "13:30" };
      startManualWeek(t.db, "2026-12-07", now);
      const dish = mealCandidates(t.db, "2026-12-07", TODAY, "diner", now)!.candidates[0]!.recipe;
      chooseMeal(t.db, "2026-12-07", TODAY, "diner", dish.id, now);
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:diner`));
      expect(t.sent()).toHaveLength(1);
      expect(t.sent()[0]).toContain("C'était bon ?");
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:off:${TODAY}:diner`));
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:diner`));
      expect(t.sent()).toHaveLength(1);
      await t.bot.handleUpdate(t.press(ATHLETE, `taste:bof:${dish.id}`));
      expect(getRecipe(t.db, dish.id)?.rating).toBe(2);
      expect(lastEdit(t)).toContain("en dernier");
    });

    it("zapper une prise : rien n'est enregistré, et on peut se raviser", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:skip:${TODAY}:collation`, [[{ text: "☐ Mangé", callback_data: `chk:on:${TODAY}:collation` }]]));
      expect(t.db.select().from(mealLogs).all()).toEqual([]);
      const undo = markup(edits(t)[0]);
      expect(undo[0]![0]!.text).toContain("Zappé");
      await t.bot.handleUpdate(t.press(ATHLETE, undo[0]![0]!.callback_data, undo));
      expect(t.db.select().from(mealLogs).get()).toMatchObject({ slot: "collation", status: "valide" });
      expect(markup(edits(t)[1])[0]![0]!.text).toBe("✅ Collation");
    });

    it("mouvement coché puis décoché ; hier accepté, plus ancien refusé, prise absente du plan refusée", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:mouvement`));
      expect(t.db.select().from(dayOverrides).get()?.movementStatus).toBe("done");
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:off:${TODAY}:mouvement`));
      expect(t.db.select().from(dayOverrides).get()?.movementStatus).toBe("pending");
      await t.bot.handleUpdate(t.press(ATHLETE, "chk:on:2026-12-07:diner"));
      await t.bot.handleUpdate(t.press(ATHLETE, "chk:on:2026-12-06:diner"));
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:shaker`));
      expect(t.db.select().from(mealLogs).all().map((l) => l.date)).toEqual(["2026-12-07"]);
    });

    it("sac : ouvert depuis le brief, coché puis décoché sur place, texte et boutons à jour", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.press(ATHLETE, `bag:show:${TODAY}`));
      expect(t.sent()[0]).toContain("☐ Électrolytes");
      await t.bot.handleUpdate(t.press(ATHLETE, `bag:on:${TODAY}:electrolytes`));
      const edit = () => t.calls.filter((c) => c.method === "editMessageText").at(-1)!;
      expect(String(edit().payload.text)).toContain("✅ Électrolytes");
      expect(markup(edit()).flat()).toContainEqual({ text: "✅ Électrolytes", callback_data: `bag:off:${TODAY}:electrolytes` });
      await t.bot.handleUpdate(t.press(ATHLETE, `bag:off:${TODAY}:electrolytes`));
      expect(String(edit().payload.text)).toContain("☐ Électrolytes");
      expect(t.sent()).toHaveLength(1);
    });

    it("/sac : aujourd'hui le matin, demain à partir de midi ; ancien bouton et Télétravail refusés", async () => {
      const am = setup();
      await am.bot.handleUpdate(am.command(ATHLETE, "/sac"));
      expect(am.sent()[0]).toContain("<b>Mon sac</b> · mar. 8/12");
      const pm = setup({ date: "2026-12-07", time: "19:00" });
      await pm.bot.handleUpdate(pm.command(ATHLETE, "/sac"));
      expect(pm.sent()[0]).toContain("<b>Mon sac de demain</b> · mar. 8/12");
      await am.bot.handleUpdate(am.press(ATHLETE, "bag:on:2026-12-07:electrolytes"));
      expect(String(am.calls.at(-1)!.payload.text)).toContain("Bouton périmé");
      await am.bot.handleUpdate(am.press(ATHLETE, `office:tt:${TODAY}`));
      await am.bot.handleUpdate(am.press(ATHLETE, `bag:on:${TODAY}:electrolytes`));
      expect(String(am.calls.at(-1)!.payload.text)).toContain("Pas de Bureau");
    });

    it("le Conjoint ne peut rien cocher", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.press(CONJOINT, `chk:on:${TODAY}:diner`));
      await t.bot.handleUpdate(t.command(CONJOINT, "/cocher"));
      expect(t.db.select().from(mealLogs).all()).toEqual([]);
      expect(t.sent()[0]).toContain("réservé au profil Athlète");
    });

    it("« Détail » : cibles complètes, sur demande", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.press(ATHLETE, `more:${TODAY}`));
      expect(t.sent()[0]).toContain("TSS cardio");
      expect(t.sent()[0]).toContain("<b>Sac bureau</b>");
    });

    it("annuler un zap depuis le message de confirmation", async () => {
      const t = setup();
      const id = t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 }).returning().get().id;
      await t.bot.handleUpdate(t.press(ATHLETE, `zap:${id}`));
      expect(markup(t.calls.find((c) => c.method === "sendMessage"))[0]![0]!.callback_data).toBe(`unzap:${id}`);
      await t.bot.handleUpdate(t.press(ATHLETE, `unzap:${id}`));
      expect(t.db.select().from(workoutOverrides).get()?.skippedAt).toBeNull();
      await t.bot.handleUpdate(t.press(ATHLETE, `unzap:${id}`));
      expect(t.calls.at(-1)!.payload.text).toBe("Cette séance n'est plus zappée");
    });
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
