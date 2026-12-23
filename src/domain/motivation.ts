import { EFFORT_PROTEIN_KINDS, intakeLogKeys, type DayPlan, type Intake } from "./dayPlan";
import { addDays, fromMinutes, toMinutes, weekStart, type HHMM, type IsoDate, type LocalNow } from "./time";

/**
 * Motivation : mantras, séries de réussites et rappels de séance. Tout est déterministe :
 * les mantras viennent d'une liste écrite à la main (et de ceux de l'Athlète), choisis par la date.
 */

export type MantraTheme = "travail" | "seance" | "poids" | "nutrition" | "recuperation" | "ironman";
export type MantraMoment = "matin" | "seance" | "soir";

export interface Mantra {
  theme: MantraTheme | "perso";
  text: string;
}

/**
 * Mantras fournis. Ceux du thème « poids » parlent de régularité et d'entraînement bien nourri,
 * jamais de restriction : sous-manger dégrade la disponibilité énergétique (priorité n° 1).
 * Trois tons se mélangent : coach de triathlon (régularité, récupération), coach de vie (pensées,
 * décisions) et slogan de salle de sport. Phrases originales : ne jamais les attribuer à quelqu'un.
 */
export const MANTRAS: readonly Mantra[] = [
  { theme: "travail", text: "Mon travail me permet de m'entraîner pour un Ironman." },
  { theme: "travail", text: "Je n'ai pas toute la journée pour m'entraîner : j'ai une heure, et je la rends utile." },
  { theme: "travail", text: "Ce boulot finance mon vélo, ma piscine et mon dossard." },
  { theme: "travail", text: "Le bureau est un fait. Ce que j'en pense, c'est moi qui le choisis." },
  { theme: "travail", text: "Le travail paie les factures, l'entraînement paie mes rêves." },
  { theme: "travail", text: "Ordi fermé. Baskets lacées. Go." },
  { theme: "travail", text: "Je profite de l'avantage : un salaire, des horaires, et un Ironman au bout." },
  { theme: "travail", text: "Mon plan s'adapte à ma vie, et c'est pour ça qu'il tient." },
  { theme: "travail", text: "Chaque réunion pénible me rapproche de ma séance du jour." },
  { theme: "travail", text: "Je laisse le boulot au bureau et je garde mon énergie pour moi." },
  { theme: "travail", text: "Le bureau me soûle ? Tant mieux : la séance de ce soir sera ma soupape." },
  { theme: "travail", text: "Je ne travaille pas pour ce poste, je travaille pour ma ligne d'arrivée." },
  { theme: "travail", text: "Avec le vélotaf, même mon trajet travaille pour mon Ironman." },
  { theme: "travail", text: "Huit heures pour eux, une heure pour moi : c'est celle-là qui compte." },

  { theme: "seance", text: "Je n'ai jamais regretté une séance faite." },
  { theme: "seance", text: "Je connais le but de ma séance avant de la commencer." },
  { theme: "seance", text: "Dix minutes : je commence, et je décide après." },
  { theme: "seance", text: "L'envie est une émotion, y aller est une décision." },
  { theme: "seance", text: "La motivation vient en mouvement, pas avant." },
  { theme: "seance", text: "Tu viens ? T'as déjà gagné." },
  { theme: "seance", text: "Je n'ai pas besoin d'avoir envie, j'ai besoin d'y aller." },
  { theme: "seance", text: "Facile quand c'est facile, forte quand c'est dur." },
  { theme: "seance", text: "Une séance moyenne faite vaut mieux qu'une séance parfaite zappée." },
  { theme: "seance", text: "C'est inconfortable et je peux le faire : les deux sont vrais." },
  { theme: "seance", text: "Fatiguée du bureau n'est pas fatiguée du corps : mes jambes, elles, sont fraîches." },
  { theme: "seance", text: "Charge la barre, pas ta tête." },
  { theme: "seance", text: "Je suis une athlète qui s'entraîne, même les jours sans." },
  { theme: "seance", text: "Une séance adaptée n'est pas une séance ratée." },
  { theme: "seance", text: "La séance d'aujourd'hui me portera au 30e kilomètre du marathon." },
  { theme: "seance", text: "Je tiens la promesse que je me suis faite." },
  { theme: "seance", text: "Le plus dur, c'est d'enfiler les chaussures. Après, ça roule." },
  { theme: "seance", text: "Plus forte que mon excuse du jour." },
  { theme: "seance", text: "Ma journée de boulot se termine, ma journée à moi commence." },

  { theme: "poids", text: "Chaque séance tenue me rapproche de mon poids de forme." },
  { theme: "poids", text: "Des mois réguliers valent mieux qu'une semaine parfaite." },
  { theme: "poids", text: "Mon corps change avec les séances que je fais, pas avec les repas que je saute." },
  { theme: "poids", text: "La balance donne un chiffre, c'est moi qui choisis quoi en penser." },
  { theme: "poids", text: "La régularité affine, la privation freine." },
  { theme: "poids", text: "Forte d'abord. Le reste suit." },
  { theme: "poids", text: "Je ne perds pas du poids, je construis une athlète." },
  { theme: "poids", text: "Je prends soin de mon corps parce que je l'aime déjà, pas pour mériter de l'aimer." },
  { theme: "poids", text: "Bien nourrie, je brûle mieux : je prends mes 40 g, puis je fonce." },
  { theme: "poids", text: "Je m'entraîne pour le corps que je veux emmener sur la ligne de départ." },
  { theme: "poids", text: "Le muscle que je garde aujourd'hui est mon meilleur allié pour m'affiner." },
  { theme: "poids", text: "Une séance de plus cette semaine pèse plus lourd que la balance de ce matin." },

  { theme: "nutrition", text: "Je mange pour m'entraîner, pas l'inverse." },
  { theme: "nutrition", text: "Le ravitaillement fait partie de la séance." },
  { theme: "nutrition", text: "40 g de protéines, 4 fois par jour : je construis du muscle, pas des excuses." },
  { theme: "nutrition", text: "Je mange comme l'athlète que je suis en train de devenir." },
  { theme: "nutrition", text: "Bien nourrie, je progresse ; sous-alimentée, je stagne." },
  { theme: "nutrition", text: "Fais le plein. Fais le job." },
  { theme: "nutrition", text: "Mon assiette est ma première séance de récupération." },
  { theme: "nutrition", text: "Un repas hors plan est un repas, pas un verdict : je reprends au suivant." },
  { theme: "nutrition", text: "Les glucides autour de la séance sont du carburant, pas une faute." },
  { theme: "nutrition", text: "Je valide mes prises comme je valide mes séances." },
  { theme: "nutrition", text: "Manger assez aujourd'hui, c'est m'entraîner mieux demain." },
  { theme: "nutrition", text: "Chaque prise à 40 g est un message à mes muscles : on garde tout." },

  { theme: "recuperation", text: "Le repos fait partie du plan : c'est là que je deviens plus forte." },
  { theme: "recuperation", text: "Lever le pied demande du courage, et j'en ai." },
  { theme: "recuperation", text: "Dormir, c'est s'entraîner sans transpirer." },
  { theme: "recuperation", text: "Je n'ai rien à prouver : ma valeur ne dépend pas de ma journée." },
  { theme: "recuperation", text: "Un jour vert bien tenu prépare un jour rouge réussi." },
  { theme: "recuperation", text: "Repos activé. Progrès en cours." },
  { theme: "recuperation", text: "Je récupère aussi sérieusement que je m'entraîne." },
  { theme: "recuperation", text: "C'est le jour facile qui rend le jour dur possible." },
  { theme: "recuperation", text: "Je me parle comme à une amie qui a bien bossé." },

  { theme: "ironman", text: "Un Ironman se construit un jour ordinaire après l'autre." },
  { theme: "ironman", text: "La régularité est mon super-pouvoir, pas l'héroïsme." },
  { theme: "ironman", text: "3,8 km, 180 km, 42 km : chaque petite séance en fait partie." },
  { theme: "ironman", text: "La femme qui passera la ligne d'arrivée prend ses décisions aujourd'hui." },
  { theme: "ironman", text: "La ligne d'arrivée se gagne les soirs de semaine, pas le jour de la course." },
  { theme: "ironman", text: "Un jour. Une séance. Une finisheuse." },
  { theme: "ironman", text: "Je suis en train de devenir une Ironman." },
  { theme: "ironman", text: "Je ne fais pas trois sports, j'en fais un : le triathlon." },
  { theme: "ironman", text: "Personne ne fera ces kilomètres à ma place, et c'est très bien comme ça." },
  { theme: "ironman", text: "Ce but me transforme bien avant la ligne d'arrivée." },
];

