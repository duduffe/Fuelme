import type { DayPlan, Intake, IntakeKind } from "./dayPlan";
import { easySession } from "./easySession";
import { plateOf, type PlateRecipe } from "./plate";
import type { SessionEval } from "./sessions";
import { clock, fromMinutes, isoWeekday, toMinutes, type HHMM, type IsoDate, type LocalNow } from "./time";
import type { MealSlot } from "./types";

/** Séances qui peuvent encore être annulées ou déplacées : prévues aujourd'hui, ou demain matin (avant 10 h). */
export function zappable(today: DayPlan, tomorrow: DayPlan): SessionEval[] {
  const planned = (e: SessionEval) => e.workout.status === "planned";
  return [...today.sessions.filter(planned), ...tomorrow.sessions.filter((e) => planned(e) && e.start < "10:00")];
}

export const SURPRISE_GROUPS = ["Ma séance", "Mon repas", "Mon batch", "Ma forme", "Mon lieu de travail"] as const;
export type SurpriseGroup = (typeof SURPRISE_GROUPS)[number];

/** Ce qui peut arriver, en une ligne. `id` : ce que porte le bouton. */
export interface SurpriseChoice {
  id: string;
  label: string;
  group: SurpriseGroup;
  /** Une seule précision avant la réponse (l'heure, avec ou sans la famille). */
  options?: { id: string; label: string }[];
}

export const SURPRISE_RULES = {
  /** Séance déplacée : entre ces heures. */
  firstSessionHour: 6,
  lastSessionHour: 20,
  lunchBreak: "12:30" as HHMM,
  /** Repas décalé : à partir de quand le proposer, et jusqu'à quelle heure le prendre. */
  late: { dejeuner: { from: "10:30", last: "15:30" }, diner: { from: "16:30", last: "22:00" } },
  lateStepMin: 30,
  /** Petit-déjeuner oublié : proposé une demi-heure après son heure ; passé 11 h, il se répartit sur la journée. */
  breakfastGraceMin: 30,
  breakfastUntil: "11:00" as HHMM,
  /** Mauvaise nuit : se dit le matin, ou en début d'après-midi. */
  nightUntil: "15:00" as HHMM,
  dinnerOutUntil: "21:00" as HHMM,
  /** Un repas prévu depuis ce temps-là est mangé, même s'il n'est pas noté. */
  eatenAfterMin: 20,
} as const;

/** « 1800 » pour un bouton (les deux-points séparent ses champs), et retour. */
export const timeKey = (t: HHMM) => t.replace(":", "");
export const fromTimeKey = (k: string): HHMM | null => (/^([01]\d|2[0-3])[0-5]\d$/.test(k) ? `${k.slice(0, 2)}:${k.slice(2)}` : null);

/**
 * Heures proposées pour une séance déplacée, tant qu'elles sont à venir : les heures pleines, la pause de midi, et
 * l'heure d'avant si elle a déjà bougé.
 */
export function moveTimes(e: SessionEval, now: LocalNow): HHMM[] {
  const all = new Set<HHMM>([SURPRISE_RULES.lunchBreak, ...(e.workout.movedFrom ? [e.workout.movedFrom] : [])]);
  for (let h = SURPRISE_RULES.firstSessionHour; h <= SURPRISE_RULES.lastSessionHour; h++) all.add(fromMinutes(h * 60));
  return [...all].filter((t) => t !== e.start && (e.workout.date !== now.date || t > now.time)).sort();
}

/** Heures proposées pour un repas décalé : les demi-heures après son heure prévue. */
export function lateTimes(i: Pick<Intake, "time">, slot: "dejeuner" | "diner", now: LocalNow): HHMM[] {
  const step = SURPRISE_RULES.lateStepMin;
  const out: HHMM[] = [];
  for (let t = Math.floor(Math.max(toMinutes(i.time), toMinutes(now.time)) / step) * step + step; t <= toMinutes(SURPRISE_RULES.late[slot].last); t += step) out.push(fromMinutes(t));
  return out;
}

