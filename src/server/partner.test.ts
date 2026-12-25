import { describe, expect, it, vi } from "vitest";
import { addTestCatalog } from "./test-catalog.test-utils";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { getSetting } from "./db/settings";
import { makeToLocal, loadPresence, setPartnerOverride, syncPartnerCalendar } from "./partner";
import { setOfficeDay } from "./services/day";
import { allergyConflicts, generateWeek, getWeek, oilAdviceFor, recipesForDate } from "./services/menu";
import { listRecipes, saveRecipe } from "./services/recipes";
import { putRescue } from "./services/repair";
import { recipes } from "./db/schema";
import { eq } from "drizzle-orm";
import { loadDayPlan } from "./plan";
import type { Notifier } from "./telegram/notifier";
import type { OutgoingMessage } from "./telegram/format";
import { alertAllergyIfNeeded, runNotifications } from "./telegram/runner";

const TZ = "Europe/Paris";
const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  addTestCatalog(h.db);
  return h.db;
};
const icsFeed = (...events: string[]) =>
  ["BEGIN:VCALENDAR", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.split("\n"), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const fakeFetch = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe("conversion des fuseaux iCal", () => {
  const toLocal = makeToLocal(TZ);
  it("UTC, autre fuseau, heure d'été", () => {
    expect(toLocal({ y: 2026, m: 12, d: 1, h: 18, mi: 30, kind: "utc", tzid: null })).toEqual({ date: "2026-12-01", time: "19:30" });
    expect(toLocal({ y: 2026, m: 12, d: 1, h: 13, mi: 0, kind: "zoned", tzid: "America/New_York" })).toEqual({ date: "2026-12-01", time: "19:00" });
    expect(toLocal({ y: 2026, m: 7, d: 1, h: 18, mi: 0, kind: "utc", tzid: null })).toEqual({ date: "2026-07-01", time: "20:00" });
    expect(toLocal({ y: 2026, m: 12, d: 1, h: 0, mi: 0, kind: "date", tzid: null })).toEqual({ date: "2026-12-01", time: null });
  });
});

describe("synchro de l'agenda du conjoint", () => {
  it("absences détectées par mots-clés → présence au dîner / déjeuner", async () => {
    const db = fresh();
    const feed = icsFeed(
      "UID:a\nDTSTART;TZID=Europe/Paris:20261208T190000\nDTEND;TZID=Europe/Paris:20261208T230000\nSUMMARY:Soirée rugby",
      "UID:b\nDTSTART;VALUE=DATE:20261212\nDTEND;VALUE=DATE:20261213\nSUMMARY:Déplacement Lyon",
    );
    expect(await syncPartnerCalendar(db, "https://cal/secret.ics", "2026-12-07", TZ, fakeFetch(feed))).toMatchObject({ ok: true });
    expect(loadPresence(db, "2026-12-08").diner).toMatchObject({ present: false, source: "agenda" });
    expect(loadPresence(db, "2026-12-09").diner).toMatchObject({ present: true, source: "defaut" });
    expect(loadPresence(db, "2026-12-12").dejeuner).toMatchObject({ present: false, source: "agenda" });
  });

  it("erreur : statut enregistré, URL secrète jamais dans le message", async () => {
    const db = fresh();
    const failing = vi.fn(async () => { throw new Error("fetch failed for https://calendar.google.com/secret/abc.ics"); }) as unknown as typeof fetch;
    const s = await syncPartnerCalendar(db, "https://calendar.google.com/secret/abc.ics", "2026-12-07", TZ, failing);
    expect(s?.ok).toBe(false);
    expect(s?.message).not.toContain("secret");
    expect(getSetting(db, "partner_sync_status")?.message).toContain("[lien iCal]");
    expect((await syncPartnerCalendar(db, "https://x", "2026-12-07", TZ, fakeFetch("<html>")))?.message).toMatch(/pas un flux iCal/);
  });

  it("bascule manuelle prioritaire sur l'agenda ; Bureau → déjeuner sans conjoint", () => {
    const db = fresh();
    setOfficeDay(db, "2026-12-08", true);
    expect(loadPresence(db, "2026-12-08").dejeuner).toMatchObject({ present: false, source: "bureau" });
    setPartnerOverride(db, "2026-12-08", "diner", false);
    expect(loadPresence(db, "2026-12-08").diner).toMatchObject({ present: false, source: "manuel" });
    setPartnerOverride(db, "2026-12-08", "diner", null);
    expect(loadPresence(db, "2026-12-08").diner).toMatchObject({ present: true, source: "defaut" });
  });
});

const OMELETTE = {
  slug: "omelette-herbes", title: "Omelette aux herbes", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "oeuf",
  egg_status: "athlete_seule", appliance: "poele_fonte", prep_active_min: 10, temps_cuisson_autonome_min: 0, batch_cooking: false,
  ingredients: [{ name: "œufs", quantity: 8, unit: "piece", store: "gms", scope: "famille" }],
  lego: { starch_options: ["pomme_de_terre"], instructions: "" }, macros_athlete: { protein_g: 36, carbs_g: 2, fat_g: 20 },
};

describe("menu, allergie et Marge Huile Crue", () => {
  it("dîners partagés : jamais l'omelette ; dîner sans conjoint : autorisée", () => {
    const db = fresh();
    expect(saveRecipe(db, OMELETTE)).toMatchObject({ ok: true });
    setPartnerOverride(db, "2026-12-09", "diner", false);
    for (let i = 0; i < 3; i++) {
      const week = generateWeek(db, WEEK, NOW);
      const omelette = listRecipes(db).find((r) => r.slug === "omelette-herbes")!.id;
      for (const [date, d] of Object.entries(week.menu)) if (date !== "2026-12-09") expect(d.diner.recipeId).not.toBe(omelette);
    }
  });

  it("un dîner « contient des œufs » devient partagé : l'appli change le plat toute seule, et le conjoint ne voit que le bon", async () => {
    const db = fresh();
    saveRecipe(db, OMELETTE);
    const omelette = listRecipes(db).find((r) => r.slug === "omelette-herbes")!;
    setPartnerOverride(db, "2026-12-08", "diner", false);
    generateWeek(db, WEEK, NOW);
    putRescue(db, "2026-12-08", "diner", omelette.id, NOW);
    const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
    const at = (time: string) => ({ date: "2026-12-08", time });
    await runNotifications(db, notifier, at("17:30"));
    outbox.length = 0;
    setPartnerOverride(db, "2026-12-08", "diner", true);
    expect(await alertAllergyIfNeeded(db, notifier, at("17:40"))).toBe(false);
    expect(allergyConflicts(db, "2026-12-08")).toEqual([]);
    expect(outbox.map((o) => o.chatId)).toEqual(["1", "2"]);
    expect(outbox[0]!.msg.text).toMatch(/^<b>Changement pour ce soir<\/b>\n« .+ » à la place de « Omelette aux herbes »\.\n« Omelette aux herbes » contient des œufs, et ton conjoint mange avec toi\.$/);
    expect(outbox[1]!.msg.text).toContain("Dîner modifié");
    expect(outbox[1]!.msg.text).not.toMatch(/omelette|allergie/i);
    outbox.length = 0;
    await runNotifications(db, notifier, at("17:41"));
    expect(outbox.filter((o) => o.chatId === "2")).toEqual([]);
  });

  it("aucun autre plat possible : conflit signalé, alerte Telegram unique après 17h30", async () => {
    const db = fresh();
    db.delete(recipes).where(eq(recipes.isSos, true)).run();
    saveRecipe(db, OMELETTE);
    const omelette = listRecipes(db).find((r) => r.slug === "omelette-herbes")!;
    // Mardi 8 : conjoint absent (soirée) → l'omelette peut être planifiée.
    setPartnerOverride(db, "2026-12-08", "diner", false);
    generateWeek(db, WEEK, NOW);
    const { weeklyMenus } = await import("./db/schema");
    const w = getWeek(db, WEEK)!;
    w.menu["2026-12-08"]!.diner = { recipeId: omelette.id, relaxed: [] };
    db.update(weeklyMenus).set({ meals: w.menu }).run();
    expect(allergyConflicts(db, "2026-12-08")).toEqual([]);
    // La soirée est annulée : il dîne finalement à la maison.
    setPartnerOverride(db, "2026-12-08", "diner", true);
    expect(allergyConflicts(db, "2026-12-08").map((c) => [c.slot, c.recipe.slug])).toEqual([["diner", "omelette-herbes"]]);

    const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
    const at = (time: string) => ({ date: "2026-12-08", time });
    expect(await alertAllergyIfNeeded(db, notifier, at("16:00"))).toBe(false); // Conjoint : pas avant la carte…
    expect(outbox.map((o) => o.chatId)).toEqual(["1"]); // …mais l'Athlète est prévenue tout de suite
    outbox.length = 0;
    await runNotifications(db, notifier, at("17:30"));
    expect(outbox.filter((o) => o.chatId === "2").map((o) => o.msg.text)).toEqual([expect.stringContaining("ALLERGIE ŒUFS")]); // pas de doublon
    expect(await alertAllergyIfNeeded(db, notifier, at("17:31"))).toBe(false);

    // Il repart, puis revient finalement après l'envoi de la carte : nouvelle alerte, une seule fois.
    setPartnerOverride(db, "2026-12-08", "diner", false);
    await runNotifications(db, notifier, at("18:00"));
    outbox.length = 0;
    setPartnerOverride(db, "2026-12-08", "diner", true);
    expect(await alertAllergyIfNeeded(db, notifier, at("18:30"))).toBe(true);
    expect(outbox.map((o) => o.chatId)).toEqual(["1", "2"]);
    expect(outbox[0]!.msg.keyboard?.inline_keyboard[0]?.[0]?.callback_data).toBe("swap:2026-12-08:diner");
    expect(await alertAllergyIfNeeded(db, notifier, at("18:31"))).toBe(false); // une seule fois
  });

  it("menuDays transmet les créneaux allégés : jamais de plat > 12 g sur un dîner J-1 allégé", async () => {
    const db = fresh();
    const { workouts } = await import("./db/schema");
    db.insert(workouts).values({ eventId: "big", date: "2026-12-10", startTime: "07:00", title: "Sortie longue", discipline: "ride", durationMin: 200, tssPlanned: 170 }).run();
    expect(loadDayPlan(db, "2026-12-09", NOW).intakes.find((i) => i.kind === "diner")?.lowFat).toBe(true);
    const week = generateWeek(db, WEEK, NOW);
    const id = week.menu["2026-12-09"]!.diner.recipeId;
    if (id !== null) expect(listRecipes(db).find((r) => r.id === id)!.macros_athlete.fat_g).toBeLessThanOrEqual(12);
  });

  it("Marge Huile Crue à partir des plats du jour", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const plan = loadDayPlan(db, "2026-12-08", NOW);
    const fat = Object.values(recipesForDate(db, "2026-12-08")).reduce((s, r) => s + r!.macros_athlete.fat_g, 0);
    expect(oilAdviceFor(db, "2026-12-08", plan)).toMatchObject({ sumFatG: fat, marginG: (plan.targets.fatG[0] + plan.targets.fatG[1]) / 2 - fat });
    expect(oilAdviceFor(db, "2026-12-20", plan)).toBeNull();
  });
});

