import { intakeLogKeys, logKeyKind, type DayPlan, type IntakeKind } from "./dayPlan";

/** Clé du mouvement du jour dans la liste à cocher (les prises gardent leur clé de journal). */
export const MOVEMENT_KEY = "mouvement";

/** À faire, fait comme prévu, fait autrement (portion différente ou autre plat), passé pour aujourd'hui. */
export type CheckState = "todo" | "done" | "other" | "skipped";

export interface CheckItem {
  key: string;
  label: string;
  state: CheckState;
}

/** Libellés courts : deux boutons par ligne sur iPhone. */
export const SHORT_LABEL: Record<IntakeKind, string> = {
  petit_dejeuner: "Petit-déj",
  dejeuner: "Déjeuner",
  collation: "Collation",
  diner: "Dîner",
  tampon: "Tampon",
  tampon_seance: "Mini-tampon",
  shaker: "Shaker",
  pont: "Pont liquide",
};

/**
 * Ce que l'Athlète peut cocher dans la journée : chaque prise du plan, puis le mouvement s'il n'est pas
 * couvert par une séance. Les séances n'y sont pas : elles se valident seules avec intervals.icu.
 */
export function checkItems(plan: Pick<DayPlan, "intakes" | "movement">, logs: ReadonlyMap<string, string>): CheckItem[] {
  const keys = intakeLogKeys(plan.intakes);
  const items: CheckItem[] = plan.intakes.map((i, k) => {
    const key = keys[k]!;
    const log = logs.get(key);
    // Deux prises du même type le même jour : l'heure les distingue.
    const repeated = keys.filter((x) => logKeyKind(x) === i.kind).length > 1;
    return { key, label: `${SHORT_LABEL[i.kind]}${repeated ? ` ${i.time}` : ""}`, state: !log ? "todo" : log === "valide" ? "done" : "other" };
  });
  const m = plan.movement;
  if (m.mode !== "covered") items.push({ key: MOVEMENT_KEY, label: "Mouvement", state: m.status === "done" ? "done" : m.status === "skipped" ? "skipped" : "todo" });
  return items;
}
