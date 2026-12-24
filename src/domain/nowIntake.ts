import { POST_EFFORT, PRE_EFFORT_BUFFER, PRE_SESSION_BUFFER } from "./constants";
import { intakeLogKeys, type Intake, type IntakeKind } from "./dayPlan";
import { toMinutes, type HHMM } from "./time";

/** Un repas non coché reste proposé 2 h après son heure : c'est aussi l'écart minimal petit-déjeuner → déjeuner. */
export const LATE_MEAL_MIN = 120;

/** Prises d'effort : proposées tant qu'elles servent encore (départ de la séance, fin de la fenêtre post-effort). */
const LATE_EFFORT_MIN: Partial<Record<IntakeKind, number>> = {
  tampon: PRE_EFFORT_BUFFER.leadMin,
  tampon_seance: PRE_SESSION_BUFFER.leadMin,
  shaker: POST_EFFORT.windowMaxMin - POST_EFFORT.shakerOffsetMin,
  pont: 15,
};

/**
 * Rang de la prise de la carte « Maintenant » : la première, dans l'ordre du jour, ni cochée ni périmée ; -1 s'il
 * n'y en a plus. `locked` ne convient pas ici : il passe à vrai dès la minute qui suit l'heure prévue, et un
 * petit-déjeuner de 7 h 50 disparaissait à 7 h 51 au profit du shaker de 10 h 35.
 */
export function nowIntakeIndex(intakes: readonly Pick<Intake, "kind" | "time">[], isLogged: (key: string) => boolean, now: HHMM): number {
  const keys = intakeLogKeys(intakes);
  return intakes.findIndex((i, k) => !isLogged(keys[k]!) && toMinutes(now) <= toMinutes(i.time) + (LATE_EFFORT_MIN[i.kind] ?? LATE_MEAL_MIN));
}
