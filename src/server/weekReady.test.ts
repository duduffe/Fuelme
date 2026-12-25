import { describe, expect, it } from "vitest";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS } from "@/domain/types";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { setSetting } from "./db/settings";
import { setWorkMode } from "./services/day";
import { getWeek, startManualWeek } from "./services/menu";
import { listRecipes } from "./services/recipes";
import { putRescue } from "./services/repair";
import { loadSurpriseNote } from "./surpriseNote";
import type { OutgoingMessage } from "./telegram/format";
import type { Notifier } from "./telegram/notifier";
import { createVacation } from "./vacations";
import { keepWeekReady, runWeek } from "./weekReady";

const FRIDAY = "2027-01-01";
const NEXT = "2027-01-04";
const at = (date: IsoDate, time: string): LocalNow => ({ date, time });
function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "seed_recipes.json");
  const outbox: { chatId: string; msg: OutgoingMessage }[] = [];
  const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chatId, msg) => void outbox.push({ chatId, msg }) } };
  return { db: h.db, outbox, notifier };
}
const ids = (db: ReturnType<typeof setup>["db"], week: IsoDate) => Object.values(getWeek(db, week)?.menu ?? {}).flatMap((d) => MEAL_SLOTS.map((s) => d[s].recipeId));

describe("le menu de la semaine suivante se fait tout seul le vendredi à 18 h", () => {
  it("rien avant 18 h ; ensuite une seule fois, sans message, et un plat déjà choisi à la main reste", async () => {
    const { db, outbox, notifier } = setup();
    const chosen = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    expect(keepWeekReady(db, at(FRIDAY, "17:59"))).toEqual([]);
    expect(getWeek(db, NEXT)).toBeNull();
    startManualWeek(db, NEXT, at(FRIDAY, "12:00"));
    putRescue(db, "2027-01-06", "diner", chosen.id, at(FRIDAY, "12:00"));
    await runWeek(db, notifier, at(FRIDAY, "18:02"));
    const first = ids(db, NEXT);
    expect(first).toHaveLength(28);
    expect(first).not.toContain(null);
    expect(getWeek(db, NEXT)!.menu["2027-01-06"]!.diner.recipeId).toBe(chosen.id);
    await runWeek(db, notifier, at(FRIDAY, "18:32"));
    await runWeek(db, notifier, at("2027-01-02", "10:02"));
    expect(ids(db, NEXT)).toEqual(first);
    expect(outbox).toEqual([]);
  });

  it("serveur arrêté le vendredi : le menu se fait au redémarrage, jusqu'au dimanche ; semaine de vacances : rien", () => {
    const { db } = setup();
    expect("weeks" in createVacation(db, NEXT, addDays(NEXT, 6), at(FRIDAY, "10:00"))).toBe(true);
    keepWeekReady(db, at("2027-01-03", "09:00"));
    expect(getWeek(db, NEXT)).toBeNull();
    setSetting(db, "vacations", []);
    keepWeekReady(db, at("2027-01-03", "15:00"));
    expect(ids(db, NEXT)).not.toContain(null);
  });

  it("vacances écourtées : au retour, la semaine n'avait pas de menu, il se fait", () => {
    const { db } = setup();
    setSetting(db, "vacations", [{ id: "v", from: NEXT, to: addDays(NEXT, 1) }]);
    keepWeekReady(db, at(addDays(NEXT, 1), "20:00"));
    expect(getWeek(db, NEXT)).toBeNull();
    keepWeekReady(db, at("2027-01-06", "07:02"));
    const { menu } = getWeek(db, NEXT)!;
    expect(MEAL_SLOTS.map((s) => menu["2027-01-05"]![s].recipeId)).toEqual([null, null, null, null]);
    for (const k of [2, 3, 4, 5, 6]) expect(MEAL_SLOTS.map((s) => menu[addDays(NEXT, k)]![s].recipeId)).not.toContain(null);
  });

  it("un repas d'aujourd'hui change : un seul message, avec la raison, et la note sur l'accueil ; demain se lira demain", async () => {
    const { db, outbox, notifier } = setup();
    keepWeekReady(db, at(FRIDAY, "18:02"));
    // Mercredi, à la maison d'habitude : un déjeuner à cuisiner sur place ne s'emporte pas.
    const fresh = listRecipes(db).find((r) => !r.is_sos && r.batch_cooking === false && r.slots.includes("dejeuner") && !r.ingredients.some((i) => i.base) && r.egg_status !== "athlete_seule")!;
    putRescue(db, "2027-01-06", "dejeuner", fresh.id, at(NEXT, "08:00"));
    setWorkMode(db, "2027-01-06", "office");
    expect((await runWeek(db, notifier, at("2027-01-05", "09:02"))).map((r) => `${r.date} ${r.slot}`)).toContain("2027-01-06 dejeuner");
    expect(outbox).toEqual([]);
    putRescue(db, "2027-01-06", "dejeuner", fresh.id, at("2027-01-06", "06:00"));
    await runWeek(db, notifier, at("2027-01-06", "07:02"));
    expect(outbox.map((o) => o.chatId)).toEqual(["1"]);
    expect(outbox[0]!.msg.text).toMatch(/^<b>Changement pour ce midi<\/b>\n« .+ » à la place de « .+ »\.\n« .+ » n'est pas prêt à emporter\./);
    expect(loadSurpriseNote(db, at("2027-01-06", "07:10"))?.title).toBe("Changement pour ce midi");
    await runWeek(db, notifier, at("2027-01-06", "07:32"));
    expect(outbox).toHaveLength(1);
  });
});
