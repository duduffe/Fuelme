import { describe, expect, it } from "vitest";
import { afterShopping, batchSlots, needsBatch, rawNames, thawing, toCheck, toFreezeUntil, waitsForBatch, type RawStock } from "./batchMove";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import type { IsoDate } from "./time";
import type { Workout } from "./types";

const WEEK = "2027-01-04";
const SUNDAY = "2027-01-03";
const dish = (over: object = {}) => ({ batch_cooking: true, sos_kind: null, ingredients: [], ...over }) as Parameters<typeof needsBatch>[0];
const raw = (over: Partial<RawStock> = {}): RawStock => ({ names: ["filets de poulet", "dinde hachée"], boughtOn: "2027-01-02", frozen: [], thawedFor: null, ...over });

describe("les repas qui comptent sur le batch", () => {
  it("un plat cuit d'avance ou fait avec une base ; ni une cuisson du jour, ni un secours", () => {
    expect(needsBatch(dish())).toBe(true);
    expect(needsBatch(dish({ batch_cooking: false, ingredients: [{ base: "base-poulet-roti-nature" }] }))).toBe(true);
    expect(needsBatch(dish({ batch_cooking: false, ingredients: [{ name: "crevettes" }] }))).toBe(false);
    expect(needsBatch(dish({ sos_kind: "placard_5min" }))).toBe(false);
  });
  it("jusqu'au soir du batch compris ; le lendemain, il est fait", () => {
    const move = { date: "2027-01-05" };
    expect(["2027-01-04", "2027-01-05", "2027-01-06"].map((d) => waitsForBatch(move, dish(), d))).toEqual([true, true, false]);
    expect(waitsForBatch(null, dish(), "2027-01-04")).toBe(false);
    expect(waitsForBatch(move, dish({ batch_cooking: false }), "2027-01-04")).toBe(false);
  });
});

describe("viande crue en attendant le batch", () => {
  it("achetée samedi : la viande tient jusqu'à mardi, la hachée jusqu'à dimanche ; au-delà, elle se congèle", () => {
    expect(toFreezeUntil(raw(), SUNDAY, SUNDAY)).toEqual([]);
    expect(toFreezeUntil(raw(), "2027-01-05", SUNDAY)).toEqual(["dinde hachée"]);
    expect(toFreezeUntil(raw(), "2027-01-06", SUNDAY)).toEqual(["filets de poulet", "dinde hachée"]);
  });
  it("restée crue plus de trois jours, c'est trop tard ; déjà congelée, elle attend", () => {
    expect(toFreezeUntil(raw(), "2027-01-06", "2027-01-06")).toBeNull();
    const frozen = [{ name: "filets de poulet", on: SUNDAY }, { name: "dinde hachée", on: SUNDAY }];
    expect(toFreezeUntil(raw({ frozen }), "2027-01-07", "2027-01-06")).toEqual([]);
    // Ressortie pour mardi : mercredi au plus tard.
    expect(toFreezeUntil(raw({ frozen, thawedFor: "2027-01-05" }), "2027-01-06", "2027-01-05")).toEqual([]);
    expect(toFreezeUntil(raw({ frozen, thawedFor: "2027-01-05" }), "2027-01-07", "2027-01-05")).toBeNull();
  });
  it("hachée achetée l'avant-veille : la date du paquet se regarde d'abord", () => {
    expect(toCheck(raw(), SUNDAY)).toEqual([]);
    expect(toCheck(raw({ names: ["steak haché 5 %", "bœuf haché 5 % MG", "rumsteck"] }), WEEK)).toEqual(["steak haché 5 %", "bœuf haché 5 % MG"]);
    expect(toCheck(raw({ frozen: [{ name: "dinde hachée", on: SUNDAY }] }), WEEK)).toEqual([]);
  });
  it("congelée deux jours avant ou plus : au frigo la veille ; la veille seulement : au micro-ondes", () => {
    const frozen = [{ name: "filets de poulet", on: SUNDAY }, { name: "dinde hachée", on: WEEK }];
    expect(thawing({ date: "2027-01-05", frozen })).toEqual({ fridge: ["filets de poulet"], microwave: ["dinde hachée"] });
  });
  it("viande et poisson crus d'une liste, chacun une fois", () => {
    expect(rawNames([{ name: "filets de poulet" }, { name: "courgettes" }, { name: "filets de poulet" }, { name: "jambon blanc" }])).toEqual(["filets de poulet"]);
  });
});