export interface MantraContext {
  isOfficeDay: boolean;
  /** Au moins une séance (cardio ou musculation) prévue ce jour. */
  hasSession: boolean;
}

/** Thèmes adaptés au moment, dans l'ordre de rotation. */
export function mantraThemes(moment: MantraMoment, ctx: MantraContext): MantraTheme[] {
  if (moment === "seance") return ctx.isOfficeDay ? ["seance", "poids", "travail"] : ["seance", "poids", "ironman"];
  if (moment === "soir") return ctx.hasSession ? ["nutrition", "recuperation"] : ["recuperation", "nutrition"];
  if (ctx.isOfficeDay) return ["travail", "ironman", "travail", "nutrition"];
  return ctx.hasSession ? ["ironman", "nutrition", "seance"] : ["recuperation", "ironman", "nutrition"];
}

const dayNumber = (date: IsoDate) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** Nettoie les mantras personnels : une ligne = un mantra, sans doublon, 200 caractères et 40 mantras au plus. */
export function parseCustomMantras(raw: string): string[] {
  const seen = new Set<string>();
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim().slice(0, 200))
    .filter((l) => l.length >= 3 && !seen.has(l.toLowerCase()) && !!seen.add(l.toLowerCase()))
    .slice(0, 40);
}

/**
 * Mantra du moment : même date + même moment → même mantra (rejouable, testable).
 * Les mantras personnels de l'Athlète passent un jour sur deux le matin et avant les séances.
 */
