import type { Recipe } from "./recipe.schema";
import { lineFactor, type BaseNeedLike, type Preparation } from "./shopping";
import { keepDays } from "./riche";
import { addDays, daysBetween, type IsoDate } from "./time";

/**
 * Bases du batch (`kind: "base"`) et plats qui les utilisent (lignes d'ingrédients `base`).
 * Contrôles qui demandent le catalogue entier (une recette seule ne suffit pas) :
 * - la base référencée existe et est bien une base ;
 * - allergie : un plat qui utilise une base « Sans conjoint » est lui-même « Sans conjoint » ;
 * - une base utilisée par des plats ne peut ni redevenir un plat, ni changer d'identifiant, ni passer
 *   « Sans conjoint » tant qu'un plat partageable l'utilise.
 */
export interface CatalogEntry {
  slug: string;
  title: string;
  kind: Recipe["kind"];
  egg_status: Recipe["egg_status"];
  /** Slugs des bases utilisées (plats). */
  bases: readonly string[];
}

export interface RefIssue {
  path: (string | number)[];
  message: string;
}

export const basesOf = (r: Pick<Recipe, "ingredients">): string[] => [...new Set(r.ingredients.map((i) => i.base).filter((b): b is string => !!b))];

export const catalogEntry = (r: Pick<Recipe, "slug" | "title" | "kind" | "egg_status" | "ingredients">): CatalogEntry => ({
  slug: r.slug,
  title: r.title,
  kind: r.kind,
  egg_status: r.egg_status,
  bases: basesOf(r),
});

/** Bases utilisées par la recette : présentes, de type base, et compatibles avec son statut œufs. */
export function baseReferenceIssues(
  r: Pick<Recipe, "kind" | "egg_status" | "ingredients">,
  catalog: ReadonlyMap<string, CatalogEntry>,
): RefIssue[] {
  const out: RefIssue[] = [];
  let eggBase: CatalogEntry | null = null;
  r.ingredients.forEach((ing, idx) => {
    if (!ing.base || r.kind === "base") return;
    const b = catalog.get(ing.base);
    if (!b) out.push({ path: ["ingredients", idx, "base"], message: `Base « ${ing.base} » introuvable : crée-la ou importe-la d'abord` });
    else if (b.kind !== "base") out.push({ path: ["ingredients", idx, "base"], message: `« ${b.title} » n'est pas une base` });
    else if (b.egg_status === "athlete_seule") eggBase ??= b;
  });
  if (eggBase && r.egg_status !== "athlete_seule")
    out.push({
      path: ["egg_status"],
      message: `Utilise la base « ${(eggBase as CatalogEntry).title} », qui contient des œufs : statut « Sans conjoint (autres plats avec œufs) » obligatoire (allergie conjoint)`,
    });
  return out;
}

/**
 * Modification d'une base (`before` → `after`) face aux plats qui l'utilisent (`dependents`, hors
 * plats remplacés dans le même import) : redevenir un plat, changer d'identifiant ou passer « Sans
 * conjoint » alors qu'un plat partageable l'utilise est refusé.
 */
export function baseChangeIssues(
  before: Pick<CatalogEntry, "slug" | "kind">,
  after: Pick<Recipe, "slug" | "kind" | "egg_status">,
  dependents: readonly Pick<CatalogEntry, "title" | "egg_status">[],
): RefIssue[] {
  if (before.kind !== "base" || dependents.length === 0) return [];
  const names = dependents.slice(0, 5).map((d) => `« ${d.title} »`).join(", ") + (dependents.length > 5 ? "…" : "");
  const out: RefIssue[] = [];
  if (after.kind !== "base") out.push({ path: ["kind"], message: `Base utilisée par ${names} : elle doit rester une base` });
  if (after.slug !== before.slug) out.push({ path: ["slug"], message: `Base utilisée par ${names} : identifiant non modifiable` });
  const shared = dependents.filter((d) => d.egg_status !== "athlete_seule");
  if (after.egg_status === "athlete_seule" && shared.length > 0)
    out.push({
      path: ["egg_status"],
      message: `Base utilisée par des plats partageables (${shared.slice(0, 5).map((d) => `« ${d.title} »`).join(", ")}) : passe-les d'abord en « Sans conjoint »`,
    });
  return out;
}

