import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { getSetting } from "../db/settings";
import type { Notifier } from "../telegram/notifier";
import { fireDueCookTimers, startCookTimer, stopCookTimer } from "./cookTimers";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};

describe("minuteurs de cuisine (Telegram)", () => {
  it("message à l'Athlète seule à l'heure de fin, une seule fois ; arrêté = rien", async () => {
    const db = fresh();
    const sent: [string, string][] = [];
    const notifier: Notifier = { chatIds: { athlete: "1", conjoint: "2" }, transport: { send: async (chat, m) => void sent.push([chat, m.text]) } };
    startCookTimer(db, { key: "10:3:20", label: "Bolognaise — étape 3 (20 min) : Coulis <100 °C>", endsAt: 1_200_000 });
    startCookTimer(db, { key: "10:1:5", label: "à arrêter", endsAt: 300_000 });
    stopCookTimer(db, "10:1:5");
    expect(await fireDueCookTimers(db, notifier, 1_199_000)).toEqual([]);
    expect(await fireDueCookTimers(db, notifier, 1_200_500)).toEqual(["10:3:20"]);
    expect(await fireDueCookTimers(db, notifier, 1_260_000)).toEqual([]);
    expect(sent).toEqual([["1", "⏱ <b>C'est prêt !</b>\nBolognaise — étape 3 (20 min) : Coulis &lt;100 °C&gt;"]]);
    expect(getSetting(db, "cook_timers")).toEqual([]);
  });
});