export function pickMantra(date: IsoDate, moment: MantraMoment, ctx: MantraContext, custom: readonly string[] = []): Mantra {
  const n = dayNumber(date);
  if (custom.length > 0 && moment !== "soir" && n % 2 === 0) return { theme: "perso", text: custom[Math.floor(n / 2) % custom.length]! };
  const themes = mantraThemes(moment, ctx);
  const theme = themes[n % themes.length]!;
  const pool = MANTRAS.filter((m) => m.theme === theme);
  return pool[Math.floor(n / themes.length) % pool.length]!;
}

// ---------------------------------------------------------------------------------------------
// Série de réussites et plaisirs à gagner
// ---------------------------------------------------------------------------------------------

/** Une journée vue par la série « Repas » (jours passés + aujourd'hui en dernier). */
export interface StreakDay {
  date: IsoDate;
  /** Prises principales validées en suivant le plan (0 à 4 ; « Hors-plan » ne compte pas). */
  mealsOnPlan: number;
  /** Au moins une prise principale notée « Autre chose que prévu » : la journée à 4 prises n'est plus possible. */
  offPlan?: boolean;
  /** Vacances : la série est en pause (jour ignoré, sauf s'il est réussi). */
  off?: boolean;
}

/** Une journée vue par la série « Sport ». Les séances viennent d'intervals.icu (Velocity y envoie les siennes). */
export interface SportDay {
  date: IsoDate;
  /** Séances cardio / musculation prévues ou réalisées ce jour (hors vélotaf et mouvement). */
  sessionsPlanned: number;
  sessionsDone: number;
  /** Séances zappées, comprises dans `sessionsPlanned`. */
  sessionsSkipped?: number;
  /** Mouvement du jour fait. Une séance CAP / Brick ne le couvre qu'une fois réalisée. */
  movementDone: boolean;
  /** Garde-fou récupération déclenché (2 signaux dégradés sur 3) : la séance pas faite est un repos justifié. */
  restJustified?: boolean;
  /** Vacances : la série est en pause (jour ignoré, sauf s'il est réussi). */
  off?: boolean;
}

/**
 * Jokers gagnés par le sport (Athlète, 22 décembre 2026) : une séance faite = 1 point, 3 points = 1 joker pour la
 * série « Repas », en plus de celui de chaque semaine. Date de départ fixe : le stock ne change pas rétroactivement.
 */
export const JOKER_POINTS = { since: "2026-12-21" as IsoDate, perJoker: 3, maxJokers: 2 } as const;

export interface EarnedJokers {
  /** Jokers gagnés encore disponibles. */
  available: number;
  /** Points vers le prochain joker (0 quand le stock est plein). */
  points: number;
  /** Jours de la semaine en cours couverts par un joker gagné. */
  usedOn: IsoDate[];
}