/** Plats qui utilisent la base `slug`. */
export const dependentsOf = (slug: string, catalog: Iterable<CatalogEntry>): CatalogEntry[] =>
  [...catalog].filter((e) => e.kind === "plat" && e.bases.includes(slug));

// ---------------------------------------------------------------------------------------------
// Besoins de la semaine : grammes cuits par base, frigo / congélateur
// ---------------------------------------------------------------------------------------------

type RecipeWithId = Recipe & { id: number };

export interface BaseNeed extends BaseNeedLike {
  base: RecipeWithId;
  /** Grammes cuits nécessaires sur la semaine (batch + mini-batch, arrondis à 10 g au-dessus). */
  cookedG: number;
  /** Multiplicateur des ingrédients de la base (semaine entière) : `cookedG / base_yield_g`. */
  factor: number;
  /** Batch : portions servies dans la durée de conservation (frigo, ou sous vide au frigo). */
  fridgeG: number;
  /** Batch : portions servies au-delà (ou base congelée) : au congélateur, à sortir la veille. */
  freezerG: number;
  /**
   * Jours d'utilisation depuis le congélateur (décongélation la veille au soir). Jour d'utilisation =
   * jour du repas, ou la veille pour une boîte bureau d'un plat d'assemblage (assemblée la veille au soir).
   */
  frozenDates: IsoDate[];
  /** Grammes à sortir du congélateur la veille au soir, par jour d'utilisation (arrondis à 10 g au-dessus). */
  frozenByDate: Record<IsoDate, number>;
  /** Grammes gardés au frigo, par jour d'utilisation (même arrondi). */
  fridgeByDate: Record<IsoDate, number>;
  /** Mini-batch du mercredi soir : grammes cuits pour les repas du jeudi au dimanche (0 : aucun). */
  midweekG: number;
  /** Jours d'utilisation servis par le mini-batch (après le mercredi). */
  midweekDates: IsoDate[];
  /** Grammes du mini-batch, par jour d'utilisation (un sachet chacun, même arrondi). */
  midweekByDate: Record<IsoDate, number>;
  /** Plats de la semaine qui utilisent la base. */
  users: string[];
}

/** Grammes cuits au batch du dimanche (hors mini-batch). */
export const batchG = (n: Pick<BaseNeed, "fridgeG" | "freezerG">) => n.fridgeG + n.freezerG;

const up10 = (g: number) => (g > 0 ? Math.ceil(g / 10 - 1e-9) * 10 : 0);

/**
 * Capacité d'un appareil : la fiche d'une base décrit UNE cuisson (appareil plein, `base_yield_g` cuits).
 * On peut la charger jusqu'à +25 % ; au-delà, il faut une cuisson de plus (même travail, même durée).
 */
export const BASE_ROUND_STRETCH = 1.25;
export const cookingRounds = (base: Pick<Recipe, "base_yield_g">, cookedG: number): number =>
  base.base_yield_g ? Math.max(1, Math.ceil(cookedG / (base.base_yield_g * BASE_ROUND_STRETCH) - 1e-9)) : 1;

/**
 * Base dont la quantité dépasse une fournée : cuissons supplémentaires ajoutées comme tâches (même
 * travail, même durée, même appareil). Partagé par le plan du batch et l'estimation du générateur de menu.
 */