describe("relecture jalon 5 : agenda périmé", () => {
  it("synchro en échec ou de plus de 6 h : les absences ne sont plus appliquées (verrou allergie actif)", async () => {
    const db = fresh();
    const feed = icsFeed("UID:a\nDTSTART;TZID=Europe/Paris:20261208T190000\nDTEND;TZID=Europe/Paris:20261208T230000\nSUMMARY:Soirée rugby");
    await syncPartnerCalendar(db, "https://cal/x.ics", "2026-12-07", TZ, fakeFetch(feed));
    expect(loadPresence(db, "2026-12-08").diner.present).toBe(false);
    await syncPartnerCalendar(db, "https://cal/x.ics", "2026-12-07", TZ, fakeFetch("", 404));
    expect(loadPresence(db, "2026-12-08").diner).toMatchObject({ present: true, source: "defaut" });
    const { setSetting } = await import("./db/settings");
    setSetting(db, "partner_sync_status", { at: new Date(Date.now() - 7 * 3_600_000).toISOString(), ok: true, message: "ok" });
    expect(loadPresence(db, "2026-12-08").diner.present).toBe(true);
  });
});

describe("carte Conjoint : avertissement œufs en lecture seule", () => {
  it("dîner « contient des œufs » car absent : la carte le signale, en lecture seule (aucun bouton) ; sans chat Conjoint, l'Athlète est quand même alertée", async () => {
    const db = fresh();
    saveRecipe(db, OMELETTE);
    const omelette = listRecipes(db).find((r) => r.slug === "omelette-herbes")!;
    setPartnerOverride(db, "2026-12-08", "diner", false);
    generateWeek(db, WEEK, NOW);
    const { weeklyMenus } = await import("./db/schema");
    const w = getWeek(db, WEEK)!;
    w.menu["2026-12-08"]!.diner = { recipeId: omelette.id, relaxed: [] };
    db.update(weeklyMenus).set({ meals: w.menu }).run();

    const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
    await runNotifications(db, notifier, { date: "2026-12-08", time: "17:30" });
    const card = outbox.find((o) => o.chatId === "2")!.msg;
    expect(card.text).toContain("Plat contenant des œufs (prévu car tu es noté absent) : ne pas en manger");
    expect(card.keyboard).toBeUndefined();

    const athleteOnly: Notifier = { chatIds: { athlete: "1" }, transport: notifier.transport };
    outbox.length = 0;
    setPartnerOverride(db, "2026-12-08", "diner", true);
    await alertAllergyIfNeeded(db, athleteOnly, { date: "2026-12-08", time: "18:00" });
    expect(outbox.map((o) => o.chatId)).toEqual(["1"]);
  });
});