/** Une des deux séries, comptée en jours. */
export interface Streak {
  current: number;
  /** Meilleure série sur la période fournie. */
  best: number;
  /** La réussite du jour est déjà acquise. */
  todayDone: boolean;
  /** Palier franchi aujourd'hui, sinon `null`. */
  milestone: number | null;
  /** Jour manqué de la semaine en cours que le joker a couvert (la série continue), sinon `null`. */
  jokerDate: IsoDate | null;
  /** La série n'a jamais été interrompue sur la période fournie (elle a peut-être commencé avant). */
  openEnded: boolean;
}

export interface MealStreak extends Streak {
  earned: EarnedJokers;
}

export const STREAK_MEALS_PER_DAY = 4;
/** Paliers félicités de la série « Sport » (sans plaisir attaché). */
export const SPORT_MILESTONES: readonly number[] = [3, 5, 7, 10, 14, 21, 30, 50, 75, 100];

/** Plaisir gagné quand la série « Repas » atteint `at` jours. */
export interface Reward {
  at: number;
  reward: string;
}

/**
 * Plaisirs proposés par défaut (modifiables dans Réglages), choisis par l'Athlète : du temps pour elle
 * et de beaux produits sains (gambas, bœuf), jamais de sucreries ni d'aliment exclu (poisson, veau,
 * agneau). Ni soins, ni tenue de sport, ni shopping. Aucun ne dépend du poids.
 */
export const DEFAULT_REWARDS: readonly Reward[] = [
  { at: 3, reward: "Un bain chaud ou 30 min de lecture, porte fermée et téléphone éteint" },
  { at: 5, reward: "Une sieste ou une grasse matinée, pendant que quelqu'un d'autre gère la maison" },
  { at: 7, reward: "De belles gambas à la poêle, ail et herbes" },
  { at: 10, reward: "Une soirée rien qu'à moi : mon film ou ma série, sans rien d'autre à faire" },
  { at: 14, reward: "Une très belle pièce de bœuf de chez le boucher" },
  { at: 21, reward: "Un plateau de fruits de mer : gambas, bulots, crevettes" },
  { at: 30, reward: "Une journée sans corvée, avec le programme que je choisis" },
];

/** Saisie des plaisirs : une ligne « 7 : massage » par palier (1 à 365 jours, 12 paliers au plus). */
export function parseRewards(raw: string): Reward[] {
  const byAt = new Map<number, string>();
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(\d{1,3})\s*(?:j(?:ours?)?)?\s*[:=\-–—]\s*(.+)$/i.exec(line);
    if (!m) continue;
    const at = Number(m[1]);
    const reward = m[2]!.replace(/\s+/g, " ").trim().slice(0, 120);
    if (at >= 1 && at <= 365 && reward.length >= 2) byAt.set(at, reward);
  }
  return [...byAt].map(([at, reward]) => ({ at, reward })).sort((a, b) => a.at - b.at).slice(0, 12);
}
export const formatRewards = (rewards: readonly Reward[]) => rewards.map((r) => `${r.at} : ${r.reward}`).join("\n");

/** Plaisir gagné à `n` jours : palier exact, puis tous les multiples du dernier palier (30 → 60, 90…). */
export function rewardAt(rewards: readonly Reward[], n: number): Reward | null {
  const exact = rewards.find((r) => r.at === n);
  if (exact) return exact;
  const last = rewards.at(-1);
  return last && n > last.at && n % last.at === 0 ? { at: n, reward: last.reward } : null;
}

/** Prochain plaisir strictement après `current` jours. */
export function nextReward(rewards: readonly Reward[], current: number): Reward | null {
  const next = rewards.find((r) => r.at > current);
  if (next) return next;
  const last = rewards.at(-1);
  return last ? { at: (Math.floor(current / last.at) + 1) * last.at, reward: last.reward } : null;
}

/** Journée complète : les 4 prises principales validées en suivant le plan. */
export const dayComplete = (d: StreakDay) => d.mealsOnPlan >= STREAK_MEALS_PER_DAY;

/** Journée de sport réussie : séances prévues faites (ou repos justifié) et mouvement du jour. */
export const sportDone = (d: SportDay) => (d.sessionsDone >= d.sessionsPlanned || !!d.restJustified) && d.movementDone;

