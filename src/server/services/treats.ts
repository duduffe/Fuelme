import { and, eq } from "drizzle-orm";
import { choosePick, type MenuDay } from "@/domain/menu";
import { addDays, weekStart as mondayOf, type IsoDate, type LocalNow } from "@/domain/time";
import { TREATS } from "@/domain/treats";
import type { Db } from "../db/client";
import { mealLogs } from "../db/schema";
import { chooseMeal, getWeek, menuDays, menuHistory, staleSlots } from "./menu";
import { listRecipes, saveRecipe, type RecipeWithId } from "./recipes";

/** Semaine en cours et suivante : là où une récompense peut être placée. */
const treatWeeks = (today: IsoDate): IsoDate[] => [mondayOf(today), addDays(mondayOf(today), 7)];

export interface TreatDinner {
  date: IsoDate;
  week: IsoDate;
  /** Dîner remplacé (`null` : créneau vide). */
  current: string | null;
  /** Le dîner prévu est un plat du batch : peut-être déjà cuisiné. */
  batch: boolean;
}

const dinnerLogged = (db: Db, date: IsoDate) =>
  !!db.select().from(mealLogs).where(and(eq(mealLogs.date, date), eq(mealLogs.slot, "diner"))).get();

/** Catalogue avec le plat récompense, même s'il n'a encore jamais été ajouté (identifiant provisoire 0). */
function withTreat(db: Db, slug: string): { recipes: RecipeWithId[]; treat: RecipeWithId } | null {
  const recipes = listRecipes(db);
  const existing = recipes.find((r) => r.slug === slug);
  if (existing) return { recipes, treat: existing };
  const recipe = TREATS.find((t) => t.slug === slug);
  if (!recipe) return null;
  const treat: RecipeWithId = { ...recipe, id: 0, rating: null, retired: null, seasons: [] };
  return { recipes: [...recipes, treat], treat };
}

/** Dîners à venir où ce plat peut aller (mêmes règles que « Choisir un plat »), `null` si le plat est inconnu. */
export function treatDinners(db: Db, slug: string, now: LocalNow): TreatDinner[] | null {
  const found = withTreat(db, slug);
  if (!found) return null;
  const { recipes, treat } = found;
  const byId = new Map(recipes.map((r) => [r.id, r]));
  return treatWeeks(now.date).flatMap((week) => {
    const stored = getWeek(db, week);
    if (!stored) return [];
    const history = menuHistory(db, week);
    const free = (day: MenuDay) =>
      day.date >= now.date &&
      !(day.date === now.date && dinnerLogged(db, day.date)) &&
      stored.menu[day.date]?.diner?.recipeId !== treat.id &&
      choosePick({ menu: stored.menu, day, recipes, history, slot: "diner", recipeId: treat.id }) !== null;
    return menuDays(db, week, now).filter(free).map((day) => {
      const r = byId.get(stored.menu[day.date]?.diner?.recipeId ?? -1);
      return { date: day.date, week, current: r?.title ?? null, batch: r?.batch_cooking === true };
    });
  });
}

/** Dîner où la récompense gagnée le `earnedOn` est déjà au menu, sinon `null` : lu dans le menu, un plat retiré redevient disponible. */
export function treatPlannedOn(db: Db, slug: string, earnedOn: IsoDate, today: IsoDate): IsoDate | null {
  const id = listRecipes(db).find((r) => r.slug === slug)?.id;
  if (id === undefined) return null;
  const last = addDays(mondayOf(today), 7);
  for (let week = mondayOf(earnedOn); week <= last; week = addDays(week, 7)) {
    const menu = getWeek(db, week)?.menu ?? {};
    const date = Object.keys(menu).sort().find((d) => d > earnedOn && menu[d]?.diner?.recipeId === id);
    if (date) return date;
  }
  return null;
}

export type PlaceTreatResult = { ok: true; title: string; broken: IsoDate[] } | { ok: false; message: string };

/**
 * Met le plat récompense au dîner choisi (choix manuel, gardé si le menu est régénéré) ; la fiche est
 * ajoutée au catalogue si besoin, courses et batch suivent. `broken` : déjeuners qui reprenaient les
 * restes du dîner remplacé et qu'il faut changer.
 */
export function placeTreat(db: Db, slug: string, date: IsoDate, now: LocalNow): PlaceTreatResult {
  const refused = { ok: false as const, message: "Ce dîner n'est plus disponible pour ta récompense : choisis un autre soir" };
  if (!treatDinners(db, slug, now)?.some((d) => d.date === date)) return refused;
  let recipe = listRecipes(db).find((r) => r.slug === slug);
  if (!recipe) {
    const saved = saveRecipe(db, TREATS.find((t) => t.slug === slug));
    if (!saved.ok) return { ok: false, message: saved.issues[0]?.message ?? refused.message };
    recipe = listRecipes(db).find((r) => r.id === saved.id)!;
  }
  const week = mondayOf(date);
  const stale = () => staleSlots(getWeek(db, week)!.menu, menuDays(db, week, now), listRecipes(db), menuHistory(db, week));
  const before = stale();
  const res = chooseMeal(db, week, date, "diner", recipe.id, now);
  if (res === null || res === "incompatible") return refused;
  const broken = [...stale()].filter((k) => !before.has(k) && k.endsWith("#dejeuner")).map((k) => k.split("#")[0]!);
  return { ok: true, title: recipe.title, broken };
}