/** Prochain déjeuner ou dîner du jour pas encore noté. */
export const nextMain = (plan: DayPlan, now: LocalNow, logged: ReadonlySet<string>): Intake | undefined =>
  plan.intakes.find((i) => (i.kind === "dejeuner" || i.kind === "diner") && !logged.has(i.kind) && now.time < SURPRISE_RULES.late[i.kind].last);

export interface SurpriseState {
  /** Prises déjà notées aujourd'hui. */
  logged?: ReadonlySet<string>;
  /** Le resto de ce soir est déjà noté. */
  dinnerOut?: boolean;
  /** Batch de la semaine pas encore fait (`late` : son heure est passée), et les autres moments possibles. */
  batch?: { late: boolean; slots: { date: IsoDate; time: HHMM; label: string }[] } | null;
}

/** « Un imprévu ? » : la même liste sur le site et sur Telegram, une ligne par situation, seulement ce qui peut encore arriver. */
export function surpriseChoices(plan: DayPlan, tomorrow: DayPlan, now: LocalNow, state: SurpriseState = {}): SurpriseChoice[] {
  const logged = state.logged ?? new Set<string>();
  const out: SurpriseChoice[] = [];
  const add = (group: SurpriseGroup, id: string, label: string, options?: SurpriseChoice["options"]) => out.push({ id, label, group, ...(options ? { options } : {}) });
  const intake = (kind: IntakeKind) => plan.intakes.find((i) => i.kind === kind && !logged.has(kind));

  for (const e of zappable(plan, tomorrow).filter((x) => x.category !== "commute")) {
    const today = e.workout.date === plan.date;
    const late = today && e.start <= now.time;
    add("Ma séance", `zap:${e.workout.id}`, `${late ? "Séance pas faite" : `Séance annulée${today ? "" : " demain"}`} : ${e.workout.title}, ${clock(e.start)}`);
    const times = moveTimes(e, now);
    if (times.length) add("Ma séance", `move:${e.workout.id}`, `Séance à une autre heure${today ? "" : " demain"} : ${e.workout.title}`, times.map((t) => ({ id: `move:${e.workout.id}:${timeKey(t)}`, label: clock(t) })));
    if (e.workout.eased) add("Ma séance", `full:${e.workout.id}`, `Je fais ma séance complète : ${e.workout.eased.title}`);
  }
  for (const e of [...plan.sessions, ...tomorrow.sessions])
    if (e.workout.status === "skipped") add("Ma séance", `unzap:${e.workout.id}`, `Finalement, je la fais : ${e.workout.title}${e.workout.date === plan.date ? "" : " demain"}, ${clock(e.start)}`);

  const breakfast = intake("petit_dejeuner");
  const lunch = intake("dejeuner");
  const dinner = intake("diner");
  if (breakfast && !plan.isTravelDay && toMinutes(now.time) >= toMinutes(breakfast.time) + SURPRISE_RULES.breakfastGraceMin && now.time < SURPRISE_RULES.late.dejeuner.last)
    add("Mon repas", "skip:petit_dejeuner", "Je n'ai pas pris mon petit-déjeuner");
  for (const [slot, i, label] of [["dejeuner", lunch, "Je déjeune plus tard"], ["diner", state.dinnerOut ? undefined : dinner, "Je dîne plus tard"]] as const) {
    if (!i || now.time < SURPRISE_RULES.late[slot].from) continue;
    const times = lateTimes(i, slot, now);
    if (times.length) add("Mon repas", `late:${slot}`, label, times.map((t) => ({ id: `late:${slot}:${timeKey(t)}`, label: clock(t) })));
  }
  const next = nextMain(plan, now, logged);
  if (next && !plan.isTravelDay && !(next.kind === "diner" && state.dinnerOut)) add("Mon repas", `ko:${next.kind}`, `Pas de ${next.kind === "dejeuner" ? "déjeuner" : "dîner"} : plat raté, oublié, ingrédient manquant`);
  if (state.dinnerOut) add("Mon repas", "out:non", "Finalement, je dîne à la maison");
  else if (dinner && !plan.isTravelDay && now.time < SURPRISE_RULES.dinnerOutUntil)
    add("Mon repas", "out", "Resto ce soir", [{ id: "out:famille", label: "Avec la famille" }, { id: "out:seule", label: "Sans la famille" }]);
  add("Mon repas", "other", "J'ai mangé autre chose que prévu");

  if (state.batch?.slots.length)
    add("Mon batch", "batch", state.batch.late ? "Batch pas fait : le replacer" : "Batch à un autre moment", state.batch.slots.map((s) => ({ id: `batch:${s.date}:${timeKey(s.time)}`, label: s.label })));

  if (now.time < SURPRISE_RULES.nightUntil && !plan.sessions.some((e) => e.workout.eased || e.workout.coach?.recovery)) add("Ma forme", "night", "Très mauvaise nuit");
  add("Ma forme", "feel:faim", "J'ai faim");
  add("Ma forme", "feel:fatigue", "Je suis à plat");

  if (isoWeekday(plan.date) > 5) return out;
  const place = "Mon lieu de travail" as const;
  if (plan.isOfficeDay || plan.isTravelDay || plan.isLeaveDay) add(place, "office:tt", "Je travaille à la maison");
  if (!plan.isOfficeDay) add(place, "office:bureau", "Je vais au bureau");
  if (plan.commute) {
    if (plan.commute === "voiture") add(place, "commute:velotaf", "J'y vais à vélo");
    else add(place, "commute:voiture", "J'y vais en voiture");
  }
  if (!plan.isLeaveDay) add(place, "office:conges", "Je suis en congés");
  if (!plan.isTravelDay) add(place, "office:deplacement", "Je suis en déplacement");
  return out;
}

