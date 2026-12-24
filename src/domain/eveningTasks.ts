import { BOX_ASSEMBLY_MIN, eveningWorkMin, isAssembly, type MenuRecipe } from "./menu";
import { formatQuantity } from "./shopping";

/**
 * Tâches de cuisine du soir (étape 5 « bases + assemblages ») : finir ou cuisiner le dîner, assembler
 * la boîte bureau de demain (plat d'assemblage) et sortir du congélateur les portions de bases servies
 * demain. Les minutes se comparent au temps de cuisine du soir (`eveningKitchen`).
 */
export type EveningTaskKind = "decongeler" | "diner" | "boite" | "minibatch" | "oeufs";

export interface EveningTask {
  kind: EveningTaskKind;
  text: string;
  /** Version courte, quand le message nomme déjà le plat (Telegram). */
  short?: string;
  /** L'ordre exact, pour la liste des consignes de la journée (`daySteps`). */
  order?: string;
  /** Minutes de cuisine (0 : réchauffage, portion en plus, sortie du congélateur). */
  min: number;
  /** Recette à ouvrir en vue « Cuisiner » (dîner, boîte). */
  recipeId?: number;
}

type TaskRecipe = Pick<MenuRecipe, "id" | "title" | "batch_cooking" | "prep_active_min" | "temps_cuisson_autonome_min" | "ingredients" | "kind">;

const basesLine = (r: TaskRecipe, baseTitles: ReadonlyMap<string, string>) => {
  const names = [...new Set((r.ingredients ?? []).map((i) => i.base).filter((b): b is string => !!b))].map((b) => baseTitles.get(b) ?? b);
  return names.length ? ` avec ${names.map((n) => `« ${n} »`).join(", ")}` : "";
};

