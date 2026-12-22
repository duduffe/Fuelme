import { randomUUID } from "node:crypto";
import { addDays, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { addVacation, endVacation, validateVacation, vacationOn, type Vacation } from "@/domain/vacation";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";

export const loadVacations = (db: Db): Vacation[] => getSetting(db, "vacations");

export const isVacation = (db: Db, date: IsoDate): boolean => vacationOn(loadVacations(db), date) !== null;

/** Vacances de ce jour, avec le jour de reprise. */
export function vacationFor(db: Db, date: IsoDate): (Vacation & { back: IsoDate }) | null {
  const v = vacationOn(loadVacations(db), date);
  return v ? { ...v, back: addDays(v.to, 1) } : null;
}

/** Semaine entière de vacances (`monday` : son lundi) : rien à préparer. */
export function isVacationWeek(db: Db, monday: IsoDate): boolean {
  const list = loadVacations(db);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i)).every((d) => vacationOn(list, d));
}

/** Semaines (lundis) à recalculer quand les vacances changent, à partir de la semaine en cours. */
function weeksOf(list: readonly Vacation[], now: LocalNow): Set<IsoDate> {
  const out = new Set<IsoDate>();
  const current = weekStart(now.date);
  for (const v of list) for (let w = weekStart(v.from); w <= v.to; w = addDays(w, 7)) if (w >= current) out.add(w);
  return out;
}

/** Enregistre et rend les semaines dont le menu, les courses et le batch sont à recalculer. */
function save(db: Db, next: Vacation[], now: LocalNow): IsoDate[] {
  const before = loadVacations(db);
  setSetting(db, "vacations", next);
  return [...new Set([...weeksOf(before, now), ...weeksOf(next, now)])].sort();
}

export function createVacation(db: Db, from: IsoDate, to: IsoDate, now: LocalNow): { error: string } | { weeks: IsoDate[] } {
  const error = validateVacation(from, to, now.date);
  if (error) return { error };
  return { weeks: save(db, addVacation(loadVacations(db), { id: randomUUID(), from, to }, now.date), now) };
}

export const stopVacation = (db: Db, now: LocalNow): IsoDate[] => save(db, endVacation(loadVacations(db), now.date), now);
export const deleteVacation = (db: Db, id: string, now: LocalNow): IsoDate[] => save(db, loadVacations(db).filter((v) => v.id !== id), now);
