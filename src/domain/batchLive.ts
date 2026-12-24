import { schedule, type BatchPlan, type BatchTask } from "./batch";
import { boxLine, type Box } from "./batchBoxes";
import { dishText, starchText, type BatchTextRecipe, type CookingText } from "./batchSteps";
import { STARCH_INFO } from "./constants";
import { ingredientTexts } from "./ingredientText";
import { dishName } from "./plate";
import type { Recipe } from "./recipe.schema";
import { kitchenUp, rawStarchG, roundUp, type Starch } from "./shopping";
import { listed, normalizeText } from "./text";
import { clock, fromMinutes, type IsoDate } from "./time";

/**
 * Le batch du dimanche, une étape à la fois, à l'heure réelle. Le plan donne les tâches, leur durée et leurs attentes ;
 * chaque « C'est lancé » ou « C'est fait » est noté avec son heure, et la suite se recalcule avec ce qui cuit vraiment.
 */
export interface BatchRun {
  week: IsoDate;
  startedAt: number;
  /** La suite, le mercredi ; absent : le batch du dimanche. */
  part?: "midweek";
  /** Étapes et rappels faits, avec leur heure : `<tâche>`, `<tâche>!<n>` (ajout), `<tâche>!fin`, `<tâche>!plus` (5 min de plus). */
  done: readonly { id: string; at: number }[];
}

type LiveRecipe = BatchTextRecipe & Partial<Pick<Recipe, "storage" | "egg_status" | "kids_task">>;

/** Une tâche du plan, en ordres : tout y est, sans ouvrir la fiche. */
export interface BatchOrder {
  title: string;
  /** Accompagnement : le plat qu'il complète. */
  forDish: string | null;
  cooking: CookingText | null;
  ingredients: string[];
  /** Avant de mettre en boîtes. */
  finish: string[];
  boxes: Box[];
  /** Pesées des féculents. */
  portions?: LiveLine[];
  vacuum: boolean;
  eggs: boolean;
  /** Atelier des enfants, à l'étape où il se fait. */
  kids: string | null;
}
export interface LiveLine {
  text: string;
  /** Pesées, une par ligne. */
  sub?: string[];
}

const VAGUE = new Set(["sauce", "frais", "fraiche", "surgele", "surgelee", "entier", "leger", "legere", "cuite", "cuit", "nature", "base", "pour"]);
const words = (name: string) => normalizeText(name).split(/[^a-z]+/).filter((w) => w.length > 3).map((w) => w.replace(/[sx]$/, "")).filter((w) => !VAGUE.has(w));

/** Combien de mots de `name` ce texte cite-t-il ? */
const named = (name: string, text: string) => { const plain = normalizeText(text); return words(name).filter((w) => plain.includes(w)).length; };

/** À quelle étape sort chaque ingrédient : celle dont le texte le nomme le mieux ; dans le doute, au lancement du plat. */
function sortIngredients<T extends { name: string }>(list: readonly T[], places: readonly string[], main: number): T[][] {
  const out: T[][] = places.map(() => []);
  for (const i of list) {
    const found = places.map((p) => named(i.name, p));
    const best = Math.max(...found);
    out[best === 0 ? main : found.indexOf(best)]!.push(i);
  }
  return out;
}

