import { guestsAvoid, NO_WISH, type Avoided, type WeekWish } from "@/domain/without";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import type { Db } from "./db/client";
import { getSetting, setSetting } from "./db/settings";

/** Souhaits de la semaine de ce jour (« sans crevettes », « pas chère »). */
export const weekWish = (db: Db, date: IsoDate): WeekWish => getSetting(db, "week_wishes")[weekStart(date)] ?? NO_WISH;

/** Enregistre les souhaits d'une semaine ; ceux d'il y a plus de 8 semaines sont oubliés. */
export function saveWeekWish(db: Db, week: IsoDate, wish: WeekWish): void {
  const { [week]: _old, ...others } = getSetting(db, "week_wishes");
  const recent = Object.entries(others).filter(([w]) => w >= addDays(week, -56));
  setSetting(db, "week_wishes", { ...Object.fromEntries(recent), ...(wish.cheap || wish.without.length ? { [week]: wish } : {}) });
}

/** Ce qui est évité à chaque repas : souhaits de la semaine, puis invités présents. */
export function avoidedAt(db: Db): (date: IsoDate, slot: MealSlot) => Avoided {
  const wishes = getSetting(db, "week_wishes");
  const stays = getSetting(db, "guest_stays");
  const meals = getSetting(db, "guest_meals");
  return (date, slot) => ({ all: wishes[weekStart(date)]?.without ?? [], guests: guestsAvoid(stays, meals, date, slot) });
}
