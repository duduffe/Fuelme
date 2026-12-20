import { randomUUID } from "node:crypto";
import { guestsAt, pruneGuests, type GuestMeal, type GuestMealSlot, type GuestShare, type GuestStay } from "@/domain/guests";
import type { IsoDate } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";

/** Séjours et repas invités enregistrés (Réglages → Invités, Menu → « J'ai des invités »). */
export function loadGuests(db: Db): { stays: GuestStay[]; meals: GuestMeal[] } {
  return { stays: getSetting(db, "guest_stays"), meals: getSetting(db, "guest_meals") };
}

/** Invités à chaque repas (pour les courses, le batch et la viande « J'ai acheté »). */
export function guestsLookup(db: Db): (date: IsoDate, slot: MealSlot) => GuestShare[] {
  const { stays, meals } = loadGuests(db);
  const h = getSetting(db, "household");
  if (stays.length === 0 && meals.length === 0) return () => [];
  return (date, slot) => guestsAt(stays, meals, h, date, slot);
}

/** Repas invités posé sur ce créneau, s'il y en a un. */
export function guestMealAt(db: Db, date: IsoDate, slot: GuestMealSlot): GuestMeal | null {
  return getSetting(db, "guest_meals").find((m) => m.date === date && m.slot === slot) ?? null;
}

export function saveGuestStay(db: Db, stay: Omit<GuestStay, "id">, today: IsoDate): void {
  const list = pruneGuests(getSetting(db, "guest_stays"), today);
  setSetting(db, "guest_stays", [...list, { ...stay, slots: [...stay.slots], id: randomUUID() }].sort((a, b) => a.from.localeCompare(b.from)));
}

export function deleteGuestStay(db: Db, id: string): void {
  setSetting(db, "guest_stays", getSetting(db, "guest_stays").filter((s) => s.id !== id));
}

/** Un seul repas invités par créneau : l'enregistrer remplace le précédent. */
export function saveGuestMeal(db: Db, meal: Omit<GuestMeal, "id">, today: IsoDate): void {
  const list = pruneGuests(getSetting(db, "guest_meals"), today).filter((m) => !(m.date === meal.date && m.slot === meal.slot));
  setSetting(db, "guest_meals", [...list, { ...meal, id: randomUUID() }].sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)));
}

export function deleteGuestMeal(db: Db, date: IsoDate, slot: GuestMealSlot): void {
  setSetting(db, "guest_meals", getSetting(db, "guest_meals").filter((m) => !(m.date === date && m.slot === slot)));
}
