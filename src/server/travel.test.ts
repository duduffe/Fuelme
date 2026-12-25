import { describe, expect, it, vi } from "vitest";
import { addTestCatalog } from "./test-catalog.test-utils";
import { syncAthleteCalendar } from "./athleteCalendar";
import { openDb, runMigrations } from "./db/client";
import { dayOverrides } from "./db/schema";
import { loadSeedIfEmpty } from "./db/seed";
import { loadPresence } from "./partner";
import { loadDayPlan, officeDayInfo } from "./plan";
import { setOfficeDay, setWorkMode } from "./services/day";
import { generateWeek, liveWeek, menuDays } from "./services/menu";
import { loadContext } from "./telegram/context";
import { loadSteps } from "./services/steps";
import { conjointMessage } from "./telegram/messages";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  addTestCatalog(h.db);
  return h.db;
};
const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };

describe("mode Déplacement (SQLite)", () => {
  it("bascule manuelle Bureau → Télétravail → Déplacement, et ancienne bascule booléenne toujours lue", () => {
    const db = fresh();
    setWorkMode(db, "2026-12-08", "travel");
    expect(officeDayInfo(db, "2026-12-08")).toMatchObject({ mode: "travel", office: false, travel: true, source: "manuel" });
    setOfficeDay(db, "2026-12-08", false);
    expect(officeDayInfo(db, "2026-12-08").mode).toBe("remote");
    db.insert(dayOverrides).values({ date: "2026-12-09", isOfficeDay: false }).run();
    expect(officeDayInfo(db, "2026-12-09")).toMatchObject({ mode: "remote", source: "manuel" });
    setWorkMode(db, "2026-12-08", null);
    expect(officeDayInfo(db, "2026-12-08")).toMatchObject({ mode: "office", source: "defaut" });
  });

  it("détecté dans l'agenda Athlète", async () => {
    const db = fresh();
    const feed = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:t", "DTSTART;VALUE=DATE:20261208", "DTEND;VALUE=DATE:20261210", "SUMMARY:Déplacement Paris", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    await syncAthleteCalendar(db, "https://cal/x.ics", "2026-12-07", "Europe/Paris", vi.fn(async () => new Response(feed)) as unknown as typeof fetch);
    expect(officeDayInfo(db, "2026-12-08").mode).toBe("travel");
    expect(officeDayInfo(db, "2026-12-09").mode).toBe("travel");
    expect(officeDayInfo(db, "2026-12-10").mode).toBe("office");
  });

  it("événement minuté sur plusieurs jours (« Déplacement Client X », mer. 06:00 → jeu. 20:40) : chaque jour couvert", async () => {
    const db = fresh();
    const feed = [
      "BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:dc", "DTSTART;TZID=Europe/Paris:20261209T060000", "DTEND;TZID=Europe/Paris:20261210T204000",
      "SUMMARY:Déplacement Client X", "LOCATION:Paris", "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    await syncAthleteCalendar(db, "https://cal/x.ics", "2026-12-07", "Europe/Paris", vi.fn(async () => new Response(feed)) as unknown as typeof fetch);
    expect(officeDayInfo(db, "2026-12-08").mode).toBe("office");
    expect(officeDayInfo(db, "2026-12-09")).toMatchObject({ mode: "travel", source: "agenda", reason: "« Déplacement Client X »" });
    expect(officeDayInfo(db, "2026-12-10").mode).toBe("travel");
    expect(officeDayInfo(db, "2026-12-11").mode).toBe("office");
  });

  it("menu : dîner familial seul, verrou actif ; courses sans féculents Lego Athlète ce jour-là", () => {
    const db = fresh();
    setWorkMode(db, "2026-12-08", "travel");
    const day = menuDays(db, WEEK, NOW).find((d) => d.date === "2026-12-08")!;
    expect(day).toMatchObject({ travel: true, isOffice: false });
    expect(loadPresence(db, "2026-12-08").diner.present).toBe(true);
    const week = generateWeek(db, WEEK, NOW);
    expect(week.menu["2026-12-08"]!.dejeuner.recipeId).toBeNull();
    expect(week.menu["2026-12-08"]!.diner.recipeId).not.toBeNull();
    const rizWith = (db2: typeof db) =>
      liveWeek(db2, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items).filter((i) => i.name.includes("pour une personne")).reduce((s, i) => s + i.quantity, 0);
    const before = rizWith(db);
    setWorkMode(db, "2026-12-09", "travel");
    expect(rizWith(db)).toBeLessThan(before);
  });

  it("carte Conjoint ; consignes du déplacement et de sa veille", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    setWorkMode(db, "2026-12-09", "travel");
    const travelDay = loadContext(db, "2026-12-09", { date: "2026-12-09", time: "06:15" });
    expect(travelDay.card.athleteAway).toBe("deplacement");
    expect(conjointMessage(travelDay.card, "2026-12-09").text).toContain("En déplacement ce soir : rien à préparer");
    const text = (date: string) => loadSteps(db, date, { date, time: "06:15" }).steps;
    const away = JSON.stringify(text("2026-12-09"));
    expect(away).toContain("Emporte ton shaker, de la Clear Whey");
    expect(away).toContain("mange les protéines d'abord, puis les légumes, puis les féculents");
    // Veille du déplacement : pas de boîte ; veille d'un jour de Bureau : la boîte, pesée.
    expect(JSON.stringify(text("2026-12-08").at(-1))).not.toContain("Boîte du déjeuner");
    expect(JSON.stringify(text("2026-12-09").at(-1))).toMatch(/Boîte du déjeuner : .*, avec \d+ g de |aucun plat prévu/);
    expect(loadDayPlan(db, "2026-12-10", NOW).isTravelDay).toBe(false);
  });

  it("relecture : un ancien déjeuner « Sans conjoint » sur un jour basculé en Déplacement est ignoré partout (pas d'alerte bloquée)", async () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const { weeklyMenus } = await import("./db/schema");
    const { getWeek, allergyConflicts, recipesForDate } = await import("./services/menu");
    const { listRecipes } = await import("./services/recipes");
    const muffins = listRecipes(db).find((r) => r.slug === "muffins-sales-jambon-brocoli")!;
    const w = getWeek(db, WEEK)!;
    w.menu["2026-12-08"]!.dejeuner = { recipeId: muffins.id, relaxed: [] };
    db.update(weeklyMenus).set({ meals: w.menu }).run();
    setWorkMode(db, "2026-12-08", "travel");
    expect(recipesForDate(db, "2026-12-08").dejeuner).toBeUndefined();
    expect(allergyConflicts(db, "2026-12-08")).toEqual([]);
  });

  it("relecture : la carte Conjoint change d'empreinte quand l'Athlète part en déplacement", async () => {
    const db = fresh();
    const { dinnerSignature } = await import("@/domain/dayPlan");
    const before = dinnerSignature(loadDayPlan(db, "2026-12-08", NOW));
    setWorkMode(db, "2026-12-08", "travel");
    expect(dinnerSignature(loadDayPlan(db, "2026-12-08", NOW))).not.toBe(before);
  });

  it("mercredi en Déplacement : déjeuner familial des enfants planifié (sans part Athlète, verrou actif) ; jamais côté Athlète", async () => {
    const db = fresh();
    const { recipesForDate, athleteRecipesForDate } = await import("./services/menu");
    setWorkMode(db, "2026-12-09", "travel"); // mercredi : enfants à la maison
    setWorkMode(db, "2026-12-10", "travel"); // jeudi
    const days = menuDays(db, WEEK, NOW);
    expect(days.find((d) => d.date === "2026-12-09")).toMatchObject({ travel: true, familyLunch: true });
    expect(loadPresence(db, "2026-12-09").dejeuner.present).toBe(true);
    const week = generateWeek(db, WEEK, NOW);
    expect(week.menu["2026-12-09"]!.dejeuner.recipeId).not.toBeNull();
    expect(week.menu["2026-12-10"]!.dejeuner.recipeId).toBeNull();
    expect(recipesForDate(db, "2026-12-09").dejeuner).toBeDefined();
    expect(athleteRecipesForDate(db, "2026-12-09")).toEqual({});
  });

  it("relecture : déjeuner familial avec œufs pendant un déplacement → Conjoint prévenu tout de suite", async () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const { weeklyMenus } = await import("./db/schema");
    const { getWeek } = await import("./services/menu");
    const { saveRecipe, listRecipes } = await import("./services/recipes");
    const { alertAllergyIfNeeded } = await import("./telegram/runner");
    saveRecipe(db, {
      slug: "quiche-dej", title: "Quiche lorraine", slots: ["dejeuner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "jambon",
      office_friendly: true, egg_status: "athlete_seule", appliance: "four_180", oven_temp_c: 180, prep_active_min: 15, temps_cuisson_autonome_min: 35,
      ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 12 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    const q = listRecipes(db).find((r) => r.slug === "quiche-dej")!;
    const w = getWeek(db, WEEK)!;
    w.menu["2026-12-09"]!.dejeuner = { recipeId: q.id, relaxed: [] }; // mercredi, au Bureau : légal
    db.update(weeklyMenus).set({ meals: w.menu }).run();
    setWorkMode(db, "2026-12-09", "travel");
    const outbox: { chatId: string; msg: { text: string } }[] = [];
    const notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId: string, msg: { text: string }) => void outbox.push({ chatId, msg }) } };
    // Le plat change tout seul, et le Conjoint, seul avec les enfants, est prévenu tout de suite.
    await alertAllergyIfNeeded(db, notifier, { date: "2026-12-09", time: "08:00" });
    expect(getWeek(db, WEEK)!.menu["2026-12-09"]!.dejeuner.recipeId).not.toBe(q.id);
    expect(outbox.map((o) => o.chatId)).toEqual(["2"]);
    expect(outbox[0]!.msg.text).toContain("« Quiche lorraine », qui contient des œufs");
  });
});
