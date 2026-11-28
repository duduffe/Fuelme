import { OFFICE_SLOTS } from "./constants";
import { fnv1a } from "./hash";
import { PROTEIN_FAMILY, type Recipe } from "./recipe.schema";
import { addDays, type IsoDate } from "./time";
import { MEAL_SLOTS, type DayColor, type MealSlot } from "./types";

export type MenuRecipe = Pick<
  Recipe,
  "slug" | "title" | "slots" | "allowed_colors" | "office_friendly" | "is_sos" | "protein_main"
> & { id: number };

/** Contexte d'un jour pour le générateur (issu du plan du jour : couleurs, J-1, Bureau). */
export interface MenuDay {
  date: IsoDate;
  isOffice: boolean;
  /** Couleur applicable à chaque créneau (dîner = couleur anticipée J-1). */
  colors: Record<MealSlot, DayColor>;
}

export interface MenuHistoryEntry {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
}

/** Contraintes souples relâchées pour remplir un créneau (dans cet ordre, jamais couleur / bureau / allergie). */
export type Relaxation = "anti_repetition_14j" | "alternance_proteines";

export interface MenuPick {
  recipeId: number | null;
  relaxed: Relaxation[];
}

export type WeekMenu = Record<IsoDate, Record<MealSlot, MenuPick>>;

export const ANTI_REPEAT_DAYS = 14;
/** L'alternance des protéines s'applique aux repas principaux (déjeuner → dîner → déjeuner…). */
const ALTERNATION_SLOTS: readonly MealSlot[] = ["dejeuner", "diner"];

/** Contraintes dures : créneau, couleur, boîte bureau, hors fiches SOS. */
export function hardCandidates(recipes: readonly MenuRecipe[], day: MenuDay, slot: MealSlot): MenuRecipe[] {
  const officeRequired = day.isOffice && OFFICE_SLOTS.includes(slot);
  return recipes.filter(
    (r) =>
      !r.is_sos &&
      r.slots.includes(slot) &&
      r.allowed_colors.includes(day.colors[slot]) &&
      (!officeRequired || r.office_friendly),
  );
}

interface Usage {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
}

function slotIndex(date: IsoDate, slot: MealSlot): string {
  return `${date}#${MEAL_SLOTS.indexOf(slot)}`;
}

/**
 * Classement déterministe des candidats d'un créneau :
 * 1. respecte l'anti-répétition 14 j, 2. respecte l'alternance, 3. jamais/moins récemment servi,
 * 4. départage par hash(semaine, jour, créneau, recette).
 */
export function rankCandidates(input: {
  recipes: readonly MenuRecipe[];
  day: MenuDay;
  slot: MealSlot;
  usages: readonly Usage[];
  previousMainProteinFamily: string | null;
  seed: string;
}): { recipe: MenuRecipe; relaxed: Relaxation[] }[] {
  const { day, slot } = input;
  const horizon = addDays(day.date, -ANTI_REPEAT_DAYS);
  const current = slotIndex(day.date, slot);
  const lastUse = new Map<number, string>();
  for (const u of input.usages) {
    const idx = slotIndex(u.date, u.slot);
    if (idx >= current) continue;
    const prev = lastUse.get(u.recipeId);
    if (!prev || idx > prev) lastUse.set(u.recipeId, idx);
  }
  return hardCandidates(input.recipes, day, slot)
    .map((recipe) => {
      const last = lastUse.get(recipe.id);
      const repeats = last !== undefined && last.slice(0, 10) > horizon;
      const family = PROTEIN_FAMILY[recipe.protein_main];
      const breaksAlternation =
        ALTERNATION_SLOTS.includes(slot) &&
        input.previousMainProteinFamily !== null &&
        family !== "mixte" &&
        family === input.previousMainProteinFamily;
      const relaxed: Relaxation[] = [];
      if (repeats) relaxed.push("anti_repetition_14j");
      if (breaksAlternation) relaxed.push("alternance_proteines");
      return { recipe, relaxed, last: last ?? "", tie: fnv1a(`${input.seed}|${current}|${recipe.slug}`) };
    })
    .sort(
      (a, b) =>
        Number(a.relaxed.includes("anti_repetition_14j")) - Number(b.relaxed.includes("anti_repetition_14j")) ||
        Number(a.relaxed.includes("alternance_proteines")) - Number(b.relaxed.includes("alternance_proteines")) ||
        a.last.localeCompare(b.last) ||
        a.tie - b.tie ||
        a.recipe.slug.localeCompare(b.recipe.slug),
    )
    .map(({ recipe, relaxed }) => ({ recipe, relaxed }));
}