describe("les autres moments du batch", () => {
  const plan = (date: IsoDate, office = false, sessions: Partial<Workout>[] = []) =>
    computeDayPlan(planInput({
      date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false },
      workouts: { yesterday: [], today: sessions.map((s) => wo({ discipline: "run", durationMin: 60, ...s, date })), tomorrow: [] },
    }));
  const WEEKDAYS = [plan(SUNDAY), plan(WEEK, true), plan("2027-01-05", true), plan("2027-01-06"), plan("2027-01-07", true), plan("2027-01-08")];
  const slots = (over: Partial<Parameters<typeof batchSlots>[0]> = {}) =>
    batchSlots({ week: WEEK, plans: WEEKDAYS.slice(0, 3), min: 150, from: { date: SUNDAY, time: "15:00" }, homeAt: "19:10", planned: { date: SUNDAY, time: "14:30" }, raw: raw(), ...over })
      .map((s) => `${s.date.slice(8)} ${s.time}`);

  it("dimanche, puis le soir en rentrant du bureau", () => {
    expect(slots()).toEqual(["03 17:00", "04 19:10", "05 19:10"]);
    expect(slots({ from: { date: SUNDAY, time: "09:00" } })).toEqual(["03 10:00", "03 17:00", "04 19:10", "05 19:10"]);
    // Un soir à la maison, il commence plus tôt ; vendredi, il n'y a plus assez de repas à cuisiner.
    const frozen = [{ name: "filets de poulet", on: SUNDAY }, { name: "dinde hachée", on: SUNDAY }];
    expect(slots({ plans: WEEKDAYS.slice(3), from: { date: "2027-01-05", time: "21:00" }, raw: raw({ frozen }) })).toEqual(["06 17:30", "07 19:10"]);
  });
  it("ces heures-là passées : tout de suite, ou après le dîner s'il est presque l'heure ; trop tard, un autre soir", () => {
    const at = (time: string) => slots({ from: { date: SUNDAY, time } })[0];
    expect(at("17:32")).toBe("03 17:35");
    expect(at("18:50")).toBe("03 20:00");
    expect(at("19:40")).toBe("03 20:00");
    expect(at("20:40")).toBe("04 19:10");
  });
  it("ni sur une séance, ni un jour de déplacement, ni au moment déjà prévu, ni trop tard pour la viande", () => {
    expect(slots({ plans: [plan(SUNDAY, false, [{ startTime: "18:00" }]), plan(WEEK, true)] })).toEqual(["04 19:10"]);
    expect(slots({ planned: { date: WEEK, time: "19:10" } })).toEqual(["03 17:00", "05 19:10"]);
    expect(slots({ plans: [{ ...plan(WEEK, true), isTravelDay: true }, plan("2027-01-05", true)] })).toEqual(["05 19:10"]);
    expect(slots({ plans: WEEKDAYS.slice(3), from: { date: "2027-01-06", time: "08:00" } })).toEqual([]);
  });
  it("courses pas faites : le week-end, il attend leur retour ; en semaine, elles prennent la soirée", () => {
    expect(afterShopping({ date: SUNDAY, time: "09:00" })).toEqual({ date: SUNDAY, time: "10:15" });
    expect(afterShopping({ date: "2027-01-02", time: "19:00" })).toEqual({ date: SUNDAY, time: "11:15" });
    // Dimanche après-midi, les magasins sont fermés.
    expect(afterShopping({ date: SUNDAY, time: "14:00" })).toEqual({ date: WEEK, time: "23:59" });
    expect(afterShopping({ date: SUNDAY, time: "20:00" })).toEqual({ date: WEEK, time: "23:59" });
    expect(afterShopping({ date: WEEK, time: "12:00" })).toEqual({ date: WEEK, time: "23:59" });
    expect(afterShopping({ date: WEEK, time: "20:00" })).toEqual({ date: "2027-01-05", time: "23:59" });
  });
});