/** Où couper un nom de plat, du plus court au plus long. */
const CUTS = [/\s*[,(:]|\s+(?:et|aux?|sur|sauce)\s/, /\s*[,(:]|\s+(?:aux?|sur)\s/, /\s*\(/];
/**
 * « Porc braisé chinois au soja, cinq-épices et champignons » se dit « Porc braisé chinois », tant qu'aucun autre plat du
 * batch ne commence pareil.
 */
export function shortNames(titles: readonly string[]): string[] {
  return titles.map((title, i) => {
    const short = CUTS.map((cut) => title.split(cut)[0]!.trim())
      .find((t) => (t.includes(" ") || /^\S+ : /.test(title)) && !titles.some((o, k) => k !== i && normalizeText(o).startsWith(normalizeText(t))));
    return short ?? dishName(title);
  });
}

const cookingLines = (c: CookingText) => [...c.launch, ...c.midway.map((m) => m.text), ...c.closing].join(" ");

/** Les ordres de chaque tâche du plan, par identifiant. */
export function batchOrders(plan: BatchPlan, recipes: ReadonlyMap<string, LiveRecipe>): Map<string, BatchOrder> {
  const out = new Map<string, BatchOrder>();
  const tasks = plan.phases.flatMap((p) => p.tasks);
  const cookedToday = (plan.dishes ?? []).filter((d) => tasks.some((t) => t.recipeSlug === d.slug));
  const names = shortNames(cookedToday.map((d) => d.title));
  const plain = { forDish: null, cooking: null, ingredients: [], finish: [], boxes: [], vacuum: false, eggs: false, kids: null } satisfies Omit<BatchOrder, "title">;

  for (const [i, d] of cookedToday.entries()) {
    const r = recipes.get(d.slug);
    if (!r) continue;
    const own = tasks.filter((t) => t.recipeSlug === d.slug);
    const title = names[i]!;
    const text = dishText({ ...r, extra_tasks: r.extra_tasks ?? [] });
    const [main, ...extras] = text.cookings;
    const cookings = own.filter((t) => t.kind === "cuisson");
    const rounds = cookings.length - extras.length;
    // Accompagnements d'abord : les lentilles d'un gratin se pèsent avec leur cuisson, pas avec le plat.
    const sorted = sortIngredients(d.ingredients, [...extras.map(cookingLines), cookingLines(main!), text.finish.join(" "), text.serving.join(" ")], extras.length);
    const share = (list: typeof d.ingredients) => ingredientTexts(rounds > 1 ? list.map((i) => ({ ...i, quantity: kitchenUp(i.quantity / rounds, i.unit) })) : list);
    const eggs = r.egg_status === "athlete_seule";
    // « Effilocher le poulet », « écaler les œufs » : une fois le plat cuit.
    const kids = r.kids_task ?? null;
    const [early, late] = [main!.launch.join(" "), [...main!.midway.map((m) => m.text), ...main!.closing, ...text.finish].join(" ")].map((t) => (kids ? named(kids, t) : 0));
    const kidsLate = late! > early!;
    for (const t of own) {
      const k = Number(t.id.slice(t.id.lastIndexOf("#") + 1));
      const extra = extras[k - 1];
      if (t.kind === "assemblage")
        out.set(t.id, { ...plain, title, ingredients: ingredientTexts(sorted[extras.length + 1]!), finish: text.finish, boxes: d.boxes ?? [], vacuum: r.storage?.mode === "sous_vide", eggs, kids: kidsLate ? kids : null });
      else if (extra)
        out.set(t.id, { ...plain, title: r.extra_tasks![k - 1]!.label.replace(/\s*\((?:varoma|monsieur cuisine)\)|\s+au varoma$/gi, ""), forDish: title, cooking: extra, ingredients: ingredientTexts(sorted[k - 1]!) });
      else
        out.set(t.id, { ...plain, title: k === 0 ? title : `${title}, ${k - extras.length + 1}e fournée`, cooking: main!, ingredients: share(sorted[extras.length]!), eggs, kids: k === 0 && !kidsLate ? kids : null });
    }
  }
  const starches = plan.starches ?? [];
  for (const s of starches) {
    const raw = roundUp(rawStarchG(s.starch, s.cookedG), "g");
    out.set(`starch#${s.starch}`, { ...plain, title: starchName(s.starch), cooking: starchText(s.starch, raw, s.pot) });
  }
  if (starches.length > 0)
    out.set("starch#pesee", { ...plain, title: "Féculents", portions: starches.flatMap((s) => starchLines(starchName(s.starch), s.boxes)), kids: tasks.find((t) => t.id === "starch#pesee")?.kidsTask ?? null });
  return out;
}
/** Une boîte au frigo, puis un sachet par repas au congélateur. */
const starchLines = (name: string, boxes: readonly Box[]): LiveLine[] => {
  const bags = boxes.filter((b) => b.freezer);
  return [
    ...boxes.filter((b) => !b.freezer).map((b) => ({ text: `${name}, au frigo : ${b.amount} dans une boîte, pour ${b.label}.` })),
    ...(bags.length ? [{ text: `${name}, au congélateur, un sachet par repas :`, sub: bags.map((b) => `${capital(b.label)} : ${b.amount}`) }] : []),
  ];
};
const starchName = (s: Starch) => STARCH_INFO[s].label.replace(/\s*\([^)]*\)/, "");

export interface LiveStep {
  id: string;
  title: string;
  forDish: string | null;
  recipeSlug: string | null;
  kind: BatchTask["kind"];
  appliance: BatchTask["appliance"];
  ovenTempC: number | null;
  /** Moitié du four, quand il est coupé en deux. */
  half: "haut" | "bas" | null;
  activeMin: number;
  ingredients: string[];
  lines: LiveLine[];
  kids: string | null;
  /** Cuisson lancée par cette étape : elle finit seule, tant de minutes après « C'est lancé ». */
  cooksFor: number | null;
}
export interface LiveEvent {
  id: string;
  at: number;
  title: string;
  lines: string[];
  /** Fin de cuisson : « 5 min de plus » possible. */
  end?: boolean;
}
export interface BatchLive {
  /** « Étape 3 sur 17 ». */
  n: number;
  total: number;
  step: LiveStep | null;
  /** Rien à faire avant cette heure (`step` est alors la suivante). */
  waitUntil: number | null;
  next: string | null;
  /** À faire maintenant, avant l'étape. */
  due: LiveEvent[];
  /** Ce qui cuit : prochains rappels, le plus proche d'abord. */
  coming: LiveEvent[];
  /** Fin prévue, au rythme réel. */
  endsAt: number;
  finished: boolean;
}

const MIN = 60_000;
export const MORE_MIN = 5;
/** Une boîte ouverte tiédit une demi-heure sur le plan de travail avant d'aller au frigo. */
export const COOL_MIN = 30;

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const isOven = (t: Pick<BatchTask, "resource">) => t.resource === "four";
const isPacking = (t: Pick<BatchTask, "kind">) => t.kind === "assemblage";

/** « « Rôti de porc » : lundi et mardi au frigo, jeudi au congélateur. » */
function putAwayText(o: BatchOrder): string {
  if (o.portions) return `les féculents : ${o.portions.some((p) => p.sub) ? "les boîtes au frigo, les sachets au congélateur" : "au frigo"}.`;
  const days = (freezer: boolean) => [...new Set(o.boxes.filter((b) => b.freezer === freezer).map((b) => b.day))];
  const [fridge, freezer] = [days(false), days(true)];
  const parts = [...(fridge.length ? [`${freezer.length ? `${listed(fridge)} ` : ""}au frigo`] : []), ...(freezer.length ? [`${fridge.length ? `${listed(freezer)} ` : ""}au congélateur`] : [])];
  return `« ${o.title} » : ${parts.length ? parts.join(", ") : "au frigo"}.`;
}

/** L'appareil d'une cuisson qui finit : il ressert, l'autre moitié du four chauffe encore, ou il a fini sa journée. */
type After = "again" | "half" | "off";

/** Ce qu'il faut faire quand une cuisson finit ; rien si le plat peut attendre dans son bol. */
function endLines(t: BatchTask, o: BatchOrder, after: After): string[] {
  const closing = o.cooking?.closing ?? [];
  const wash = (what: string) => (after === "again" ? [what] : []);
  if (isOven(t)) return [...(t.kind === "feculent" ? [] : [`Sors du four : ${lower(o.title)}.`]), ...closing, ...(after === "half" ? ["Éteins cette moitié du four."] : after === "off" ? ["Éteins le four."] : [])];
  if (t.kind === "feculent") return closing;
  if (t.appliance === "monsieur_cuisine") {
    const steamed = o.cooking?.launch.some((l) => /varoma/i.test(l));
    return [...(steamed ? ["Sors le Varoma, vide l'eau du bol."] : []), ...closing, ...(steamed ? [] : wash("Vide le bol dans un saladier et rince-le."))];
  }
  if (t.appliance === "cocotte_doufeu") return ["Éteins le feu sous la cocotte.", ...closing, ...wash("Vide la cocotte dans un saladier et lave-la.")];
  if (t.appliance === "wok_inox" || t.appliance === "poele_fonte") {
    const off = closing.findIndex((l) => /hors du feu/.test(l));
    return off < 0 ? [...closing, "Éteins le feu."] : [...closing.slice(0, off), "Éteins le feu.", ...closing.slice(off)];
  }
  return closing;
}

export function batchLive(plan: BatchPlan, orders: ReadonlyMap<string, BatchOrder>, run: BatchRun, nowMs: number): BatchLive {
  const min = (ms: number) => (ms - run.startedAt) / MIN;
  const ms = (m: number) => run.startedAt + Math.round(m * MIN);
  const now = min(nowMs);
  // Durée d'une cuisson une fois lancée : celle de la fiche.
  const tasks = plan.phases.flatMap((p) => p.tasks).map((t) => ({ ...t, autonomousMin: t.autonomousMin > 0 ? (orders.get(t.id)?.cooking?.minutes ?? t.autonomousMin) : 0 }));
  const at = new Map(run.done.map((d) => [d.id, min(d.at)]));
  const placed: BatchTask[] = run.done.flatMap(({ id }) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) return [];
    const tapped = at.get(id)!;
    const more = at.get(`${id}!plus`);
    const planned = more === undefined ? tapped + t.autonomousMin : more + MORE_MIN;
    return [{ ...t, start: tapped - t.activeMin, end: Math.min(planned, at.get(`${id}!fin`) ?? Infinity) }];
  });
  const isDone = (id: string) => at.has(id);
  const todo = tasks.filter((t) => !isDone(t.id));
  const cookFree = placed.reduce((m, t) => Math.max(m, t.start + t.activeMin), 0);
  const byStart = (list: BatchTask[]) => [...list].sort((a, b) => a.start - b.start);
  const plannedNext = byStart(schedule(todo, { cookFree, placed }));
  const current = plannedNext[0] ?? null;
  // En retard sur l'étape en cours : tout ce qui suit se décale.
  const until = current ? Math.max(current.start + current.activeMin, now) : 0;
  const running = current ? { ...current, start: until - current.activeMin, end: until + current.autonomousMin } : null;
  const rest = running ? byStart(schedule(todo.filter((t) => t.id !== running.id), { cookFree: until, placed: [...placed, running] })) : [];

  const ovens = [...placed, ...(running ? [running] : []), ...rest].filter(isOven);
  const overlaps = (t: BatchTask) => ovens.some((o) => o.id !== t.id && o.start + o.activeMin < t.end && o.end > t.start + t.activeMin);
  // La plaque de séparation, une fois dans le four, y reste.
  const plateIn = placed.some((t) => isOven(t) && overlaps(t));
  const afterUse = (t: BatchTask): After =>
    todo.some((o) => o.resource === t.resource) ? "again" : isOven(t) && placed.some((o) => o.id !== t.id && isOven(o) && o.end > Math.max(t.end, now)) ? "half" : "off";

  const events: LiveEvent[] = placed.filter((t) => !isPacking(t) && t.autonomousMin > 0).flatMap((t) => {
    const o = orders.get(t.id);
    const packed = tasks.some((x) => isPacking(x) && x.after?.includes(t.id) && isDone(x.id));
    // L'appareil a déjà resservi : il a donc été vidé.
    const emptied = !isOven(t) && !!t.resource && placed.some((x) => x.resource === t.resource && x.start > t.start);
    if (!o?.cooking || packed || emptied) return [];
    const list: LiveEvent[] = o.cooking.midway.map((m, i) => ({ id: `${t.id}!${i}`, at: ms(Math.max(t.end - m.beforeEndMin, t.start + t.activeMin)), title: o.title, lines: [m.text] }));
    const lines = endLines(t, o, afterUse(t));
    if (lines.length) list.push({ id: `${t.id}!fin`, at: ms(t.end), title: `C'est cuit : ${lower(o.title)}`, lines, end: true });
    return list.filter((e) => !isDone(e.id));
  });
  // Les dernières boîtes tiédissent ; la mise en boîtes suivante les range, sinon un rappel.
  const lastPacked = [...run.done].reverse().find((d) => tasks.some((t) => t.id === d.id && isPacking(t)));
  const lastOrder = lastPacked && orders.get(lastPacked.id);
  // La première boîte et le premier sachet rappellent d'écrire le jour.
  const alreadyWritten = (vacuum: boolean) => run.done.some((d) => tasks.some((t) => t.id === d.id && isPacking(t)) && orders.get(d.id)?.vacuum === vacuum);
  const open: LiveEvent | null = lastPacked && lastOrder && !lastOrder.vacuum && !isDone(`${lastPacked.id}!ranger`)
    ? { id: `${lastPacked.id}!ranger`, at: lastPacked.at + COOL_MIN * MIN, title: "Range les boîtes", lines: [capital(putAwayText(lastOrder))] } : null;

  const waiting = !!current && current.start > now + 0.5;
  // La mise en boîtes commence par sortir le plat : une seule carte.
  const packing = !!current && !waiting && isPacking(current);
  const merged = packing ? events.filter((e) => e.end && e.at <= nowMs && current.after?.includes(e.id.slice(0, -"!fin".length))) : [];
  const reminders = [...events, ...(open && !packing ? [open] : [])].filter((e) => !merged.includes(e)).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  return {
    n: tasks.length - todo.length + 1,
    total: tasks.length,
    step: current ? stepOf(running!, orders.get(current.id), { split: isOven(current) && (plateIn || overlaps(running!)), plateIn, merged: merged.flatMap((e) => e.lines), open: open && lastOrder ? [`Range ${putAwayText(lastOrder)}`] : [], write: !alreadyWritten(!!orders.get(current.id)?.vacuum) }) : null,
    waitUntil: waiting ? ms(current.start) : null,
    next: rest[0] ? stepTitle(rest[0], orders.get(rest[0].id)) : null,
    due: reminders.filter((e) => e.at <= nowMs),
    coming: reminders.filter((e) => e.at > nowMs),
    endsAt: ms([...placed, ...(running ? [running] : []), ...rest].reduce((m, t) => Math.max(m, t.end), 0)),
    finished: todo.length === 0 && tasks.length > 0,
  };
}

