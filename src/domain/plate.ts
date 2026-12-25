import { STARCH_INFO } from "./constants";
import { mealCourses } from "./courses";
import type { Intake } from "./dayPlan";
import { fatText } from "./fatBudget";
import { starchPortionG, type StarchKind } from "./starchPortion";
import { oneWay } from "./text";

export type PlateRecipe = {
  title: string;
  starch_included?: boolean;
  lego?: { starch_options?: readonly StarchKind[] };
  ingredients?: readonly { name: string; quantity: number }[];
  yield_athlete_meals?: number;
} | null | undefined;

/**
 * L'assiette exacte d'une prise, à part le plat : l'accueil, les messages, le sac et la carte du dîner écrivent tous
 * la même chose. Chaque élément est une quantité, jamais une fourchette ni une option.
 */
export interface Plate {
  /** « carottes râpées avec 1 c. à soupe d'huile de colza » ; l'huile seule quand il n'y a pas d'entrée. */
  starter: string | null;
  /** « 220 g de patate douce rôtie », « 70 g de quinoa cuit » : toujours le poids dans l'assiette. */
  starch: string | null;
  starchG: number;
  /** « 50 g de skyr », « 1 compote ». */
  dessert: string | null;
  /** « 20 g de noix ». */
  nuts: string | null;
}

const RESCUE_RE = /^SOS\b[^:]*:\s*(.)/i;
/**
 * « Bircher suisse : avoine, pomme » se lit « Bircher suisse (avoine, pomme) » au milieu d'une phrase, une parenthèse à la
 * fois ; une fiche de secours, « SOS Kit placard 5 min : semoule & crevettes », par ce qu'on mange ; une base, sans « (base) ».
 */
export const dishName = (title: string): string =>
  RESCUE_RE.test(title)
    ? title.replace(RESCUE_RE, (_, first: string) => first.toUpperCase()).replace(/\s*&\s*/g, " et ")
    : title.replace(/ \(base\)$/i, "").replace(/^(.+?) : (.+)$/, (_, name: string, more: string) => `${name} (${more.replace(/\s*\(([^)]*)\)/g, ", $1")})`);

type PlateIntake = Pick<Intake, "kind" | "starter" | "starch" | "fat">;

/** Sans menu complet, l'huile du jour n'est pas calculée : l'entrée garde sa cuillère habituelle. */
const DEFAULT_STARTER_OIL = { oilTbsp: 1, nutsG: 0 };

export function plateOf(i: PlateIntake, r: PlateRecipe): Plate {
  const { entree, dessert } = mealCourses(i, r);
  const fat = i.fat === undefined && entree ? DEFAULT_STARTER_OIL : i.fat;
  const oil = fat && fat.oilTbsp > 0 ? fatText({ oilTbsp: fat.oilTbsp, nutsG: 0 }) : null;
  const kind = r?.lego?.starch_options?.[0];
  const starchG = !i.starch || r?.starch_included ? 0 : starchPortionG(i.starch.value, kind);
  return {
    starter: entree ? `${i.starter}${oil ? ` avec ${oil}` : ""}` : oil,
    starch: starchG > 0 ? `${starchG} g de ${kind ? STARCH_INFO[kind].cooked : "féculents cuits"}` : null,
    starchG,
    dessert,
    nuts: fat && fat.nutsG > 0 ? fatText({ oilTbsp: 0, nutsG: fat.nutsG }) : null,
  };
}

const DEFAULT_REHEAT = "2 min 30 au micro-ondes, couvert";
/**
 * Un plat déjà cuit, chaud ou froid : un seul ordre. La fiche le dit ; sans rien d'écrit, il se mange froid si c'est son
 * cas, sinon il passe au micro-ondes. À plusieurs, la durée vaut pour une assiette.
 */
export function reheatText(r: { reheat_steps?: string | null; eaten_cold?: boolean }, shared: boolean): string {
  if (!r.reheat_steps && r.eaten_cold) return "Ça se mange froid.";
  const how = oneWay(r.reheat_steps || DEFAULT_REHEAT).replace(/\.$/, "");
  return `Pour réchauffer${shared && how.includes("micro-ondes") ? " chaque assiette" : ""} : ${how}.`;
}

/** Tout ce qui accompagne le plat, dans l'ordre où on le pose sur la table. */
export const plateSides = (p: Plate): string[] => [p.starch, p.starter, p.dessert, p.nuts].filter((x): x is string => x !== null);