/**
 * Série en jours. **Un joker par semaine** (lundi → dimanche) : le premier jour manqué ne compte pas mais ne casse
 * rien ; le deuxième de la même semaine remet la série à zéro. Aujourd'hui ne casse jamais la série tant que la
 * journée n'est pas finie. Un palier n'est signalé que le jour où il est franchi : on félicite une série
 * **complétée**, jamais à l'avance. Au-delà du joker de la semaine, un joker gagné par le sport
 * (`sessionDates` : une date par séance faite) couvre le jour manqué s'il y en a un en stock. Un jour de vacances est ignoré.
 */
function computeStreak<D extends { date: IsoDate; off?: boolean }>(
  days: readonly D[], today: IsoDate, done: (d: D) => boolean, isMilestone: (n: number) => boolean, sessionDates: readonly IsoDate[] = [],
): MealStreak {
  const maxPoints = JOKER_POINTS.perJoker * JOKER_POINTS.maxJokers;
  let points = 0;
  let usedOn: IsoDate[] = [];
  let current = 0;
  let best = 0;
  let todayDone = false;
  let openEnded = true;
  let jokerWeek: IsoDate | null = null;
  let jokerDate: IsoDate | null = null;
  for (const d of [...days].filter((x) => x.date <= today).sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.date >= JOKER_POINTS.since) points = Math.min(maxPoints, points + sessionDates.filter((s) => s === d.date).length);
    if (done(d)) {
      current += 1;
      todayDone = d.date === today;
    } else if (d.date !== today && !d.off) {
      const week = weekStart(d.date);
      if (jokerWeek !== week) {
        jokerWeek = week;
        // Rien à protéger si la série n'avait pas commencé : pas de message « joker utilisé ».
        jokerDate = current > 0 ? d.date : null;
      } else if (current > 0 && points >= JOKER_POINTS.perJoker) {
        points -= JOKER_POINTS.perJoker;
        usedOn.push(d.date);
      } else {
        current = 0;
        openEnded = false;
        jokerDate = null;
        usedOn = [];
      }
    }
    best = Math.max(best, current);
  }
  return {
    current, best, todayDone, openEnded,
    milestone: todayDone && isMilestone(current) ? current : null,
    jokerDate: jokerWeek === weekStart(today) ? jokerDate : null,
    earned: {
      available: Math.floor(points / JOKER_POINTS.perJoker),
      points: points % JOKER_POINTS.perJoker,
      usedOn: usedOn.filter((d) => d >= weekStart(today)),
    },
  };
}

/** Série « Repas » : jours où les 4 prises sont validées. C'est elle qui fait gagner les plaisirs. */
export const mealStreak = (days: readonly StreakDay[], today: IsoDate, rewards: readonly Reward[] = DEFAULT_REWARDS, sessionDates: readonly IsoDate[] = []): MealStreak =>
  computeStreak(days, today, dayComplete, (n) => rewardAt(rewards, n) !== null, sessionDates);

/** Ce que rapporte la prochaine séance, `null` quand le stock de jokers est plein. */
export function sessionPointLine(e: EarnedJokers): string | null {
  if (e.available >= JOKER_POINTS.maxJokers) return null;
  return e.points + 1 === JOKER_POINTS.perJoker ? "🃏 Séance faite = 1 joker gagné" : `🃏 Séance faite = 1 point (${e.points + 1}/${JOKER_POINTS.perJoker} vers un joker)`;
}

/** Série « Sport » : à part, sans effet sur les plaisirs ni sur la série « Repas ». */
export const sportStreak = (days: readonly SportDay[], today: IsoDate): Streak =>
  computeStreak(days, today, sportDone, (n) => SPORT_MILESTONES.includes(n));

/** Ce qui manque à une journée pour compter dans la série « Sport », `[]` si elle compte (ou en vacances). */
export function sportMissing(d: SportDay): string[] {
  if (d.off || sportDone(d)) return [];
  const out: string[] = [];
  if (!d.restJustified) {
    const skipped = d.sessionsSkipped ?? 0;
    const left = d.sessionsPlanned - d.sessionsDone - skipped;
    if (left > 0) out.push(left > 1 ? `${left} séances` : "1 séance");
    if (skipped > 0) out.push(skipped > 1 ? `${skipped} séances zappées` : "1 séance zappée");
  }
  if (!d.movementDone) out.push("le mouvement du jour");
  return out;
}

