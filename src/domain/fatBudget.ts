import { isAvoided } from "./without";
import { MEAL_SLOTS, type MealSlot } from "./types";

/** Budget lipidique quotidien des plats planifiés (part athlète). */
export const FAT_BUDGET = {
  /** Cible journalière par défaut (Jour Rouge, 70–80 g) ; sinon milieu de la plage du type de journée (`DAY_TARGETS`). */
  target: 75,
  /** Plafond journalier par défaut, huile crue comprise ; sinon haut de la plage du type de journée. */
  dailyCap: 80,
  /** Oméga-3 sans poisson gras : au moins 2 c. à s. d'huile de colza / lin / noix crue par jour. */
  omega3MinG: 20,
  /** Plats planifiés : au plus plafond − oméga-3 (place pour les 2 c. à s. d'huile crue). */
  dishesCap: 60,
  /** Repas « dense en lipides » : au plus un par jour. */
  denseAbove: 14,
  /** Créneau « lipides allégés » (avant grosse séance en Jour Rouge, dîner J-1). */
  lowFatSlotMax: 12,
  /** 1 c. à soupe d'huile crue ≈ 10 g de lipides. */
  tablespoonG: 10,
} as const;

/** Noix : ce qui dépasse les 2 c. à s. d'huile se prend en noix (oméga-3 aussi), pesées, par 5 g. */
export const NUTS = {
  /** Environ 65 g de lipides pour 100 g. */
  fatRatio: 0.65,
  stepG: 5,
  /** En dessous, rien : on ne pèse pas une demi-noix. */
  minG: 10,
  /** Une poignée au plus par prise. */
  maxG: 30,
  /** Déjeuner ET dîner allégés : les noix remplacent aussi l'huile, jusqu'à 40 g par prise. */
  maxWithoutOilG: 40,
} as const;

export type OilStatus = "huile" | "noix" | "quota" | "surplus";

/**
 * Ce qui s'ajoute à une prise : déjà choisi, déjà mesuré (Athlète, 24 décembre 2026 : « je n'ai plus besoin de
 * réfléchir ou de prendre de décision »). Jamais une fourchette ni une option.
 */
export interface FatPart {
  slot: MealSlot;
  /** Cuillères à soupe d'huile de colza, à cru. */
  oilTbsp: number;
  /** Cerneaux de noix (g). */
  nutsG: number;
  /** Lipides apportés (g), comptés dans l'énergie du jour quand la prise est cochée. */
  fatG: number;
}

export interface OilAdvice {
  sumFatG: number;
  marginG: number;
  status: OilStatus;
  /** Quantité exacte par prise, dans l'ordre de la journée. */
  parts: FatPart[];
  text: string;
}

const fmt = (n: number) => String(n).replace(".", ",");
const HALF_SPOON_G = FAT_BUDGET.tablespoonG / 2;
/** Une demi-cuillère de plus que les deux habituelles ne se justifie qu'au-delà de 5 g d'écart : la même dose chaque jour ne se réfléchit pas. */
const EXTRA_HALF_SPOON_COST = 5;
const nutsFatG = (g: number) => Math.round(g * NUTS.fatRatio * 10) / 10;
const steps = (from: number, to: number, by: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / by) + 1) }, (_, k) => from + k * by);

/** « 1 c. à soupe d'huile de colza », « ½ c. à soupe d'huile de colza et 10 g de noix ». */
export function fatText(p: Pick<FatPart, "oilTbsp" | "nutsG">): string {
  const whole = Math.floor(p.oilTbsp);
  const spoons = `${whole || ""}${whole && p.oilTbsp > whole ? " " : ""}${p.oilTbsp > whole ? "½" : ""}`;
  return [p.oilTbsp > 0 ? `${spoons} c. à soupe d'huile de colza` : null, p.nutsG > 0 ? `${p.nutsG} g de noix` : null].filter(Boolean).join(" et ");
}

/**
 * Meilleur ajout sous le plafond du jour : 2 c. à s. d'huile (oméga-3), puis des noix pour le reste. Au plus près du
 * milieu de la plage, en restant dedans ; à égalité, le plus simple (moins de choses à peser).
 */
