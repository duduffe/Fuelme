import { eveningWorkMin, isAssembly, type MenuRecipe } from "./menu";
import { formatQuantity } from "./shopping";

/**
 * Tâches de cuisine du soir (étape 5 « bases + assemblages ») : finir ou cuisiner le dîner, assembler
 * la boîte bureau de demain (plat d'assemblage) et sortir du congélateur les portions de bases servies
 * demain. Les minutes se comparent au temps de cuisine du soir (`eveningKitchen`).
 */
export type EveningTaskKind = "decongeler" | "diner" | "boite";

export interface EveningTask {
  kind: EveningTaskKind;
  text: string;
  /** Minutes de cuisine (0 : réchauffage, portion en plus, sortie du congélateur). */
  min: number;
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
}): { tasks: EveningTask[]; totalMin: number } {
  const tasks: EveningTask[] = [];
  for (const b of input.frozenBases)
    if (b.grams > 0) tasks.push({ kind: "decongeler", text: `Sortir ${formatQuantity(b.grams, "g")} de « ${b.title} » du congélateur (pour demain)`, min: 0 });

  const d = input.dinner;
  if (d) {
    const min = eveningWorkMin(d as MenuRecipe);
    if (isAssembly(d as MenuRecipe)) tasks.push({ kind: "diner", text: `Dîner : finir « ${d.title} »${basesLine(d, input.baseTitles)} (≈ ${min} min)`, min });
    else if (d.batch_cooking === false) tasks.push({ kind: "diner", text: `Dîner : cuisiner « ${d.title} » (≈ ${min} min)`, min });
    else tasks.push({ kind: "diner", text: `Dîner : réchauffer « ${d.title} » (plat du batch)`, min: 0 });
  }

  const l = input.tomorrowLunch;
  if (input.tomorrowOffice && l) {
    if (d && l.id === d.id) tasks.push({ kind: "boite", text: `Boîte de demain : mettre une portion de « ${l.title} » de côté ce soir`, min: 0 });
    else if (isAssembly(l as MenuRecipe)) {
      const min = eveningWorkMin(l as MenuRecipe);
      tasks.push({ kind: "boite", text: `Assembler la boîte de demain : « ${l.title} »${basesLine(l, input.baseTitles)} (≈ ${min} min)`, min });
    }
  }
  return { tasks, totalMin: tasks.reduce((s, t) => s + t.min, 0) };
}