/** « Mets en boîtes : rôti de porc », sinon le nom du plat. */
function stepTitle(t: BatchTask, o: BatchOrder | undefined): string {
  if (!o) return t.label;
  return isPacking(t) ? `${o.vacuum ? "Mets sous vide" : t.id === "starch#pesee" ? "Pèse et range" : "Mets en boîtes"} : ${lower(o.title)}` : o.title;
}

function stepOf(t: BatchTask, o: BatchOrder | undefined, ctx: { split: boolean; plateIn: boolean; merged: string[]; open: string[]; write: boolean }): LiveStep {
  const half = ctx.split ? (t.unit === 0 ? "haut" as const : "bas" as const) : null;
  const eggs = o?.eggs ? ["Contient des œufs : rien pour ton conjoint."] : [];
  const oven = !isOven(t) ? [] : [
    ...(half && !ctx.plateIn ? ["Glisse la plaque de séparation dans le four."] : []),
    `Règle ${half ? `la moitié du ${half} du four` : "le four"} sur ${t.appliance === "air_fry" ? "Air Fry, " : ""}${t.ovenTempC ?? (t.appliance === "four_basse_temp" ? 100 : t.appliance === "air_fry" ? 200 : 180)} °C.`,
  ];
  const plainLines = (list: readonly string[]): LiveLine[] => list.map((text) => ({ text }));
  const lines: LiveLine[] = !o ? [] : isPacking(t)
    ? [...plainLines([...ctx.merged, ...o.finish, ...o.boxes.map((b) => boxLine(b, o.vacuum))]), ...(o.portions ?? []), ...plainLines([...eggs, ...(ctx.write ? [`Écris le jour sur chaque ${o.vacuum ? "sachet" : o.portions?.some((p) => p.sub) ? "boîte et chaque sachet" : "boîte"}.`] : []), ...ctx.open])]
    : plainLines([...oven, ...(o.cooking?.launch ?? []), ...(t.autonomousMin > 0 ? [] : (o.cooking?.closing ?? [])), ...eggs]);
  return {
    id: t.id, title: stepTitle(t, o), forDish: o?.forDish ?? null, recipeSlug: t.recipeSlug, kind: t.kind, appliance: t.appliance, ovenTempC: t.ovenTempC, half,
    activeMin: t.activeMin, ingredients: o?.ingredients ?? [], lines, kids: o?.kids ?? null, cooksFor: !isPacking(t) && t.autonomousMin > 0 ? t.autonomousMin : null,
  };
}

