import type { DayPlan } from "./dayPlan";
import { OVEN_APPLIANCES, type Recipe } from "./recipe.schema";
import { DEFAULT_MEAT_PORTIONS, type Household } from "./shopping";
import { isoWeekday, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/**
 * Invités (décembre 2026, validé par l'Athlète) : deux cas distincts.
 * - **Séjour** (`GuestStay`) : des convives en plus sur une période (dates de début et de fin). La routine est
 *   gardée : le menu ne change pas, seules les quantités (part famille, viande) sont multipliées sur la période.
 * - **Repas invités** (`GuestMeal`) : une invitation ponctuelle posée sur un déjeuner ou un dîner. Des plats
 *   « à partager » sont proposés (le plat prévu peut être gardé), seule la part des invités s'ajoute aux courses
 *   (avec la mention du repas), et les autres repas du jour peuvent être allégés.
 * Dans les deux cas, la portion de l'Athlète (supplément athlète, féculents Lego, protéines) ne change pas.
 */

/** Portion d'un « gros mangeur » (ado, sportif) : 1,3 part adulte, viande comprise. */
export const BIG_EATER_PORTION = 1.3;

/** Convives : adultes, gros mangeurs et enfants (part enfant réglable comme celle du foyer). */
export interface GuestParty {
  adults: number;
  bigEaters: number;
  children: number;
  /** Part d'un enfant invité (une part adulte = 1). Absente : part enfant du foyer. */
  childPortion?: number;
  /** Ce qu'ils ne mangent pas (`without.ts`) : écarté des repas qu'ils partagent. */
  without?: string[];
}

export type GuestMealSlot = "dejeuner" | "diner";
export const GUEST_MEAL_SLOTS: readonly GuestMealSlot[] = ["dejeuner", "diner"];

export interface GuestStay extends GuestParty {
  id: string;
  /** Prénom ou libellé libre (« Mamie et Papi »). */
  label: string;
  from: IsoDate;
  /** Inclus. */
  to: IsoDate;
  /** Repas partagés pendant le séjour (défaut : déjeuners et dîners). */
  slots: readonly GuestMealSlot[];
}

export interface GuestMeal extends GuestParty {
  id: string;
  label: string;
  date: IsoDate;
  slot: GuestMealSlot;
  /** Alléger les autres repas principaux du jour (féculents au bas de la fourchette, sans matière grasse ajoutée). */
  lighten: boolean;
}

export const guestCount = (p: GuestParty) => p.adults + p.bigEaters + p.children;

/** Poids (parts de la fiche) d'un groupe d'invités : même échelle que `occurrenceWeight` (adulte = 1). */
export function partyWeight(p: GuestParty, h: Pick<Household, "childPortion">): number {
  return p.adults + p.bigEaters * BIG_EATER_PORTION + p.children * (p.childPortion ?? h.childPortion);
}

/**
 * Portions de viande d'un groupe d'invités, en assiettes Athlète : même échelle que `occurrenceMeatWeight`
 * (adulte = portion « autre adulte » du foyer, enfant = portion enfant, rapportée à sa part si elle diffère).
 */
export function partyMeatWeight(p: GuestParty, h: Pick<Household, "childPortion" | "adultMeatPortion" | "childMeatPortion">): number {
  const adult = h.adultMeatPortion ?? DEFAULT_MEAT_PORTIONS.adult;
  const childMeat = h.childMeatPortion ?? DEFAULT_MEAT_PORTIONS.child;
  // Enfant invité plus grand ou plus petit que ceux du foyer : viande au prorata de sa part.
  const child = p.childPortion !== undefined && h.childPortion > 0 ? childMeat * (p.childPortion / h.childPortion) : childMeat;
  return p.adults * adult + p.bigEaters * adult * BIG_EATER_PORTION + p.children * child;
}

const SHORT_WEEKDAYS = ["", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const SLOT_WORD: Record<GuestMealSlot, string> = { dejeuner: "déjeuner", diner: "dîner" };
const ddmm = (d: IsoDate) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** « dîner de samedi 26/12 ». */
export const guestMealName = (m: Pick<GuestMeal, "date" | "slot">) => `${SLOT_WORD[m.slot]} de ${SHORT_WEEKDAYS[isoWeekday(m.date)]} ${ddmm(m.date)}`;

/** Mention dans la liste de courses : « invités du dîner de samedi 26/12 », « invités Mamie (24/12 → 31/12) ». */
export function guestSourceLabel(g: { kind: "stay"; stay: GuestStay } | { kind: "meal"; meal: GuestMeal }): string {
  if (g.kind === "meal") return `invités du ${guestMealName(g.meal)}`;
  const name = g.stay.label.trim() ? ` ${g.stay.label.trim()}` : "";
  return `invités${name} (${ddmm(g.stay.from)} → ${ddmm(g.stay.to)})`;
}

/** Résumé court d'un groupe : « 2 adultes, 1 gros mangeur, 2 enfants ». */
export function partySummary(p: GuestParty): string {
  const part = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n > 1 ? many : one}`] : []);
  const parts = [...part(p.adults, "adulte", "adultes"), ...part(p.bigEaters, "gros mangeur", "gros mangeurs"), ...part(p.children, "enfant", "enfants")];
  return parts.length ? parts.join(", ") : "aucun convive";
}

export interface GuestShare {
  /** Mention pour la liste de courses. */
  label: string;
  /** Parts en plus (adulte = 1). */
  weight: number;
  /** Portions de viande en plus (assiettes Athlète). */
  meat: number;
}

/**
 * Invités présents à un repas : séjours couvrant ce jour et ce créneau, plus le repas invités posé dessus.
 * Petit-déjeuner et collation : jamais (le menu de l'Athlète reste le sien).
 */
export function guestsAt(
  stays: readonly GuestStay[],
  meals: readonly GuestMeal[],
  h: Pick<Household, "childPortion" | "adultMeatPortion" | "childMeatPortion">,
  date: IsoDate,
  slot: MealSlot,
): GuestShare[] {
  if (slot !== "dejeuner" && slot !== "diner") return [];
  const out: GuestShare[] = [];
  for (const s of stays)
    if (s.from <= date && date <= s.to && s.slots.includes(slot) && guestCount(s) > 0)
      out.push({ label: guestSourceLabel({ kind: "stay", stay: s }), weight: partyWeight(s, h), meat: partyMeatWeight(s, h) });
  for (const m of meals)
    if (m.date === date && m.slot === slot && guestCount(m) > 0)
      out.push({ label: guestSourceLabel({ kind: "meal", meal: m }), weight: partyWeight(m, h), meat: partyMeatWeight(m, h) });
  return out;
}

/** Séjours encore utiles (fin ≥ date) et repas invités à venir : les anciens sont oubliés au bout de 14 jours. */
export function pruneGuests<T extends { to?: IsoDate; date?: IsoDate }>(list: readonly T[], today: IsoDate, keepDays = 14): T[] {
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) - keepDays * 86_400_000).toISOString().slice(0, 10);
  return list.filter((g) => (g.to ?? g.date ?? today) >= limit);
}

/** Validation d'un groupe saisi : au moins un convive, bornes raisonnables, dates dans l'ordre. */
export function validateParty(p: GuestParty): string | null {
  const ints = [p.adults, p.bigEaters, p.children];
  if (ints.some((n) => !Number.isInteger(n) || n < 0 || n > 20)) return "Nombre de convives entre 0 et 20";
  if (guestCount(p) === 0) return "Ajoute au moins un convive";
  if (p.childPortion !== undefined && (!(p.childPortion >= 0.3) || p.childPortion > 1.2)) return "Part enfant entre 0,3 et 1,2";
  return null;
}

// --- Plats « à partager » (repas invités) ---

type ShareRecipe = Pick<
  Recipe,
  "appliance" | "starch_included" | "egg_status" | "batch_cooking" | "prep_active_min" | "temps_cuisson_autonome_min" | "servings_famille" | "ingredients"
>;

export type ShareReason = "four" | "plat_unique" | "cuit_seul" | "rapide" | "partageable" | "grande_tablee";
export const SHARE_REASON_LABEL: Record<ShareReason, string> = {
  four: "Four ou cocotte",
  plat_unique: "Plat unique",
  cuit_seul: "Cuit tout seul",
  rapide: "Peu de préparation",
  partageable: "Sans œuf",
  grande_tablee: "Grande tablée",
};

/**
 * Note « à partager » d'un plat pour un repas invités : facile à multiplier et à servir sans rester en cuisine.
 * Au four ou en cocotte (+2), plat unique, féculent compris (+2), cuisson autonome ≥ 30 min (+1),
 * préparation ≤ 25 min (+1), fiche prévue pour 6 assiettes ou plus (+1), sans œuf (+1 : le conjoint
 * et les invités allergiques peuvent en manger). Un plat d'assemblage (bases du batch) ne se multiplie
 * pas sans recuire ses bases : 0.
 */
export function shareScore(r: ShareRecipe): { score: number; reasons: ShareReason[] } {
  if (r.batch_cooking === false && r.ingredients.some((i) => !!i.base)) return { score: 0, reasons: [] };
  const reasons: ShareReason[] = [];
  let score = 0;
  if (OVEN_APPLIANCES.includes(r.appliance) || r.appliance === "cocotte_doufeu") { score += 2; reasons.push("four"); }
  if (r.starch_included) { score += 2; reasons.push("plat_unique"); }
  if (r.temps_cuisson_autonome_min >= 30) { score += 1; reasons.push("cuit_seul"); }
  if (r.prep_active_min <= 25) { score += 1; reasons.push("rapide"); }
  if (r.servings_famille >= 6) { score += 1; reasons.push("grande_tablee"); }
  if (r.egg_status === "aucun") { score += 1; reasons.push("partageable"); }
  return { score, reasons };
}

/** Seuil pour être mis en avant « À partager ». */
export const SHARE_MIN_SCORE = 4;

/**
 * Candidats d'un repas invités : les plats compatibles du créneau (mêmes contraintes dures que le menu),
 * les plus faciles à partager d'abord ; l'ordre du menu départage. `shareable` : au-dessus du seuil.
 */
export function shareCandidates<T extends { recipe: ShareRecipe & { id: number } }>(
  candidates: readonly T[],
): (T & { score: number; reasons: ShareReason[]; shareable: boolean })[] {
  return candidates
    .map((c, i) => ({ c, i, ...shareScore(c.recipe) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ c, score, reasons }) => ({ ...c, score, reasons, shareable: score >= SHARE_MIN_SCORE }));
}

// --- Alléger les autres repas du jour ---

export const LIGHTEN_NOTE_PREFIX = "Allégé pour le repas invités";

/**
 * Option « alléger les autres repas » d'un repas invités : les autres repas principaux du jour passent au bas
 * de la fourchette de féculents et sans matière grasse ajoutée (les lipides du jour restent dans 70–80 g :
 * ils sont rattrapés au repas invités). Les protéines ne bougent jamais. Rien n'est allégé quand l'effort
 * prime : Jour Rouge, fenêtre post-effort, séance dure dans les 24 h (cadre Riché), plancher d'énergie
 * (appoint de féculents) ou repas déjà passé. Fonction pure : renvoie un nouveau plan.
 */
export function lightenForGuests(plan: DayPlan, meal: Pick<GuestMeal, "date" | "slot" | "lighten">): DayPlan {
  if (!meal.lighten || meal.date !== plan.date) return plan;
  const name = guestMealName(meal);
  const intakes = plan.intakes.map((i) => {
    if (i.kind === meal.slot || (i.kind !== "petit_dejeuner" && i.kind !== "dejeuner" && i.kind !== "diner")) return i;
    if (i.locked || i.postEffort || i.riche?.preEffort || i.riche?.raceSoon) return i;
    const color = i.kind === "diner" ? plan.dinnerColor : plan.lunchColor;
    if (color === "rouge") return i;
    if (i.starch && (i.starch.topUpG ?? 0) > 0) return i;
    const starch = i.starch ? { ...i.starch, value: Math.min(i.starch.value, i.starch.range[0]) } : i.starch;
    const what = i.starch ? "féculents au bas de la fourchette, ni huile ni beurre ajoutés" : "ni huile ni beurre ajoutés";
    return { ...i, starch, notes: [...i.notes, `${LIGHTEN_NOTE_PREFIX} du ${name} : ${what} (protéines inchangées)`] };
  });
  return { ...plan, intakes };
}
