import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { dayOverrides, mealLogs, workoutOverrides, workouts } from "../db/schema";
import { getSetting } from "../db/settings";
import { logMeal, setOfficeDay } from "../services/day";
import { cartAll } from "../services/fridgeSync";
import { chooseMeal, generateWeek, mealCandidates, startManualWeek } from "../services/menu";
import { getRecipe } from "../services/recipes";
import { listFeelings } from "../services/feeling";
import { addProof, listProofs } from "../services/careProofs";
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
    expect(t.sent()[0]).toContain("<b>Ta journée</b> · mar. 8/12");
    expect(t.sent()[0]).toContain("<b>7 h 15 · Pars à vélo</b>");
    expect(t.calls[0]!.payload.parse_mode).toBe("HTML");
    await t.bot.handleUpdate(t.command(CONJOINT, "/today"));
    expect(t.sent()[1]).toContain("réservée au profil Athlète");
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

  it("« Un imprévu ? » : la séance annulée, puis la consigne suivante", async () => {
    const t = setup();
    t.db.insert(workouts).values([
      { eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 },
      { eventId: "b", date: "2026-12-09", startTime: "06:00", title: "HT VO2", discipline: "ride", durationMin: 60, tssPlanned: 70 },
    ]).run();
    // Le bouton d'un ancien message ouvre la liste d'aujourd'hui.
    await t.bot.handleUpdate(t.press(ATHLETE, "surprise:2026-12-01"));
    type Rows = { text: string; callback_data: string }[][];
    const shown = () => (t.calls.filter((c) => c.payload.reply_markup).at(-1)!.payload.reply_markup as { inline_keyboard: Rows }).inline_keyboard;
    expect(shown().map((r) => r[0]!.text)).toEqual(["Ma séance", "Mon repas", "Ma forme", "Mon lieu de travail"]);
    // La liste s'ouvre à la place du message, et « Retour » y revient sans en envoyer un autre.
    await t.bot.handleUpdate(t.press(ATHLETE, `sgroup:0:${TODAY}`));
    expect(shown().map((r) => r[0]!.text)).toEqual(["Séance annulée : Natation, 18 h", "Séance à une autre heure : Natation", "Séance annulée demain : HT VO2, 6 h", "Séance à une autre heure demain : HT VO2", "‹ Retour"]);
    const zap = shown()[2]![0]!.callback_data;
    await t.bot.handleUpdate(t.press(ATHLETE, `surprise:${TODAY}`, shown()));
    expect(shown()[0]![0]!.text).toBe("Ma séance");
    expect(t.sent()).toHaveLength(1);
    await t.bot.handleUpdate(t.press(ATHLETE, zap));
    expect(t.db.select().from(workoutOverrides).all()).toHaveLength(1);
    expect(t.sent().at(-1)).toContain("C'est noté : pas de « HT VO2 » demain");
    expect(t.sent().at(-1)).toMatch(/Ce soir : \d+ g de .+ au lieu de \d+ g\./);
    expect(t.sent().at(-1)).toContain("<b>Ensuite · 7 h 15 · Pars à vélo</b>");
    await t.bot.handleUpdate(t.command(ATHLETE, "/imprevu"));
    expect(t.sent().at(-1)).toContain("Ça concerne quoi ?");
    await t.bot.handleUpdate(t.command(CONJOINT, "/imprevu"));
    expect(t.sent().at(-1)).toContain("Réservé au profil Athlète");
  });

  it("« Un imprévu ? » : une séance à 18 h, un dîner plus tard : l'heure, la réponse, puis la consigne suivante", async () => {
    const t = setup({ date: TODAY, time: "11:00" });
    const id = t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "12:15", title: "Musculation", discipline: "strength", durationMin: 45 }).returning().get().id;
    const edited = () => String(t.calls.filter((c) => c.method === "editMessageText").at(-1)!.payload.text);
    await t.bot.handleUpdate(t.press(ATHLETE, `spick:move:${id}:${TODAY}`));
    expect(edited()).toContain("À quelle heure ?");
    await t.bot.handleUpdate(t.press(ATHLETE, `move:${id}:1800:${TODAY}`));
    expect(edited()).toContain("✓ <b>« Musculation » à 18 h</b>");
    expect(edited()).toMatch(/dîner à 19 h 30\.\n[\s\S]*<b>Ensuite · /);
    expect(t.db.select().from(workoutOverrides).get()?.startTime).toBe("18:00");
    // Un choix qui n'a plus lieu d'être, ou l'heure d'un ancien message : rien ne bouge.
    for (const old of [`spick:late:diner:${TODAY}`, `move:${id}:1000:${TODAY}`, `move:${id}:1800:2026-12-07`, `late:diner:2030:${TODAY}`]) await t.bot.handleUpdate(t.press(ATHLETE, old));
    expect(t.db.select().from(dayOverrides).all()).toEqual([]);
    expect(t.db.select().from(workoutOverrides).get()?.startTime).toBe("18:00");
  });

  it("« Un imprévu ? » : batch pas fait, un autre moment, en deux touches", async () => {
    const SUNDAY = "2027-01-03";
    const t = setup({ date: SUNDAY, time: "15:00" });
    generateWeek(t.db, "2027-01-04", { date: "2027-01-01", time: "18:00" });
    cartAll(t.db, "2027-01-04", { date: "2027-01-02", time: "12:00" }, true);
    const edited = () => t.calls.filter((c) => c.method === "editMessageText").at(-1)!.payload as { text: string; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } };
    await t.bot.handleUpdate(t.press(ATHLETE, `spick:batch:${SUNDAY}`));
    expect(edited().text).toBe("<b>Batch pas fait : le replacer</b>\nQuand ?");
    const slot = edited().reply_markup!.inline_keyboard[0]![0]!;
    expect(slot).toEqual({ text: "Aujourd'hui à 17 h", callback_data: `batch:${SUNDAY}:1700:${SUNDAY}` });
    await t.bot.handleUpdate(t.press(ATHLETE, slot.callback_data));
    expect(edited().text).toContain("✓ <b>Batch aujourd'hui à 17 h</b>\nTu cuisines jusqu'à");
    expect(getSetting(t.db, "batch_moved")).toMatchObject({ week: "2027-01-04", date: SUNDAY, time: "17:00" });
  });

  it("« Un imprévu ? » : autre repas, ou rien de prêt", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.press(ATHLETE, `other:${TODAY}`));
    expect(t.sent()[0]).toContain("À la place de quel repas ?");
    await t.bot.handleUpdate(t.press(ATHLETE, `sos:${TODAY}`));
    expect(t.sent()[1]).toContain("Kit placard");
  });

  it("« Journée suivie » : tout est noté, le bouton le dit ; hier reste possible", async () => {
    const t = setup({ date: TODAY, time: "20:05" });
    const rows = [[{ text: "✅ Journée suivie", callback_data: `step:done:${TODAY}:soir` }], [{ text: "Un imprévu ?", callback_data: `surprise:${TODAY}` }]];
    await t.bot.handleUpdate(t.press(ATHLETE, `step:done:${TODAY}:soir`, rows));
    expect(t.db.select().from(mealLogs).all().map((l) => l.slot).sort()).toEqual(["collation", "dejeuner", "diner", "petit_dejeuner"]);
    const after = (t.calls.find((c) => c.method === "editMessageReplyMarkup")!.payload.reply_markup as { inline_keyboard: typeof rows }).inline_keyboard;
    expect(after).toEqual([[{ text: "✅ Journée suivie, c'est noté", callback_data: "noop" }], rows[1]]);
    await t.bot.handleUpdate(t.press(ATHLETE, "step:done:2026-12-07:soir"));
    expect(new Set(t.db.select().from(mealLogs).all().map((l) => l.date))).toEqual(new Set([TODAY, "2026-12-07"]));
    await t.bot.handleUpdate(t.press(CONJOINT, `step:done:${TODAY}:soir`));
    expect(t.calls.at(-1)!.payload.text).toBe("Réservé au profil Athlète");
  });

  it("boutons réservés à l'Athlète", async () => {
    const t = setup();
    await t.bot.handleUpdate(t.press(CONJOINT, `office:tt:${TODAY}`));
    expect(t.calls.map((c) => [c.method, c.payload.text])).toEqual([["answerCallbackQuery", "Réservé au profil Athlète"]]);
    expect(t.db.select().from(dayOverrides).all()).toEqual([]);
  });

  it("bureau, maison, vélo, voiture : la journée se recale, la consigne suivante s'affiche sur place", async () => {
    const t = setup();
    const edited = () => String(t.calls.filter((c) => c.method === "editMessageText").at(-1)!.payload.text);
    await t.bot.handleUpdate(t.press(ATHLETE, `office:tt:${TODAY}`));
    expect(t.db.select().from(dayOverrides).get()?.isOfficeDay).toBe(false);
    expect(edited()).toContain("Tu travailles à la maison aujourd'hui");
    expect(edited()).toContain("Petit-déjeuner</b>");
    await t.bot.handleUpdate(t.press(ATHLETE, `commute:voiture:${TODAY}`));
    expect(String(t.calls.at(-1)!.payload.text)).toContain("Bouton périmé");
    await t.bot.handleUpdate(t.press(ATHLETE, `office:bureau:${TODAY}`));
    await t.bot.handleUpdate(t.press(ATHLETE, `commute:voiture:${TODAY}`));
    expect(edited()).toContain("Tu y vas en voiture");
    expect(edited()).toContain("<b>Ensuite · 7 h 15 · Pars au bureau</b>");
    expect(t.sent()).toEqual([]);
  });

  it("boutons périmés (message d'hier) : rien n'est modifié", async () => {
    const t = setup();
    t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 }).run();
    // `more:` et `zap:d:` : boutons des messages d'avant la journée en consignes.
    for (const data of ["zap:d:2026-12-07", "office:tt:2026-12-07", "step:done:2026-12-06:soir", "more:2026-12-07", "office:tt:9999-99-99"])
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
      const withOther = [...rows, [{ text: "Un imprévu ?", callback_data: `surprise:${TODAY}` }]];
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:dejeuner`, withOther));
      expect(t.db.select().from(mealLogs).all()).toMatchObject([{ date: TODAY, slot: "dejeuner", status: "valide" }]);
      const after = markup(edits(t)[0]);
      expect(after.at(-1)).toEqual([{ text: "Un imprévu ?", callback_data: `surprise:${TODAY}` }]);
      const box = after.flat().find((b) => b.text.includes("Déjeuner"))!;
      expect(box).toEqual({ text: "✅ Déjeuner", callback_data: `chk:off:${TODAY}:dejeuner` });
      await t.bot.handleUpdate(t.press(ATHLETE, box.callback_data, after));
      expect(t.db.select().from(mealLogs).all()).toEqual([]);
      expect(t.sent()).toHaveLength(1);
    });

    it("cocher ne remplace pas une portion notée dans l'appli", async () => {
      const t = setup();
      logMeal(t.db, TODAY, "dejeuner", "portion_plus", { date: TODAY, time: "13:00" });
      await t.bot.handleUpdate(t.press(ATHLETE, `chk:on:${TODAY}:dejeuner`));
      expect(t.db.select().from(mealLogs).get()?.status).toBe("portion_plus");
    });

    const lastEdit = (t: ReturnType<typeof setup>) => String(t.calls.filter((c) => c.method === "editMessageText").at(-1)?.payload.text);

    it("autre repas : la taille, puis la suite ; /autre note aussi un extra", async () => {
      const t = setup({ date: TODAY, time: "13:30" });
      await t.bot.handleUpdate(t.press(ATHLETE, `offpick:${TODAY}:dejeuner`));
      expect(lastEdit(t)).toContain("Déjeuner : autre chose");
      await t.bot.handleUpdate(t.press(ATHLETE, `off:copieux:${TODAY}:dejeuner`));
      expect(lastEdit(t)).toContain("Prochain repas : collation");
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

    it("« J'ai faim » : c'est noté, une chose à manger, puis la suite de la journée", async () => {
      const t = setup({ date: TODAY, time: "18:05" });
      await t.bot.handleUpdate(t.press(ATHLETE, `feel:faim:${TODAY}`));
      expect(listFeelings(t.db, TODAY)).toEqual([{ date: TODAY, feeling: "faim" }]);
      expect(lastEdit(t)).toContain("Ajoute 150 g de skyr et un fruit maintenant.");
      // La journée reprend là où elle en est.
      expect(lastEdit(t)).toContain("<b>Ensuite · 18 h 45 · Rentre à vélo</b>");
      await t.bot.handleUpdate(t.press(CONJOINT, `feel:fatigue:${TODAY}`));
      await t.bot.handleUpdate(t.press(ATHLETE, "feel:fatigue:2026-12-01"));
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

    it("sac : coché puis décoché sur place, texte et boutons à jour", async () => {
      const t = setup();
      await t.bot.handleUpdate(t.command(ATHLETE, "/sac"));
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

    it("annuler un zap depuis le message de confirmation", async () => {
      const t = setup();
      const id = t.db.insert(workouts).values({ eventId: "a", date: TODAY, startTime: "18:00", title: "Natation", discipline: "swim", durationMin: 45, tssPlanned: 30 }).returning().get().id;
      await t.bot.handleUpdate(t.press(ATHLETE, `zap:${id}`));
      expect(markup(t.calls.find((c) => c.method === "sendMessage"))[0]![0]!.callback_data).toBe(`unzap:${id}`);
      await t.bot.handleUpdate(t.press(ATHLETE, `unzap:${id}`));
      expect(t.db.select().from(workoutOverrides).get()?.skippedAt).toBeNull();
      await t.bot.handleUpdate(t.press(ATHLETE, `unzap:${id}`));
      expect(t.calls.at(-1)!.payload.text).toBe("Ça a changé entre-temps : la liste est à jour");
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

  describe("preuves", () => {
    type Rows = { text: string; callback_data: string }[][];
    const DAY = "2026-12-08";
    const evening: Rows = [[{ text: "✅ Journée suivie", callback_data: `step:done:${DAY}:soir` }], [{ text: "💛 J'ai pris soin de moi", callback_data: `care:add:${DAY}` }], [{ text: "Un imprévu ?", callback_data: `surprise:${DAY}` }]];
    const say = (t: ReturnType<typeof setup>, id: number, text: string) => {
      const u = t.command(id, text);
      delete (u.message as { entities?: unknown }).entities;
      return t.bot.handleUpdate(u);
    };
    const rowsOf = (t: ReturnType<typeof setup>) => (t.calls.filter((c) => c.method === "editMessageReplyMarkup").at(-1)!.payload.reply_markup as { inline_keyboard: Rows }).inline_keyboard;

    it("une touche suffit ; les précisions s'ouvrent sur place, sans toucher aux autres boutons ni aux séries", async () => {
      const t = setup({ date: DAY, time: "20:05" });
      t.db.insert(workouts).values({ eventId: "m", date: DAY, startTime: "12:15", title: "Musculation", discipline: "strength", durationMin: 45 }).run();
      await t.bot.handleUpdate(t.press(ATHLETE, `care:add:${DAY}`, evening));
      const open = rowsOf(t);
      expect(open[0]).toEqual(evening[0]);
      expect(open.at(-1)).toEqual(evening[2]);
      expect(open.flat().map((b) => b.text)).toEqual(["✅ Journée suivie", "💛 C'est noté. Si tu veux, précise :", "Séance : fait", "Au moins commencé", "Arrêtée pour prendre soin de moi", "J'ai mangé autour de ma séance", "J'ai préparé un repas", "J'ai écouté ma faim", "✍️ Écrire une ligne", "Annuler", "Un imprévu ?"]);
      await t.bot.handleUpdate(t.press(ATHLETE, `care:set:${DAY}:commence`, open));
      await t.bot.handleUpdate(t.press(ATHLETE, `care:set:${DAY}:prepare`, rowsOf(t)));
      expect(rowsOf(t).flat().filter((b) => b.text.startsWith("✓")).map((b) => b.text)).toEqual(["✓ Au moins commencé", "✓ J'ai préparé un repas"]);
      expect(rowsOf(t)).toHaveLength(open.length);
      await say(t, ATHLETE, "J'y suis allée <fatiguée>");
      expect(t.sent().at(-1)).toContain("« J'y suis allée &lt;fatiguée&gt; »");
      await t.bot.handleUpdate(t.command(ATHLETE, "/preuves"));
      expect(t.sent().at(-1)).toBe("💛 <b>Tes preuves</b>\n\n<b>mar. 8/12</b>\nMusculation : au moins commencé\nJ'ai préparé un repas\n« J'y suis allée &lt;fatiguée&gt; »");
      expect(t.db.select().from(mealLogs).all()).toEqual([]);
      expect(getSetting(t.db, "steps_done")).toEqual({});
    });

    it("sans séance, ou séance annulée : pas de question sur la séance", async () => {
      const t = setup({ date: DAY, time: "20:05" });
      const id = t.db.insert(workouts).values({ eventId: "m", date: DAY, startTime: "21:00", title: "Natation", discipline: "swim", durationMin: 45 }).returning().get().id;
      await t.bot.handleUpdate(t.press(ATHLETE, `zap:${id}`));
      await t.bot.handleUpdate(t.press(ATHLETE, `care:add:${DAY}`, evening));
      expect(rowsOf(t).flat().some((b) => /[Ss]éance|commencé|Arrêtée/.test(b.text))).toBe(false);
    });

    it("annulée par erreur ; hier reste possible, pas avant ; réservé à l'Athlète", async () => {
      const t = setup({ date: DAY, time: "07:00" });
      await t.bot.handleUpdate(t.press(ATHLETE, "care:add:2026-12-07", evening));
      expect(listProofs(t.db).proofs.map((p) => p.date)).toEqual(["2026-12-07"]);
      await t.bot.handleUpdate(t.press(ATHLETE, "care:del:2026-12-07", rowsOf(t)));
      await t.bot.handleUpdate(t.press(ATHLETE, "care:add:2026-12-06", evening));
      await t.bot.handleUpdate(t.press(CONJOINT, `care:add:${DAY}`, evening));
      await say(t, CONJOINT, "bonjour");
      expect(listProofs(t.db).proofs).toEqual([]);
      expect(t.sent()).toEqual([]);
      await say(t, ATHLETE, "une ligne sans preuve");
      expect(t.sent().at(-1)).toContain("touche d'abord");
    });

    it("/preuves : sept à la fois, puis les plus anciennes ; les jours sans rien ne se voient pas", async () => {
      const t = setup({ date: DAY, time: "09:00" });
      for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9]) addProof(t.db, `2026-11-${String(d * 3).padStart(2, "0")}`);
      await t.bot.handleUpdate(t.command(ATHLETE, "/preuves"));
      expect(t.sent()[0]!.match(/<b>\w+\. /g)).toHaveLength(7);
      await t.bot.handleUpdate(t.press(ATHLETE, "proofs:2026-11-09"));
      expect(t.sent()[1]).toContain("ven. 6/11");
      expect(t.sent()[1]!.match(/<b>\w+\. /g)).toHaveLength(2);
    });
  });
});
