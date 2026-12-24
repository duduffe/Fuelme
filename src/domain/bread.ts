import { COOKED_STARCH_CARB_RATIO } from "./constants";
import { starchPortionG, type StarchKind } from "./starchPortion";

/** Pain (baguette / pain de campagne) : ≈ 0,5 g de glucides par g. */
export const BREAD_CARB_RATIO = 0.5;

/** Équivalences validées pour les 3 grammages standard (Vert / Jaune / Rouge). */
const TABLE: Record<number, { starchG: number; breadG: number; breadOnlyG: number }> = {
  90: { starchG: 50, breadG: 25, breadOnlyG: 50 },
  160: { starchG: 100, breadG: 35, breadOnlyG: 90 },
  220: { starchG: 140, breadG: 45, breadOnlyG: 120 },
  300: { starchG: 180, breadG: 65, breadOnlyG: 170 },
};

const round = (x: number, step: number) => Math.max(step, Math.round(x / step) * step);

/**
 * Équivalence « pour saucer » d'une pesée de féculents cuits : mélange féculents + pain, ou pain seul.
 * Hors table (ex. 140 g « Vert entretien ») : même base glucidique (0,28 g/g cuit, 0,5 g/g de pain).
 */
export function breadEquivalent(cookedStarchG: number): { starchG: number; breadG: number; breadOnlyG: number } {
  const t = TABLE[cookedStarchG];
  if (t) return t;
  const carbs = cookedStarchG * COOKED_STARCH_CARB_RATIO;
  const starchG = round(cookedStarchG * 0.6, 10);
  return {
    starchG,
    breadG: round(((cookedStarchG - starchG) * COOKED_STARCH_CARB_RATIO) / BREAD_CARB_RATIO, 5),
    breadOnlyG: round(carbs / BREAD_CARB_RATIO, 5),
  };
}

export function breadLine(cookedStarchG: number, kind?: StarchKind | null): string {
  const e = breadEquivalent(cookedStarchG);
  return `ou ${starchPortionG(e.starchG, kind)} g féculents + ${e.breadG} g pain (ou ${e.breadOnlyG} g pain seul)`;
}

/** Libellé d'un plat complet hors-Lego (féculent inclus). « Féculent pesé à part », consigne par défaut des fiches, n'y a pas sa place. */
export function completeDishLine(instructions: string | null | undefined): string {
  const own = instructions?.trim();
  return `Plat complet (féculent inclus)${own && !/^féculent pesé à part/i.test(own) ? ` — ${own}` : ""}`;
}