function chooseFats(a: { marginG: number; roomG: number; slackG: number; oil: boolean; nutSlots: number }): { oilG: number; nutsG: number } {
  const roomOil = Math.floor(a.roomG / HALF_SPOON_G) * HALF_SPOON_G;
  const minOil = a.oil ? Math.min(FAT_BUDGET.omega3MinG, roomOil) : 0;
  const oils = !a.oil ? [0] : a.nutSlots === 0 ? steps(minOil, roomOil, HALF_SPOON_G) : [minOil, minOil + HALF_SPOON_G];
  const nuts = a.nutSlots === 0 ? [0] : [0, ...steps(NUTS.minG, (a.oil ? NUTS.maxG : NUTS.maxWithoutOilG) * a.nutSlots, NUTS.stepG)];
  let best = { oilG: 0, nutsG: 0, cost: Infinity };
  for (const oilG of oils)
    for (const nutsG of nuts) {
      const added = oilG + nutsFatG(nutsG);
      if (added > a.roomG) continue;
      const miss = Math.abs(added - a.marginG);
      const cost = miss + (miss > a.slackG ? 10 : 0) + (a.nutSlots > 0 && oilG > minOil ? EXTRA_HALF_SPOON_COST : 0) + (a.oil && nutsG > NUTS.maxG ? 3 : 0);
      if (cost < best.cost - 1e-9) best = { oilG, nutsG, cost };
    }
  return { oilG: best.oilG, nutsG: best.nutsG };
}

const WHERE: Record<MealSlot, string> = { petit_dejeuner: "au petit-déjeuner", dejeuner: "au déjeuner", collation: "à la collation", diner: "au dîner" };

/**
 * « Marge Huile Crue » (cadre Riché) : huile de colza à cru (oméga-3), au moins 2 c. à s. (20 g) tant que le plafond
 * n'est pas atteint, une à midi et une le soir ; le reste des lipides du jour en noix à la collation. Repas allégé :
 * ni huile ni noix, tout sur les autres prises. `null` si le déjeuner ou le dîner n'est pas planifié.
 */
export function oilMargin(
  fatBySlot: Partial<Record<MealSlot, number>>,
  lowFatSlots: Iterable<MealSlot>,
  /** Plage de lipides du jour (type de journée, 60 à 80 g) : milieu visé, haut = plafond. Défaut : 70–80 g. */
  dayRange: readonly [number, number] = [70, 80],
  /** Prises juste avant un effort : pas de noix (digestion lente), sans être « allégées » pour autant. */
  noNutsSlots: Iterable<MealSlot> = [],
): OilAdvice | null {
  const target = (dayRange[0] + dayRange[1]) / 2;
  const cap = dayRange[1];
  const values = Object.values(fatBySlot).filter((v): v is number => typeof v === "number");
  // Sans déjeuner ET dîner planifiés, la marge serait gonflée : pas de consigne.
  if (values.length === 0 || fatBySlot.dejeuner === undefined || fatBySlot.diner === undefined) return null;
  const sum = Math.round(values.reduce((s, v) => s + v, 0) * 10) / 10;
  const margin = Math.round((target - sum) * 10) / 10;
  const base = { sumFatG: sum, marginG: margin, parts: [] as FatPart[] };
  if (sum > cap) return { ...base, status: "surplus", text: `Surplus lipides (+${fmt(Math.round((sum - cap) * 10) / 10)} g)` };

  const low = new Set(lowFatSlots);
  const noNuts = new Set([...low, ...noNutsSlots]);
  const mains = (["dejeuner", "diner"] as const).filter((s) => !low.has(s));
  // Déjeuner ET dîner allégés (grosse séance l'après-midi, puis une autre le lendemain matin) : sans rattrapage, la
  // journée perd 30 à 50 g de lipides et passe sous le seuil d'énergie. Ils se prennent loin de la séance, en noix.
  const nutSlots = (["collation", "petit_dejeuner"] as const).filter((s) => !noNuts.has(s) && typeof fatBySlot[s] === "number");
  const { oilG, nutsG } = chooseFats({ marginG: margin, roomG: cap - sum, slackG: (dayRange[1] - dayRange[0]) / 2, oil: mains.length > 0, nutSlots: nutSlots.length });
  if (oilG + nutsG === 0)
    return { ...base, status: "quota", text: mains.length === 0 ? "Repas allégés aujourd'hui (grosse séance) : pas d'huile ajoutée" : "Les plats du jour apportent déjà assez de lipides : pas d'huile ajoutée" };

  const oil = new Map<MealSlot, number>();
  if (mains.length === 2) {
    const lunch = Math.ceil(oilG / 2 / HALF_SPOON_G) * HALF_SPOON_G;
    oil.set("dejeuner", lunch).set("diner", oilG - lunch);
  } else if (mains[0]) oil.set(mains[0], oilG);
  const nuts = new Map<MealSlot, number>();
  if (nutSlots.length === 2 && nutsG > NUTS.maxG) {
    const first = Math.ceil(nutsG / 2 / NUTS.stepG) * NUTS.stepG;
    nuts.set(nutSlots[0]!, first).set(nutSlots[1]!, nutsG - first);
  } else if (nutSlots[0]) nuts.set(nutSlots[0], nutsG);

  const parts = MEAL_SLOTS.flatMap((slot): FatPart[] => {
    const o = oil.get(slot) ?? 0;
    const n = nuts.get(slot) ?? 0;
    return o + n === 0 ? [] : [{ slot, oilTbsp: o / FAT_BUDGET.tablespoonG, nutsG: n, fatG: Math.round((o + nutsFatG(n)) * 10) / 10 }];
  });
  return { ...base, parts, status: oilG > 0 ? "huile" : "noix", text: `Bons lipides du jour : ${parts.map((p) => `${fatText(p)} ${WHERE[p.slot]}`).join(", ")}` };
}