/** Jusqu'à quand elle cuisine, puis ses retours en cuisine quand une cuisson longue finit (minutes depuis le début). */
export interface BatchSpan {
  untilMin: number;
  returns: { atMin: number; min: number }[];
  totalMin: number;
}
/** Une pause plus courte ne se compte pas : elle reste en cuisine. */
const REST_MIN = 20;

/** « Tu cuisines jusqu'à 16 h 45, puis 5 min à 18 h 05. » `pause` : le dîner, quand il tombe au milieu. */
export function spanText(span: BatchSpan, startMin: number, pause: { from: number; to: number } | null = null): string {
  const real = (m: number) => m + (pause && m > pause.from ? pause.to - pause.from : 0);
  const at = (m: number) => clock(fromMinutes(Math.min(23 * 60 + 59, Math.ceil(real(startMin + m) / 5) * 5)));
  const returns = span.returns.map((r) => `${r.min} min à ${at(r.atMin)}`);
  return `Tu cuisines jusqu'à ${at(span.untilMin)}${returns.length ? `, puis ${listed(returns)}` : ""}.`;
}

export function batchSpan(plan: BatchPlan, orders: ReadonlyMap<string, BatchOrder>): BatchSpan {
  const todo = plan.phases.flatMap((p) => p.tasks).map((t) => ({ ...t, autonomousMin: t.autonomousMin > 0 ? (orders.get(t.id)?.cooking?.minutes ?? t.autonomousMin) : 0 }));
  const tasks = schedule(todo).sort((a, b) => a.start - b.start);
  const blocks: { atMin: number; min: number }[] = [];
  for (const t of tasks) {
    const last = blocks.at(-1);
    if (last && t.start - (last.atMin + last.min) < REST_MIN) last.min = t.start + t.activeMin - last.atMin;
    else blocks.push({ atMin: t.start, min: t.activeMin });
  }
  const [first, ...returns] = blocks;
  return { untilMin: first ? first.atMin + first.min : 0, returns, totalMin: tasks.reduce((m, t) => Math.max(m, t.end), 0) };
}
