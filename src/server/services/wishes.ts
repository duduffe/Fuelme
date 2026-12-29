import { avoidedIn, withoutText, type WeekWish } from "@/domain/without";
import { addDays, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { weekMomentPassed } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { saveWeekWish, weekWish } from "../wishes";
import { shoppingClosed } from "./batchState";
import { generateWeek, getWeek } from "./menu";
import { basesBySlug } from "@/domain/purchases";
import { listRecipes } from "./recipes";
import { replaceLacking } from "./repair";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Change les repas à venir qui contiennent un aliment évité, et dit ce qui a changé ; vide si rien ne change. */
export function applyAvoided(db: Db, weeks: readonly IsoDate[], now: LocalNow): string {
  let changed = 0, stuck = 0;
  const buy: string[] = [];
  for (const week of weeks.filter((w) => addDays(w, 6) >= now.date)) {
    const res = replaceLacking(db, week, now, "sans");
    changed += res.repairs.length;
    stuck += res.stuck;
    buy.push(...res.toBuy.map((i) => i.name));
  }
  const names = [...new Set(buy)];
  return [
    changed > 0 ? `${changed} repas changé${changed > 1 ? "s" : ""}.` : null,
    names.length > 0 ? `En plus dans ta liste : ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` et ${names.length - 4} de plus` : ""}.` : null,
    stuck > 0 ? `${stuck} repas sans plat possible : ${stuck > 1 ? "ils restent libres" : "il reste libre"} dans le menu.` : null,
  ].filter(Boolean).join(" ");
}

/** Semaines de menu qu'une période touche. */
export function weeksBetween(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let w = weekStart(from); w <= to; w = addDays(w, 7)) out.push(w);
  return out;
}

/** Mots qu'aucune recette du catalogue ne contient (faute de frappe, ou aliment jamais cuisiné) : l'appli le dit. */
export function unknownFoods(db: Db, foods: readonly string[]): string[] {
  if (foods.length === 0) return [];
  const recipes = listRecipes(db);
  const bases = basesBySlug(recipes);
  return foods.filter((f) => !recipes.some((r) => avoidedIn(r, [f], bases)));
}

/**
 * Souhaits d'une semaine. « Pas chère » refait le menu tant que les courses ne sont pas faites (choix à la main et jours
 * passés gardés) ; ensuite, ce qui est acheté se mange. « Sans… » change tout de suite les repas concernés, courses
 * faites ou non. Rend la phrase à lire.
 */
export function setWeekWish(db: Db, week: IsoDate, wish: WeekWish, now: LocalNow): string {
  const before = weekWish(db, week);
  saveWeekWish(db, week, wish);
  const wanted = [wish.without.length ? withoutText(wish.without) : null, wish.cheap ? "pas chère" : null].filter(Boolean).join(", ");
  const title = wanted ? `Semaine ${wanted}.` : "Semaine normale.";
  const unknown = unknownFoods(db, wish.without);
  const lines = [title];
  if (!getWeek(db, week)) lines.push("Le menu en tiendra compte.");
  else {
    const bought = shoppingClosed(db, week) || weekMomentPassed(week, "shopping", now);
    if (wish.cheap !== before.cheap) {
      if (bought) lines.push("Les courses sont passées : les plats prévus restent, le prix ne compte que si un repas change.");
      else {
        generateWeek(db, week, now);
        lines.push("Le menu et la liste de courses sont refaits.");
      }
    }
    lines.push(applyAvoided(db, [week], now));
  }
  if (unknown.length) lines.push(`${capital(unknown.map((f) => `« ${f} »`).join(", "))} : dans aucune recette, vérifie l'orthographe.`);
  return lines.filter(Boolean).join(" ");
}