export function withCookingRounds<T extends { appliance?: Recipe["appliance"]; prep_active_min?: number; temps_cuisson_autonome_min?: number; oven_temp_c?: number | null; extra_tasks?: Recipe["extra_tasks"]; base_yield_g?: number | null }>(
  base: T,
  cookedG: number,
): T {
  const rounds = cookingRounds({ base_yield_g: base.base_yield_g ?? null }, cookedG);
  if (rounds <= 1 || base.appliance === undefined) return base;
  return {
    ...base,
    extra_tasks: [
      ...(base.extra_tasks ?? []),
      ...Array.from({ length: rounds - 1 }, (_, i) => ({
        label: `${i + 2}e cuisson (quantité au-delà d'une fournée)`, appliance: base.appliance!,
        prep_active_min: base.prep_active_min ?? 0, temps_cuisson_autonome_min: base.temps_cuisson_autonome_min ?? 0, oven_temp_c: base.oven_temp_c ?? null,
      })),
    ],
  };
}

/** Mini-batch : cuisson autonome au plus 2 h (le mercredi soir, après le retour du bureau). */
export const MIDWEEK_MAX_AUTONOMOUS_MIN = 120;

export interface MidweekInput {
  /** Minutes de cuisine libres le mercredi soir, une fois le dîner et la boîte de jeudi comptés. */
  availableMin: number;
  /** Bases laissées au mercredi, décidé aux courses : le partage ne dépend plus du temps libre. */
  decided?: readonly string[];
}

/** Base éligible au mini-batch : protéine ou légumes (les sauces se gardent), cuisson autonome courte, pas « congélateur ». */
export const midweekEligible = (b: Pick<Recipe, "base_type" | "temps_cuisson_autonome_min" | "storage">) =>
  (b.base_type === "proteine" || b.base_type === "legume") && b.storage?.mode !== "congelateur" && b.temps_cuisson_autonome_min <= MIDWEEK_MAX_AUTONOMOUS_MIN;

/**
 * Bases à préparer au batch (`batchDay`, la veille du lundi `weekStart`) pour les plats de la semaine.
 * Grammes d'une ligne base = quantité × facteur foyer du plat (comme un ingrédient), répartis sur
 * ses repas au prorata des présents. Une portion servie au-delà de la conservation de la base
 * (`keepDays` : fiche plafonnée par le cadre Riché, compté depuis le batch) part au congélateur ;
 * base « congélateur » : tout.
 *
 * Mini-batch du mercredi (`midweek`, étape 4 bis) : les portions utilisées du jeudi au dimanche (une
 * boîte bureau du jeudi, assemblée mercredi soir, reste donc au batch du dimanche) des bases
 * protéines et légumes sont cuites le mercredi soir si le temps libre du soir le permet (travail de
 * la base × nombre de cuissons ≤ minutes restantes ; protéines d'abord, puis les bases qui éviteraient le congélateur) ;
 * seules les portions qui se gardent depuis le mercredi passent au mini-batch, le reste ne change pas.
 */