/** Pourquoi la série « Sport » est à zéro : les jours manqués des 7 derniers jours (2 au plus, du plus ancien au plus récent). */
export function sportBreak(days: readonly SportDay[], today: IsoDate): { date: IsoDate; missing: string[] }[] {
  if (sportStreak(days, today).current > 0) return [];
  return days
    .filter((d) => d.date < today && d.date >= addDays(today, -7))
    .map((d) => ({ date: d.date, missing: sportMissing(d) }))
    .filter((d) => d.missing.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-2);
}

/** Ce qui est en jeu aujourd'hui sur la série « Repas ». */
export interface Stake {
  /** Longueur de la série si la journée est réussie (ou déjà atteinte si elle l'est). */
  reach: number;
  todayDone: boolean;
  /** Plaisir gagné aujourd'hui si la journée est complète (ou déjà gagné si `todayDone`). */
  today: Reward | null;
  /** Prochain plaisir après aujourd'hui, et nombre de journées complètes qu'il reste (aujourd'hui compris s'il n'est pas fait). */
  next: (Reward & { inDays: number }) | null;
}

export function stakeFor(journee: Pick<Streak, "current" | "todayDone">, rewards: readonly Reward[]): Stake {
  const reach = journee.todayDone ? journee.current : journee.current + 1;
  const next = nextReward(rewards, reach);
  return {
    reach,
    todayDone: journee.todayDone,
    today: rewardAt(rewards, reach),
    next: next ? { ...next, inDays: next.at - journee.current } : null,
  };
}

/** Ce qu'il reste à faire aujourd'hui pour une journée complète (texte court), `[]` si tout est fait. */
export function remainingToday(d: StreakDay): string[] {
  // Un écart est noté : rien à réclamer, la journée s'arrête là pour la série.
  if (d.offPlan || d.off) return [];
  const meals = STREAK_MEALS_PER_DAY - d.mealsOnPlan;
  return meals > 0 ? [`${meals} prise${meals > 1 ? "s" : ""} à valider`] : [];
}

/**
 * Annonce de l'enjeu du jour (messages du matin et rappels) : « si je fais bien ma journée, je
 * complète la série et je gagne X ». Rien si la journée est déjà complète.
 */
export function stakeLines(stake: Stake, remaining: readonly string[]): string[] {
  if (stake.todayDone) return [];
  const todo = remaining.length ? ` (${remaining.join(", ")})` : "";
  if (stake.today)
    return [`🎯 Tes 4 prises aujourd'hui${todo} = série de ${stake.reach} jours complétée → 🎁 ${stake.today.reward}`];
  const lines = [`🎯 Tes 4 prises aujourd'hui${todo} = ${stake.reach} jour${stake.reach > 1 ? "s" : ""} de série`];
  if (stake.next) lines.push(`🎁 Encore ${stake.next.inDays} jours à 4 prises pour gagner : ${stake.next.reward}`);
  return lines;
}

/**
 * Bravo pour le retour : la journée d'aujourd'hui est complète alors que celle d'hier était manquée
 * (rattrapée ou non par le joker). Reprendre tout de suite compte plus que ne jamais rater.
 */
export function isComeback(days: readonly StreakDay[], today: IsoDate): boolean {
  const on = (date: IsoDate) => days.find((d) => d.date === date);
  const t = on(today);
  const y = on(addDays(today, -1));
  // Un « retour » suppose une journée complète avant : pas de message au tout premier jour.
  return !!t && !!y && dayComplete(t) && !dayComplete(y) && !y.off && days.some((d) => d.date < y.date && dayComplete(d));
}

/** Félicitations pour la série « Repas » **complétée** aujourd'hui (jamais avant), avec le plaisir gagné. */
export function congratulation(s: Streak, rewards: readonly Reward[]): { title: string; reward: string | null; next: Reward | null } | null {
  if (s.milestone === null) return null;
  return { title: `Repas : ${s.milestone} jours !`, reward: rewardAt(rewards, s.milestone)?.reward ?? null, next: nextReward(rewards, s.current) };
}