describe("migration 0003 : plus d'exception « cuit à cœur »", () => {
  it("une ancienne recette « cuit_a_coeur_four » devient « athlete_seule »", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    h.sqlite.prepare("insert into recipes (slug, title, slots_json, allowed_colors_json, office_friendly, eaten_cold, is_sos, protein_main, egg_status, appliance, prep_active_min, temps_cuisson_autonome_min, extra_tasks_json, batch_cooking, servings_famille, yield_athlete_meals, ingredients_json, lego_json, crudites, macros_athlete_json, steps_md) values ('quiche', 'Quiche', '[\"diner\"]', '[\"vert\"]', 0, 0, 0, 'jambon', 'cuit_a_coeur_four', 'four_180', 10, 40, '[]', 1, 4, 1, '[]', '{}', 0, '{}', '')").run();
    const file = readdirSync("./drizzle").find((f) => f.startsWith("0003_"))!;
    h.sqlite.exec(readFileSync(`./drizzle/${file}`, "utf8"));
    expect(h.sqlite.prepare("select egg_status from recipes where slug = 'quiche'").pluck().get()).toBe("athlete_seule");
  });
});

describe("agenda retiré de .env", () => {
  it("clearPartnerCalendar efface événements et statut sans erreur (démarrage sans PARTNER_ICAL_URL)", async () => {
    const { clearPartnerCalendar } = await import("./partner");
    const db = fresh();
    clearPartnerCalendar(db); // base neuve
    const feed = icsFeed("UID:a\nDTSTART;TZID=Europe/Paris:20261208T190000\nDTEND;TZID=Europe/Paris:20261208T230000\nSUMMARY:Soirée rugby");
    await syncPartnerCalendar(db, "https://cal/x.ics", "2026-12-07", TZ, fakeFetch(feed));
    clearPartnerCalendar(db);
    expect(getSetting(db, "partner_sync_status")).toBeNull();
    expect(loadPresence(db, "2026-12-08").diner.present).toBe(true);
  });
});