function emptyDay(): Record<MealSlot, MenuPick> {
  const none = (): MenuPick => ({ recipeId: null, relaxed: [] });
  return { petit_dejeuner: none(), dejeuner: none(), collation: none(), diner: none() };
}

/**
 * Remplit la semaine créneau par créneau, dans l'ordre chronologique.
 * `fixed` : créneaux déjà choisis à conserver (ex. après un « Changer »).
 */
export function generateWeekMenu(input: {
  weekStart: IsoDate;
  days: readonly MenuDay[];
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  fixed?: Partial<Record<IsoDate, Partial<Record<MealSlot, number | null>>>>;
}): WeekMenu {
  const usages: Usage[] = [...input.history];
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const menu: WeekMenu = {};
  let previousFamily: string | null = lastMainFamily(input.history, byId);

  for (const day of [...input.days].sort((a, b) => a.date.localeCompare(b.date))) {
    menu[day.date] = emptyDay();
    for (const slot of MEAL_SLOTS) {
      const fixedId = input.fixed?.[day.date]?.[slot];
      let pick: MenuPick;
      if (fixedId !== undefined) {
        pick = { recipeId: fixedId, relaxed: [] };
      } else {
        const best = rankCandidates({
          recipes: input.recipes, day, slot, usages, previousMainProteinFamily: previousFamily, seed: input.weekStart,
        })[0];
        pick = best ? { recipeId: best.recipe.id, relaxed: best.relaxed } : { recipeId: null, relaxed: [] };
      }
      menu[day.date]![slot] = pick;
      if (pick.recipeId !== null) {
        usages.push({ date: day.date, slot, recipeId: pick.recipeId });
        const r = byId.get(pick.recipeId);
        if (r && ALTERNATION_SLOTS.includes(slot)) previousFamily = PROTEIN_FAMILY[r.protein_main];
      }
    }
  }
  return menu;
}

function lastMainFamily(history: readonly MenuHistoryEntry[], byId: Map<number, MenuRecipe>): string | null {
  const mains = history
    .filter((h) => ALTERNATION_SLOTS.includes(h.slot))
    .sort((a, b) => slotIndex(a.date, a.slot).localeCompare(slotIndex(b.date, b.slot)));
  const last = mains.at(-1);
  const r = last ? byId.get(last.recipeId) : undefined;
  return r ? PROTEIN_FAMILY[r.protein_main] : null;
}

/** Usages d'un menu (pour l'historique 14 j et les « Changer »). */
export function menuUsages(menu: WeekMenu): MenuHistoryEntry[] {
  const out: MenuHistoryEntry[] = [];
  for (const [date, slots] of Object.entries(menu))
    for (const slot of MEAL_SLOTS) {
      const id = slots[slot]?.recipeId;
      if (id !== null && id !== undefined) out.push({ date, slot, recipeId: id });
    }
  return out;
}

/**
 * Bouton « Changer » : prochain candidat du classement (circulaire) pour ce créneau,
 * le reste de la semaine étant conservé tel quel.
 */
export function swapPick(input: {
  menu: WeekMenu;
  weekStart: IsoDate;
  days: readonly MenuDay[];
  recipes: readonly MenuRecipe[];
  history: readonly MenuHistoryEntry[];
  date: IsoDate;
  slot: MealSlot;
}): WeekMenu {
  const day = input.days.find((d) => d.date === input.date);
  if (!day) return input.menu;
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const others = [...input.history, ...menuUsages(input.menu)].filter((u) => !(u.date === input.date && u.slot === input.slot));
  const before = others
    .filter((u) => ALTERNATION_SLOTS.includes(u.slot) && slotIndex(u.date, u.slot) < slotIndex(input.date, input.slot))
    .sort((a, b) => slotIndex(a.date, a.slot).localeCompare(slotIndex(b.date, b.slot)))
    .at(-1);
  const prevRecipe = before ? byId.get(before.recipeId) : undefined;
  const ranked = rankCandidates({
    recipes: input.recipes, day, slot: input.slot, usages: others,
    previousMainProteinFamily: prevRecipe ? PROTEIN_FAMILY[prevRecipe.protein_main] : null, seed: input.weekStart,
  });
  if (ranked.length === 0) return input.menu;
  const current = input.menu[input.date]?.[input.slot]?.recipeId ?? null;
  const i = ranked.findIndex((c) => c.recipe.id === current);
  const next = ranked[(i + 1) % ranked.length]!;
  return {
    ...input.menu,
    [input.date]: { ...(input.menu[input.date] ?? emptyDay()), [input.slot]: { recipeId: next.recipe.id, relaxed: next.relaxed } },
  };
}