// ---------------------------------------------------------------------------------------------
// Rappels : séances (préparation puis départ) et prises liées à une séance
// ---------------------------------------------------------------------------------------------

export type ReminderStage = "prep" | "go";

export interface SessionReminder {
  /** Identifiant d'envoi : séance + étape (un rappel « préparation » et un rappel « départ » par séance). */
  id: string;
  workoutId: string;
  stage: ReminderStage;
  title: string;
  start: HHMM;
  /** Heure d'envoi : début − délai, jamais avant 00:00. */
  due: HHMM;
  durationMin: number;
  /** Heure réelle connue (sinon créneau Matin / Midi / Soir estimé). */
  timed: boolean;
}

/**
 * Rappels des séances encore à faire (cardio et musculation ; ni vélotaf, ni mouvement, ni séance
 * zappée ou réalisée) : « préparation » (`prepMin` avant, 1 h par défaut) puis « départ »
 * (`goMin` avant, 5 min par défaut). 0 désactive l'étape.
 */
export function sessionReminders(plan: Pick<DayPlan, "sessions">, leads: { prepMin: number; goMin: number }): SessionReminder[] {
  const stages = ([["prep", leads.prepMin], ["go", leads.goMin]] as const).filter(([, min]) => min > 0);
  return plan.sessions
    .filter((e) => (e.category === "cardio" || e.category === "strength") && e.workout.status === "planned")
    .flatMap((e) =>
      stages.map(([stage, min]) => ({
        id: `${e.workout.id}:${stage}`,
        workoutId: String(e.workout.id),
        stage,
        title: e.workout.title,
        start: e.start,
        due: fromMinutes(Math.max(0, toMinutes(e.start) - min)),
        durationMin: e.workout.durationMin,
        timed: e.workout.startTime !== null,
      })),
    );
}

/**
 * Rappels à envoyer maintenant : échus, séance pas encore commencée, pas déjà envoyés. Si le rappel
 * « départ » est déjà dû (serveur redémarré tard), le rappel « préparation » de la même séance n'a plus de sens.
 */
export function remindersToSend(reminders: readonly SessionReminder[], date: IsoDate, now: LocalNow, sent: ReadonlySet<string>): SessionReminder[] {
  if (now.date !== date) return [];
  const t = toMinutes(now.time);
  const due = reminders.filter((r) => t >= toMinutes(r.due) && t < toMinutes(r.start));
  const going = new Set(due.filter((r) => r.stage === "go").map((r) => r.workoutId));
  return due.filter((r) => !sent.has(r.id) && !(r.stage === "prep" && going.has(r.workoutId)));
}

/** Prise liée à une séance : prise d'effort, repas post-effort ou allégé, ou repas déplacé à cause d'une séance. */
export function isSessionIntake(i: Pick<Intake, "kind" | "postEffort" | "lowFat" | "notes">): boolean {
  return EFFORT_PROTEIN_KINDS.includes(i.kind) || i.kind === "pont" || i.postEffort || i.lowFat || i.notes.some((n) => n.includes("«"));
}

export interface IntakeReminder {
  /** Clé de journal de la prise (voir `intakeLogKeys`). */
  key: string;
  intake: Intake;
  due: HHMM;
}

/** Rappel « quoi manger » `leadMin` avant chaque prise liée à une séance (0 = désactivé). */
export function intakeReminders(plan: Pick<DayPlan, "intakes">, leadMin: number): IntakeReminder[] {
  if (leadMin <= 0) return [];
  const keys = intakeLogKeys(plan.intakes);
  return plan.intakes
    .map((intake, k) => ({ key: keys[k]!, intake, due: fromMinutes(Math.max(0, toMinutes(intake.time) - leadMin)) }))
    .filter((r) => isSessionIntake(r.intake));
}

/** Rappels de prise à envoyer maintenant : échus, heure de la prise pas dépassée, prise pas déjà validée ni déjà rappelée. */
export function intakeRemindersToSend(
  reminders: readonly IntakeReminder[], date: IsoDate, now: LocalNow, sent: ReadonlySet<string>, logged: ReadonlySet<string>,
): IntakeReminder[] {
  if (now.date !== date) return [];
  const t = toMinutes(now.time);
  return reminders.filter((r) => !sent.has(r.key) && !logged.has(r.key) && t >= toMinutes(r.due) && t <= toMinutes(r.intake.time));
}
