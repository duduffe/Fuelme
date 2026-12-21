import { officeBagItems, type BagItem } from "@/domain/daySummary";
import type { IsoDate, LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { athleteRecipesForDate } from "./menu";

export type PackedItem = BagItem & { packed: boolean };

/** Le contenu fait partie de la marque : si le plat change après coup, l'élément redevient à prendre. */
const mark = (i: BagItem) => `${i.key}|${i.text}`.slice(0, 400);

/** Sac du bureau d'un jour, avec ce qui est déjà dedans. Vide hors Bureau. */
export function loadBag(db: Db, date: IsoDate, now: LocalNow): PackedItem[] {
  const packed = new Set(getSetting(db, "bag_packed")[date] ?? []);
  return officeBagItems(loadDayPlan(db, date, now), athleteRecipesForDate(db, date)).map((i) => ({ ...i, packed: packed.has(mark(i)) }));
}

/** Coche ou décoche un élément ; `false` s'il n'est plus dans le sac de ce jour. */
export function packBagItem(db: Db, date: IsoDate, key: string, on: boolean, now: LocalNow): boolean {
  const items = loadBag(db, date, now);
  if (!items.some((i) => i.key === key)) return false;
  const marks = items.filter((i) => (i.key === key ? on : i.packed)).map(mark);
  const others = Object.entries(getSetting(db, "bag_packed")).filter(([d]) => d !== date && d >= now.date);
  setSetting(db, "bag_packed", Object.fromEntries([...others, [date, marks]]));
  return true;
}