/** Une séance du jour a une version facile à donner. */
export const canEase = (plan: DayPlan, now: LocalNow): SessionEval[] => plan.sessions.filter((e) => e.start > now.time && easySession(e.workout) !== null);

const INTAKE_NAME: Record<IntakeKind, string> = {
  petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation", diner: "dîner",
  tampon: "en-cas", tampon_seance: "shaker d'avant séance", shaker: "shaker", pont: "boisson entre les deux séances",
};
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** « Déjeuner à 12 h 30, collation à 16 h, shaker à 18 h 40, dîner à 19 h 30. » : ce qui reste à prendre, avec ses heures. */
export function remainingLine(plan: DayPlan, after: HHMM, logged: ReadonlySet<string>): string | null {
  const rest = plan.intakes.filter((i) => i.time >= after && !logged.has(i.kind)).map((i) => `${INTAKE_NAME[i.kind]} à ${clock(i.time)}`);
  return rest.length ? `${capital(rest.join(", "))}.` : null;
}

/** Repas du jour déjà pris : notés, ou dont l'heure est passée (la journée ne se note qu'une fois, le soir). */
export const eatenBy = (plan: DayPlan, now: LocalNow, logged: ReadonlySet<string>): Set<string> =>
  new Set([...logged, ...plan.intakes.filter((i) => toMinutes(i.time) + SURPRISE_RULES.eatenAfterMin <= toMinutes(now.time)).map((i) => i.kind)]);

const DRINKS: Partial<Record<IntakeKind, string>> = {
  tampon: "ton en-cas d'avant la séance", tampon_seance: "ton shaker d'avant la séance", shaker: "ton shaker d'après la séance", pont: "ta boisson entre les deux séances",
};