export function eveningTasks(input: {
  dinner: TaskRecipe | null;
  tomorrowLunch: TaskRecipe | null;
  /** Demain au Bureau : la boîte du déjeuner se prépare ce soir. */
  tomorrowOffice: boolean;
  /** Portions de bases servies demain depuis le congélateur. */
  frozenBases: readonly { title: string; grams: number }[];
  /** Titres des bases par slug. */
  baseTitles: ReadonlyMap<string, string>;
  /** Mini-batch de ce soir (mercredi) : bases à cuire pour les repas du jeudi au dimanche. */
  midweekTonight?: readonly { title: string; grams: number; activeMin: number; autonomousMin: number; rounds?: number }[];
  /** Mini-batch demain : bases protéines dont la viande crue doit être au frigo. */
  midweekTomorrowProteins?: readonly string[];
  /** Cuisson du jour de demain dont la viande a été congelée à l'achat (servie à partir du mercredi). */
  tomorrowFrozenMeat?: readonly string[];
  /** Repas de l'Athlète demain (tous créneaux) : œufs durs à cuire la veille. */
  tomorrowMeals?: readonly Pick<TaskRecipe, "title" | "batch_cooking" | "ingredients">[];
}): { tasks: EveningTask[]; totalMin: number } {
  const tasks: EveningTask[] = [];
  for (const b of input.frozenBases)
    if (b.grams > 0) tasks.push({ kind: "decongeler", text: `Sortir ${formatQuantity(b.grams, "g")} de « ${b.title} » du congélateur (pour demain)`, order: `Sors ${formatQuantity(b.grams, "g")} de « ${b.title} » du congélateur et mets-les au frigo.`, min: 0 });

  for (const t of input.tomorrowFrozenMeat ?? [])
    tasks.push({ kind: "decongeler", text: `Sortir du congélateur la viande de « ${t} » (demain), si tu l'as congelée à l'achat`, order: `Sors la viande de « ${t} » du congélateur et mets-la au frigo.`, min: 0 });

  const d = input.dinner;
  if (d) {
    const min = eveningWorkMin(d as MenuRecipe);
    if (isAssembly(d as MenuRecipe)) tasks.push({ kind: "diner", text: `Dîner : finir « ${d.title} »${basesLine(d, input.baseTitles)} (≈ ${min} min)`, short: `À finir avec les bases du batch (≈ ${min} min)`, min, recipeId: d.id });
    else if (d.batch_cooking === false) tasks.push({ kind: "diner", text: `Dîner : cuisiner « ${d.title} » (≈ ${min} min)`, short: `À cuisiner ce soir (≈ ${min} min)`, min, recipeId: d.id });
    else tasks.push({ kind: "diner", text: `Dîner : réchauffer « ${d.title} » (plat du batch)`, short: "À réchauffer (plat du batch)", min: 0, recipeId: d.id });
  }

  for (const m of input.midweekTonight ?? [])
    tasks.push({
      kind: "minibatch",
      text: `Mini-batch : cuire ${formatQuantity(m.grams, "g")} de « ${m.title} » pour jeudi → dimanche (≈ ${m.activeMin} min${m.autonomousMin > 0 ? `, puis ${m.autonomousMin} min de cuisson seule` : ""}${(m.rounds ?? 1) > 1 ? `, en ${m.rounds} fournées` : ""}), puis peser et mettre sous vide`,
      order: `« ${m.title} » : ${formatQuantity(m.grams, "g")}, ${m.activeMin} min de travail${m.autonomousMin > 0 ? ` puis ${m.autonomousMin} min de cuisson` : ""}${(m.rounds ?? 1) > 1 ? `, en ${m.rounds} fournées` : ""}. Pèse, puis mets sous vide pour jeudi à dimanche.`,
      min: m.activeMin,
    });
  if (input.midweekTomorrowProteins?.length)
    tasks.push({
      kind: "minibatch",
      text: `Mini-batch demain (${input.midweekTomorrowProteins.map((t) => `« ${t} »`).join(", ")}) : viande crue au frigo ce soir (la sortir du congélateur si tu l'as congelée)`,
      order: `Sors la viande de ${input.midweekTomorrowProteins.map((t) => `« ${t} »`).join(", ")} du congélateur et mets-la au frigo.`,
      min: 0,
    });

  const l = input.tomorrowLunch;
  if (input.tomorrowOffice && l) {
    // Un plat du batch a déjà sa boîte ; la part à garder d'un plat de ce soir est dite au moment de servir.
    if (d && l.id === d.id) { if (d.batch_cooking === false) tasks.push({ kind: "boite", text: `Boîte de demain : mettre une portion de « ${l.title} » de côté ce soir`, min: 0 }); }
    else if (isAssembly(l as MenuRecipe)) {
      const min = BOX_ASSEMBLY_MIN;
      tasks.push({ kind: "boite", text: `Assembler la boîte de demain : « ${l.title} »${basesLine(l, input.baseTitles)} (≈ ${min} min)`, order: `Assemble ta boîte de demain : « ${l.title} »${basesLine(l, input.baseTitles)}, ${min} min.`, min, recipeId: l.id });
    }
  }
  const eggs = hardBoiledEggs(input.tomorrowMeals ?? []);
  if (eggs)
    tasks.push({ kind: "oeufs", text: `Cuire ${eggs.count > 0 ? `${eggs.count} ` : "les "}œuf${eggs.count === 1 ? "" : "s"} dur${eggs.count === 1 ? "" : "s"} pour demain (${eggs.titles.map((t) => `« ${t} »`).join(", ")}) : 10 min à l'eau bouillante`, order: `Cuis ${eggs.count > 0 ? `${eggs.count} ` : "les "}œuf${eggs.count === 1 ? "" : "s"} dur${eggs.count === 1 ? "" : "s"} : 10 min à l'eau bouillante.`, min: 0 });
  return { tasks, totalMin: tasks.reduce((s, t) => s + t.min, 0) };
}

/**
 * Œufs durs à cuire la veille (Athlète, 12 décembre 2026 : « préviens-moi la veille de faire les œufs durs ») :
 * repas de demain dont le titre annonce des œufs durs et qui ne sortent pas des boîtes du batch.
 */
export function hardBoiledEggs(meals: readonly Pick<TaskRecipe, "title" | "batch_cooking" | "ingredients">[]): { count: number; titles: string[] } | null {
  const hit = meals.filter((r) => /(œ|oe)ufs? durs?/i.test(r.title) && r.batch_cooking === false);
  if (hit.length === 0) return null;
  const count = hit.reduce((n, r) => n + (r.ingredients ?? []).filter((i) => /^(œ|oe)ufs?\b/i.test(i.name ?? "")).reduce((a, i) => a + (i.quantity ?? 0), 0), 0);
  return { count, titles: hit.map((r) => r.title) };
}

/**
 * Titre et sous-titre de la carte « Ce soir » : le titre donne le temps de cuisine PRÉVU (tâches du soir),
 * jamais le temps disponible, qui passe en sous-titre (un « 60 min » en titre se lisait comme une heure de
 * cuisine un soir où il n'y a qu'un plat à réchauffer).
 */
export function eveningHeadline(plannedMin: number, availableMin: number, level: "assemblage" | "cuisine"): { title: string; available: string } {
  const title = plannedMin > 0 ? `Ce soir en cuisine : ${plannedMin} min` : "Ce soir : rien à cuisiner";
  const available = `Temps disponible : ${availableMin} min${level === "cuisine" ? " (cuisson du jour possible)" : ""}`;
  return { title, available };
}