/** Lipides ajoutés à une prise (g), figés à la validation pour l'estimation de l'apport (EA). 0 sans consigne. */
export const oilShareG = (advice: OilAdvice | null, slot: string): number => advice?.parts.find((p) => p.slot === slot)?.fatG ?? 0;

/** Prise avancée juste avant une séance : les lipides y ralentiraient la digestion. */
const rightBeforeEffort = (notes: readonly string[]) => notes.some((n) => n.startsWith("Avancée avant «") || /^Avancé à .*, avant «/.test(n));

/** Déjeuner de secours, acheté près du bureau ou en rentrant de vacances : il est complet, rien ne s'y ajoute. */
export const isReadyLunch = (r: { sos_kind?: string | null } | null | undefined): boolean => r?.sos_kind === "secours_bureau";

export type FatRecipe = { macros_athlete: { fat_g: number }; sos_kind?: string | null } | null | undefined;
type FatIntake = { kind: string; lowFat: boolean; notes?: readonly string[]; fat?: FatPart | null };

/** Huile et noix d'une journée, d'après ses plats et son plan. */
export function dayFats(plan: { without?: readonly string[]; intakes: readonly FatIntake[]; targets?: { fatG: readonly [number, number] } }, recipes: Partial<Record<MealSlot, Partial<NonNullable<FatRecipe>> | null>>): OilAdvice | null {
  const of = (s: MealSlot) => plan.intakes.find((i) => i.kind === s);
  const fat = Object.fromEntries(MEAL_SLOTS.flatMap((s) => { const g = recipes[s]?.macros_athlete?.fat_g; return g === undefined ? [] : [[s, g]]; }));
  return oilMargin(fat, MEAL_SLOTS.filter((s) => of(s)?.lowFat || isReadyLunch(recipes[s])), plan.targets?.fatG, MEAL_SLOTS.filter((s) => isAvoided("noix", plan.without ?? []) || rightBeforeEffort(of(s)?.notes ?? [])));
}

/** Plan dont chaque repas porte son huile et ses noix (`fat`) : ce que l'accueil, les messages et le sac affichent. */
export function withFats<I extends FatIntake, P extends { without?: readonly string[]; intakes: I[]; targets?: { fatG: readonly [number, number] } }>(plan: P, recipes: Partial<Record<MealSlot, Partial<NonNullable<FatRecipe>> | null>>): P {
  const advice = dayFats(plan, recipes);
  if (!advice) return plan;
  return { ...plan, intakes: plan.intakes.map((i) => (MEAL_SLOTS.includes(i.kind as MealSlot) ? { ...i, fat: advice.parts.find((p) => p.slot === i.kind) ?? null } : i)) };
}