export function baseNeeds(
  preparations: readonly Preparation[],
  recipes: readonly RecipeWithId[],
  weekStart: IsoDate,
  midweek?: MidweekInput,
  batchDay: IsoDate = addDays(weekStart, -1),
): BaseNeed[] {
  const bySlug = new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const wednesday = addDays(weekStart, 2);
  const acc = new Map<string, { portions: Map<IsoDate, number>; users: Set<string> }>();
  for (const p of preparations)
    for (const ing of p.recipe.ingredients) {
      const base = ing.base ? bySlug.get(ing.base) : undefined;
      if (!base || base.base_yield_g === null) continue;
      const grams = ing.quantity * lineFactor(p, ing);
      const a = acc.get(base.slug) ?? { portions: new Map<IsoDate, number>(), users: new Set<string>() };
      a.users.add(p.recipe.title);
      const meals = p.meals?.length ? p.meals : [{ date: weekStart, slot: "diner" as const, weight: 1 }];
      const total = meals.reduce((s, m) => s + m.weight, 0);
      for (const m of meals) {
        const g = grams * (total > 0 ? m.weight / total : 1 / meals.length);
        // Jour d'utilisation : la veille au soir pour une boîte bureau (la base doit être prête, décongelée).
        const use = m.useDate ?? m.date;
        if (g > 0) a.portions.set(use, (a.portions.get(use) ?? 0) + g);
      }
      acc.set(base.slug, a);
    }

  // Mini-batch : jours du jeudi au dimanche qui se gardent depuis le mercredi, puis choix glouton dans le temps libre.
  const midweekDays = new Map<string, IsoDate[]>();
  if (midweek && (midweek.decided || midweek.availableMin > 0)) {
    const candidates = [...acc.entries()]
      .map(([slug, a]) => {
        const base = bySlug.get(slug)!;
        const keep = keepDays(base) ?? Infinity;
        const days = [...a.portions.keys()].filter((d) => d > wednesday && daysBetween(wednesday, d) <= keep).sort();
        const avoidsFreezer = days.some((d) => daysBetween(batchDay, d) > keep);
        // Quantité > une cuisson : autant de cuissons à la suite (travail et durée × n).
        const rounds = cookingRounds(base, days.reduce((s, d) => s + (a.portions.get(d) ?? 0), 0));
        return { slug, base, days, avoidsFreezer, rounds };
      })
      .filter((c) => c.days.length > 0 && (midweek.decided ? midweek.decided.includes(c.slug) : midweekEligible(c.base) && c.base.temps_cuisson_autonome_min * c.rounds <= MIDWEEK_MAX_AUTONOMOUS_MIN))
      .sort(
        (x, y) =>
          Number(y.base.base_type === "proteine") - Number(x.base.base_type === "proteine") ||
          Number(y.avoidsFreezer) - Number(x.avoidsFreezer) ||
          x.slug.localeCompare(y.slug),
      );
    let left = midweek.availableMin;
    for (const c of candidates)
      if (midweek.decided || c.base.prep_active_min * c.rounds <= left) {
        left -= c.base.prep_active_min * c.rounds;
        midweekDays.set(c.slug, c.days);
      }
  }

  return [...acc.entries()]
    .map(([slug, a]) => {
      const base = bySlug.get(slug)!;
      const mid = new Set(midweekDays.get(slug) ?? []);
      let fridge = 0;
      let freezer = 0;
      const later = new Map<IsoDate, number>();
      const frozen = new Map<IsoDate, number>();
      const fresh = new Map<IsoDate, number>();
      for (const [date, g] of a.portions) {
        if (mid.has(date)) later.set(date, g);
        // Utilisée le jour du batch (boîte du lundi assemblée dimanche) : jamais congelée.
        else if (date > batchDay && (base.storage?.mode === "congelateur" || daysBetween(batchDay, date) > (keepDays(base) ?? Infinity))) {
          freezer += g;
          frozen.set(date, (frozen.get(date) ?? 0) + g);
        } else {
          fridge += g;
          fresh.set(date, (fresh.get(date) ?? 0) + g);
        }
      }
      const fridgeG = up10(fridge);
      const freezerG = up10(freezer);
      const midweekG = up10([...later.values()].reduce((s, g) => s + g, 0));
      const cookedG = fridgeG + freezerG + midweekG;
      const byDate = (m: ReadonlyMap<IsoDate, number>) => Object.fromEntries([...m.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([d, g]) => [d, up10(g)]));
      const frozenByDate = byDate(frozen);
      return {
        base, cookedG, factor: cookedG / base.base_yield_g!, fridgeG, freezerG, frozenDates: Object.keys(frozenByDate), frozenByDate, fridgeByDate: byDate(fresh),
        midweekG, midweekDates: [...mid].sort(), midweekByDate: byDate(later), users: [...a.users].sort((x, y) => x.localeCompare(y, "fr")),
      };
    })
    .filter((n) => n.cookedG > 0)
    .sort((a, b) => a.base.slug.localeCompare(b.base.slug));
}