/** Part de la boîte à manger quand elle est déjà remplie : la fraction simple la plus proche. */
const SHARES: readonly (readonly [number, string])[] = [[1 / 4, "le quart"], [1 / 3, "le tiers"], [1 / 2, "la moitié"], [2 / 3, "les deux tiers"], [3 / 4, "les trois quarts"]];
const SMALL_LEFTOVER = 0.88;
const gramsOf = (text: string) => Number(/^(\d+) g/.exec(text)?.[1] ?? 0);
/** « 220 g de patate douce rôtie » : « ta patate douce ». */
const nameOf = (text: string) => text.replace(/^\d+ g (?:de |d')/, "").replace(/\s+(?:rôtie?s?|cuite?s?|vapeur)\b.*$/, "");
/** `null` : la part à laisser est trop petite pour en parler. `tonight` : il y a un féculent au dîner, le reste le remplace. */
function boxLine(was: string, is: string, tonight: boolean): string | null {
  const share = gramsOf(is) / Math.max(1, gramsOf(was));
  if (share >= SMALL_LEFTOVER) return share > 1 / SMALL_LEFTOVER ? "Déjeuner : mange toute ta boîte." : null;
  const part = SHARES.reduce((best, s) => (Math.abs(s[0] - share) < Math.abs(best[0] - share) ? s : best));
  return `Déjeuner : mange ${part[1]} du féculent de ta boîte (${nameOf(was)}). ${tonight ? "Le reste remplace le féculent de ce soir." : "Laisse le reste."}`;
}

/**
 * Ce que change à table une séance annulée ou rétablie : le poids du féculent réellement dans l'assiette, et les boissons.
 * Ni couleur, ni sigle. `skip` : repas déjà mangés. `label` : comment nommer chaque repas. `packed` : la boîte du midi est
 * déjà remplie, on en mange une part au lieu de la repeser.
 */
export function sessionChangeLines(before: DayPlan, after: DayPlan, dishes: Partial<Record<MealSlot, PlateRecipe>>, skip: ReadonlySet<string>, label: Record<"dejeuner" | "diner", string>, packed = false): string[] {
  const out: string[] = [];
  let boxLeft = false;
  for (const slot of ["dejeuner", "diner"] as const) {
    const [b, a] = [before, after].map((p) => p.intakes.find((i) => i.kind === slot));
    if (!a || !b || skip.has(slot)) continue;
    const [was, is] = [b, a].map((i) => plateOf(i, dishes[slot]).starch);
    if (!was || !is || was === is) continue;
    if (slot === "dejeuner" && packed) {
      const dinner = skip.has("diner") ? null : starchLine(after, "diner", dishes.diner);
      const line = boxLine(was, is, dinner !== null);
      if (line) out.push(line);
      boxLeft = line !== null && gramsOf(is) < gramsOf(was);
      // Le reste de la boîte sert déjà ce soir : rien d'autre à dire du dîner.
    } else if (slot !== "diner" || !boxLeft) out.push(`${label[slot]} : ${is} au lieu de ${was.split(" de ")[0]}.`);
  }
  const count = (p: DayPlan, kind: string) => p.intakes.filter((i) => i.kind === kind).length;
  for (const [kind, name] of Object.entries(DRINKS)) {
    const more = count(after, kind) - count(before, kind);
    if (more !== 0) out.push(more < 0 ? `Plus besoin de ${name}.` : `Prévois aussi ${name}.`);
  }
  const bottles = after.intraFueling.length - before.intraFueling.length;
  if (bottles !== 0) out.push(bottles < 0 ? "Plus besoin de ta gourde." : "Prévois aussi ta gourde.");
  return out;
}

/** Féculents d'un repas, comme on les pose dans l'assiette : pour dire ce qui reste vrai après un changement. */
export const starchLine = (plan: DayPlan, slot: "dejeuner" | "diner", dish: PlateRecipe): string | null => {
  const i = plan.intakes.find((x) => x.kind === slot);
  return i ? plateOf(i, dish).starch : null;
};
