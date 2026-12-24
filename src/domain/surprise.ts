import type { DayPlan, IntakeKind } from "./dayPlan";
import { plateOf, type PlateRecipe } from "./plate";
import type { SessionEval } from "./sessions";
import { clock, isoWeekday, type LocalNow } from "./time";
import type { MealSlot } from "./types";

/** Séances qui peuvent encore être annulées : prévues aujourd'hui, ou demain matin (avant 10 h). */
export function zappable(today: DayPlan, tomorrow: DayPlan): SessionEval[] {
  const planned = (e: SessionEval) => e.workout.status === "planned";
  return [...today.sessions.filter(planned), ...tomorrow.sessions.filter((e) => planned(e) && e.start < "10:00")];
}

/** Ce qui peut arriver, en une ligne. `id` : ce que porte le bouton. */
export interface SurpriseChoice {
  id: string;
  label: string;
}

/** « Un imprévu ? » : la même liste sur le site et sur Telegram, une ligne par situation. */
export function surpriseChoices(plan: DayPlan, tomorrow: DayPlan, now: LocalNow): SurpriseChoice[] {
  const out: SurpriseChoice[] = zappable(plan, tomorrow).filter((e) => e.category !== "commute").map((e) => {
    const today = e.workout.date === plan.date;
    const what = today && e.start <= now.time ? "Séance pas faite" : `Séance annulée${today ? "" : " demain"}`;
    return { id: `zap:${e.workout.id}`, label: `${what} : ${e.workout.title}, ${clock(e.start)}` };
  });
  for (const e of [...plan.sessions, ...tomorrow.sessions])
    if (e.workout.status === "skipped") out.push({ id: `unzap:${e.workout.id}`, label: `Finalement, je la fais : ${e.workout.title}${e.workout.date === plan.date ? "" : " demain"}, ${clock(e.start)}` });
  out.push(
    { id: "other", label: "Je mange autre chose que prévu" },
    { id: "sos", label: "Rien de prêt à manger" },
    { id: "feel:faim", label: "J'ai faim" },
    { id: "feel:fatigue", label: "Je suis à plat" },
  );
  if (isoWeekday(plan.date) > 5) return out;
  if (plan.isOfficeDay || plan.isTravelDay) out.push({ id: "office:tt", label: "Je travaille à la maison" });
  if (!plan.isOfficeDay) out.push({ id: "office:bureau", label: "Je vais au bureau" });
  if (plan.commute) out.push(plan.commute === "voiture" ? { id: "commute:velotaf", label: "J'y vais à vélo" } : { id: "commute:voiture", label: "J'y vais en voiture" });
  if (!plan.isTravelDay) out.push({ id: "office:deplacement", label: "Je suis en déplacement" });
  return out;
}

const DRINKS: Partial<Record<IntakeKind, string>> = {
  tampon: "ton en-cas d'avant la séance", tampon_seance: "ton shaker d'avant la séance", shaker: "ton shaker d'après la séance", pont: "ta boisson entre les deux séances",
};

/**
 * Ce que change à table une séance annulée ou rétablie : le poids du féculent réellement dans l'assiette, et les boissons.
 * Ni couleur, ni sigle. `skip` : repas déjà mangés. `label` : comment nommer chaque repas.
 */
export function sessionChangeLines(before: DayPlan, after: DayPlan, dishes: Partial<Record<MealSlot, PlateRecipe>>, skip: ReadonlySet<string>, label: Record<"dejeuner" | "diner", string>): string[] {
  const out: string[] = [];
  for (const slot of ["dejeuner", "diner"] as const) {
    const [b, a] = [before, after].map((p) => p.intakes.find((i) => i.kind === slot));
    if (!a || !b || skip.has(slot)) continue;
    const [was, is] = [b, a].map((i) => plateOf(i, dishes[slot]).starch);
    if (was && is && was !== is) out.push(`${label[slot]} : ${is} au lieu de ${was.split(" de ")[0]}.`);
  }
  const count = (p: DayPlan, kind: string) => p.intakes.filter((i) => i.kind === kind).length;
  for (const [kind, name] of Object.entries(DRINKS)) {
    const more = count(after, kind) - count(before, kind);
    if (more !== 0) out.push(more < 0 ? `Plus besoin de ${name}.` : `Reprends ${name}.`);
  }
  const bottles = after.intraFueling.length - before.intraFueling.length;
  if (bottles !== 0) out.push(bottles < 0 ? "Plus besoin de ta gourde." : "Reprends ta gourde.");
  return out;
}
