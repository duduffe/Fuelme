import { and, gte, lte, eq } from "drizzle-orm";
import { computeDayPlan, type DayPlan } from "@/domain/dayPlan";
import { addDays, isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "./db/client";
import { dayOverrides, wellness } from "./db/schema";
import { getSetting } from "./db/settings";
import { listWorkoutsBetween } from "./db/workouts";

export function isOfficeDay(db: Db, date: IsoDate): boolean {
  const o = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  if (o?.isOfficeDay !== null && o?.isOfficeDay !== undefined) return o.isOfficeDay;
  return getSetting(db, "office_default_weekdays").includes(isoWeekday(date));
}

/** Plan du jour recalculé à la volée (aucun cache) à partir des séances + choix locaux. */
export function loadDayPlan(db: Db, date: IsoDate, now: LocalNow): DayPlan {
  const y = addDays(date, -1);
  const t = addDays(date, 1);
  const all = listWorkoutsBetween(db, y, t);
  const override = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  const hrvSeries = db
    .select({ date: wellness.date, hrv: wellness.hrv })
    .from(wellness)
    .where(and(gte(wellness.date, addDays(date, -7)), lte(wellness.date, date)))
    .all();

  return computeDayPlan({
    date,
    now,
    workouts: {
      yesterday: all.filter((w) => w.date === y),
      today: all.filter((w) => w.date === date),
      tomorrow: all.filter((w) => w.date === t),
    },
    office: { yesterday: isOfficeDay(db, y), today: isOfficeDay(db, date), tomorrow: isOfficeDay(db, t) },
    hrvSeries,
    tendonStiffness: override?.tendonStiffness ?? false,
    movementSlot: override?.movementSlot ?? null,
    movementManualStatus: override?.movementStatus ?? "pending",
    schedules: { office: getSetting(db, "meal_schedule_office"), remote: getSetting(db, "meal_schedule_remote") },
  });
}
