import { Bot, type Context } from "grammy";
import type { BotConfig } from "grammy";
type UserFromGetMe = NonNullable<BotConfig<FuelmeContext>["botInfo"]>;
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { listSosRecipes } from "../db/recipes";
import { loadBag, packBagItem } from "../services/bag";
import { adviceAfter, clearMealLog, logExtra, logMeal, mealLogsFor, offPlanLogs, setMovementStatus } from "../services/day";
import { allergyConflicts, athleteRecipesForDate, recipesForDate, swapMeal } from "../services/menu";
import { addDays, weekStart } from "@/domain/time";
import { MOVEMENT_KEY, SHORT_LABEL } from "@/domain/checklist";
import { EXTRA_KEY, isExtraKey, type OffPlanSize } from "@/domain/offPlan";
import { tasteOf, type Taste } from "@/domain/recipeFeedback";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { eq } from "drizzle-orm";
import { notificationsSent } from "../db/schema";
import { setTaste } from "../services/tastes";
import { answerSurprise, SURPRISE_STALE, surpriseState } from "../surprise";
import type { SurpriseAnswer } from "../surpriseNote";
import { loadContext } from "./context";
import { vacationFor } from "../vacations";
import { esc, splitMessage, type InlineButton, type InlineKeyboard, type OutgoingMessage } from "./format";
import { DAY_DONE, loadSteps, markStep } from "../services/steps";
import { SURPRISE_GROUPS, surpriseChoices } from "@/domain/surprise";
import { dayStepsMessage, STEP_RE, surpriseGroupMessage, surpriseMessage, surprisePickMessage, thenNextLines } from "./stepMessages";
import { addProof, clearNote, getProof, listProofs, noteProof, provable, removeBareProof, sessionTitleOf, toggleProof } from "../services/careProofs";
import { PROOF_NOTE_MAX, type ProofDetail } from "@/domain/careProof";
import { CARE_MORE_RE, CARE_RE, CARE_SET_RE, CARE_WRITE, careRows, noteSavedMessage, proofsMessage, refreshCare } from "./careMessages";
import { CHECK_RE, refreshChecks } from "./checkKeyboard";
import { readyFoods } from "../services/cooked";
import { bagMessage, checklistMessage, conjointMessage, HELP_TEXT, modeLabel, offPlanDoneMessage, offPlanPickMessage, offPlanSizeMessage, sosMessage, tasteDoneMessage, tasteMessage, vacationMessage } from "./messages";
import type { Notifier, Transport } from "./notifier";

type Role = "athlete" | "conjoint";
export type FuelmeContext = Context & { role?: Role };

export interface BotDeps {
  getDb: () => Db;
  now: () => LocalNow;
  chatIds: { athlete?: string; conjoint?: string };
  /** Appelé pour un chat privé non autorisé (aide à la configuration). */
  onUnknownChat?: (chatId: string, name: string) => void;
  notifier: () => Notifier | null;
}

const isMainMeal = (key: string): key is MealSlot => (MEAL_SLOTS as readonly string[]).includes(key);
const mealLabel = (key: string) => (isMainMeal(key) ? SHORT_LABEL[key] : "Extra");

/** Vrai la première fois seulement : l'avis sur un plat ne se demande qu'une fois sur Telegram. */
function askTasteOnce(db: Db, date: string, recipeId: number): boolean {
  const type = `taste:${recipeId}`;
  if (db.select().from(notificationsSent).where(eq(notificationsSent.type, type)).get()) return false;
  db.insert(notificationsSent).values({ date, type, payloadHash: null, sentAt: new Date().toISOString() }).run();
  return true;
}

const opts = (keyboard?: InlineKeyboard) => ({
  parse_mode: "HTML" as const,
  link_preview_options: { is_disabled: true },
  ...(keyboard ? { reply_markup: keyboard } : {}),
});

/** Envoi découpé (≤ 4000 car. par message, clavier sur le dernier), 10 s max par requête. */
async function sendChunks(
  send: (text: string, o: ReturnType<typeof opts>) => Promise<unknown>,
  msg: OutgoingMessage,
): Promise<void> {
  const parts = splitMessage(msg.text);
  for (const [i, part] of parts.entries()) await send(part, opts(i === parts.length - 1 ? msg.keyboard : undefined));
}

export function botTransport(bot: Bot<FuelmeContext>): Transport {
  return {
    async send(chatId: string, msg: OutgoingMessage) {
      await sendChunks((text, o) => bot.api.sendMessage(chatId, text, o, AbortSignal.timeout(10_000) as unknown as Parameters<typeof bot.api.sendMessage>[3]), msg);
    },
  };
}

export function createBot(token: string, deps: BotDeps, botInfo?: UserFromGetMe, apiRoot?: string): Bot<FuelmeContext> {
  const bot = new Bot<FuelmeContext>(token, {
    ...(botInfo ? { botInfo } : {}),
    ...(apiRoot ? { client: { apiRoot } } : {}),
  });
  const roleOf = (id: number | undefined): Role | null => {
    if (id === undefined) return null;
    if (deps.chatIds.athlete && String(id) === deps.chatIds.athlete) return "athlete";
    if (deps.chatIds.conjoint && String(id) === deps.chatIds.conjoint) return "conjoint";
    return null;
  };

  // Chats non autorisés : ignorés silencieusement (identifiant journalisé, au plus 1 fois / h / chat).
  const lastLogged = new Map<string, number>();
  bot.use(async (ctx, next) => {
    const id = ctx.chat?.id ?? ctx.from?.id;
    // Conversation privée uniquement : chat et expéditeur doivent être la même personne autorisée.
    const role = ctx.chat && ctx.from && ctx.chat.id !== ctx.from.id ? null : roleOf(id);
    if (!role) {
      const key = String(id ?? "?");
      // Conversation privée inconnue : identifiant retenu pour Réglages → Connexions (jamais de réponse).
      if (id !== undefined && id > 0 && ctx.chat?.type === "private")
        deps.onUnknownChat?.(String(id), [ctx.from?.first_name, ctx.from?.username ? `@${ctx.from.username}` : null].filter(Boolean).join(" "));
      if (Date.now() - (lastLogged.get(key) ?? 0) > 3_600_000 && lastLogged.size < 1000) {
        lastLogged.set(key, Date.now());
        console.info(`[fuelme] Telegram : message ignoré (chat_id ${key} non autorisé)`);
      }
      return;
    }
    ctx.role = role;
    await next();
  });

  const reply = (ctx: FuelmeContext, msg: OutgoingMessage) => sendChunks((text, o) => ctx.reply(text, o), msg);
  const stale = (ctx: FuelmeContext) =>
    ctx.answerCallbackQuery({ text: "Bouton périmé : tape /today pour le plan à jour", show_alert: true });
  const context = () => {
    const now = deps.now();
    return { now, ...loadContext(deps.getDb(), now.date, now) };
  };
  /** Après un imprévu, la consigne en cours ou la suivante : la journée reprend là. */
  const thenNext = (msg: OutgoingMessage): OutgoingMessage => {
    const now = deps.now();
    return { ...msg, text: [msg.text, ...thenNextLines(loadSteps(deps.getDb(), now.date, now), now.time)].join("\n") };
  };
  const today = (c = context()): OutgoingMessage => {
    const vacation = vacationFor(deps.getDb(), c.now.date);
    return vacation ? vacationMessage(vacation, c.plan.sessions) : dayStepsMessage(loadSteps(deps.getDb(), c.now.date, c.now, c), modeLabel(c.plan));
  };

  /** Ce que la liste des imprévus doit savoir, maintenant. */
  const surpriseInput = () => {
    const c = context();
    return [c.plan, c.tomorrowPlan, c.now, surpriseState(deps.getDb(), c.now)] as const;
  };
  /** Remplace le message d'où vient l'appui : la conversation reste courte. */
  const editOr = (ctx: FuelmeContext, msg: OutgoingMessage) => ctx.editMessageText(msg.text, opts(msg.keyboard)).then(() => undefined, () => reply(ctx, msg));

  bot.command(["start", "aide", "help"], (ctx) => reply(ctx, { text: HELP_TEXT }));

  bot.command("today", async (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "La journée est réservée au profil Athlète. Essaie /conjoint." });
    return reply(ctx, today());
  });

  bot.command("imprevu", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Réservé au profil Athlète. Essaie /conjoint." });
    return reply(ctx, surpriseMessage(...surpriseInput()));
  });

  bot.command("cocher", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Cocher est réservé au profil Athlète. Essaie /conjoint." });
    const c = context();
    return reply(ctx, checklistMessage(c.now.date, c.checks));
  });

  const otherMeal = () => {
    const c = context();
    return offPlanPickMessage(c.now.date, c.checks.filter((x) => isMainMeal(x.key) && x.state === "todo"));
  };
  bot.command("autre", (ctx) => reply(ctx, ctx.role === "athlete" ? otherMeal() : { text: "Noter un repas est réservé au profil Athlète. Essaie /conjoint." }));

  /** Message du sac d'un jour, `null` si ce n'est pas un jour de Bureau. */
  const bagFor = (date: string) => {
    const now = deps.now();
    const items = loadBag(deps.getDb(), date, now);
    return items.length ? bagMessage(date, items, date === now.date ? "aujourd'hui" : "demain") : null;
  };

  // Le matin : le sac du jour ; à partir de midi (ou sans Bureau aujourd'hui) : celui de demain.
  bot.command("sac", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Le sac est réservé au profil Athlète. Essaie /conjoint." });
    const now = deps.now();
    const msg = (now.time < "12:00" ? bagFor(now.date) : null) ?? bagFor(addDays(now.date, 1));
    return reply(ctx, msg ?? { text: "Pas de sac à préparer : pas de Bureau demain." });
  });

  bot.command("conjoint", (ctx) => {
    const c = context();
    if (vacationFor(deps.getDb(), c.now.date)) return reply(ctx, { text: "🏖 Vacances : pas de dîner planifié ce soir." });
    return reply(ctx, conjointMessage(c.card, c.now.date));
  });

  const sos = () => sosMessage(listSosRecipes(deps.getDb()), readyFoods(deps.getDb(), deps.now()));
  bot.command("sos", (ctx) => reply(ctx, sos()));

  // --- Preuves : relire, ou noter celle du jour ---
  const sessionTitle = (date: string) => sessionTitleOf(loadContext(deps.getDb(), date, deps.now()).plan);
  const careFor = (date: string) => careRows(date, getProof(deps.getDb(), date), sessionTitle(date) !== null);
  bot.command("preuves", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Réservé au profil Athlète. Essaie /conjoint." });
    return reply(ctx, proofsMessage(listProofs(deps.getDb()), careFor(deps.now().date)));
  });
  // Texte libre : une ligne pour la preuve touchée en dernier. Les commandes inconnues restent sans réponse.
  bot.on("message:text", (ctx) => {
    if (ctx.role !== "athlete" || ctx.message.text.startsWith("/")) return;
    const res = noteProof(deps.getDb(), ctx.message.text, deps.now());
    if (res.ok) return reply(ctx, noteSavedMessage(res.proof));
    return reply(ctx, res.reason === "long"
      ? { text: `C'est un peu long pour une preuve (${PROOF_NOTE_MAX} caractères par jour). Envoie une version plus courte, je la garde.` }
      : { text: "Pour garder une ligne, touche d'abord « J'ai pris soin de moi », puis renvoie-la.", keyboard: { inline_keyboard: careFor(deps.now().date) } });
  });

  // --- Boutons inline (profil Athlète uniquement) ---
  bot.on("callback_query:data", async (ctx, next) => {
    if (ctx.role !== "athlete") {
      await ctx.answerCallbackQuery({ text: "Réservé au profil Athlète", show_alert: true });
      return;
    }
    await next();
  });

  // « Journée suivie », ou « Fait » sur une consigne. Hier reste possible.
  bot.callbackQuery(STEP_RE, async (ctx) => {
    const [, date, id] = ctx.match as unknown as [string, string, string];
    if (!markStep(deps.getDb(), date, id, deps.now())) return stale(ctx);
    await ctx.answerCallbackQuery({ text: id === DAY_DONE ? "Bravo, c'est noté" : "Fait ✅" });
    const rows = (ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? []).map((row) =>
      row.map((b) => ("callback_data" in b && b.callback_data === ctx.callbackQuery.data ? { text: `${b.text}, c'est noté`, callback_data: "noop" } : b)));
    return void (await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: rows } }).catch(() => undefined));
  });

  /** Les boutons des preuves, à jour sur place ; le reste du message ne bouge pas. */
  const showCare = async (ctx: FuelmeContext, date: string) => {
    const rows = (ctx.callbackQuery?.message?.reply_markup?.inline_keyboard ?? []) as InlineButton[][];
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: refreshCare(rows, careFor(date)) } }).catch(() => undefined);
  };
  bot.callbackQuery(CARE_RE, async (ctx) => {
    const [, action, date] = ctx.match as unknown as [string, "add" | "del" | "line" | "unnote", string];
    if (!provable(date, deps.now())) return stale(ctx);
    const db = deps.getDb();
    if (action === "unnote") {
      clearNote(db, date);
      await ctx.answerCallbackQuery({ text: "Lignes retirées" });
      return void (await ctx.editMessageText("Tes lignes sont retirées. Ta preuve reste.", opts()).catch(() => undefined));
    }
    if (action === "line") {
      addProof(db, date);
      await ctx.answerCallbackQuery();
      return reply(ctx, { text: CARE_WRITE });
    }
    if (action === "add") addProof(db, date);
    const kept = action === "del" && !removeBareProof(db, date);
    await ctx.answerCallbackQuery({ text: action === "add" ? "C'est noté 💛" : kept ? "Ta preuve a déjà une précision : je la garde" : "Retiré" });
    return showCare(ctx, date);
  });
  bot.callbackQuery(CARE_SET_RE, async (ctx) => {
    const [, date, detail] = ctx.match as unknown as [string, string, ProofDetail];
    if (!provable(date, deps.now())) return stale(ctx);
    toggleProof(deps.getDb(), date, detail, sessionTitle(date));
    await ctx.answerCallbackQuery({ text: "C'est noté" });
    return showCare(ctx, date);
  });
  bot.callbackQuery(CARE_MORE_RE, async (ctx) => {
    await ctx.answerCallbackQuery();
    return reply(ctx, proofsMessage(listProofs(deps.getDb(), ctx.match[1]!), []));
  });

  // « Un imprévu ? » : même depuis un ancien message, la liste est celle d'aujourd'hui. « Retour » revient ici.
  bot.callbackQuery(/^surprise:/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const msg = surpriseMessage(...surpriseInput());
    const back = (ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? []).flat().some((b) => b.text === "‹ Retour");
    return back ? editOr(ctx, msg) : reply(ctx, msg);
  });
  bot.callbackQuery(/^sgroup:(\d):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const group = SURPRISE_GROUPS[Number(ctx.match[1])];
    if (!group || ctx.match[2] !== deps.now().date) return stale(ctx);
    await ctx.answerCallbackQuery();
    return editOr(ctx, surpriseGroupMessage(group, ...surpriseInput()));
  });
  bot.callbackQuery(/^spick:([a-z0-9_:]+):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const choice = ctx.match[2] === deps.now().date ? surpriseChoices(...surpriseInput()).find((c) => c.id === ctx.match[1] && c.options) : undefined;
    if (!choice) return stale(ctx);
    await ctx.answerCallbackQuery();
    return editOr(ctx, surprisePickMessage(choice, ctx.match[2]!));
  });
  bot.callbackQuery(/^other:/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return reply(ctx, otherMeal());
  });
  bot.callbackQuery(/^sos:/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return reply(ctx, sos());
  });

  /** Réponse à un imprévu : ce qui est noté, ce qui change, puis la consigne suivante. */
  const answerText = (a: SurpriseAnswer): OutgoingMessage => thenNext({ text: [`✓ <b>${esc(a.title)}</b>`, ...a.lines.map(esc)].join("\n") });

  // Séance annulée, ou finalement faite : elle doit encore être au programme d'aujourd'hui ou de demain matin.
  bot.callbackQuery(/^(zap|unzap):(\d+)$/, async (ctx) => {
    const undo = ctx.match[1] === "unzap";
    const res = await answerSurprise(deps.getDb(), deps.notifier(), deps.now(), ctx.match[0]);
    if (!res.ok) return ctx.answerCallbackQuery({ text: res.error, show_alert: true });
    await ctx.answerCallbackQuery({ text: "C'est noté" });
    if (undo) await ctx.editMessageReplyMarkup().catch(() => undefined);
    return reply(ctx, { ...answerText(res), ...(undo ? {} : { keyboard: { inline_keyboard: [[{ text: "Finalement, je la fais", callback_data: `unzap:${ctx.match[2]}` }]] } }) });
  });

  /** Met à jour les cases du message d'où vient l'appui (sans effet si rien ne change). */
  const refresh = async (ctx: FuelmeContext, date: string) => {
    const rows = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard;
    if (!rows) return;
    const checks = loadContext(deps.getDb(), date, deps.now()).checks;
    await ctx.editMessageReplyMarkup({ reply_markup: refreshChecks(rows, date, checks) }).catch(() => undefined);
  };

  // Cocher / décocher une prise ou la marche (/cocher). Hier reste possible : le dîner se coche parfois après minuit.
  bot.callbackQuery(CHECK_RE, async (ctx) => {
    const [, action, date, key] = ctx.match as unknown as [string, "on" | "off", string, string];
    const now = deps.now();
    if (date !== now.date && date !== addDays(now.date, -1)) return stale(ctx);
    const db = deps.getDb();
    if (key === MOVEMENT_KEY) setMovementStatus(db, date, action === "off" ? "pending" : "done");
    else if (action === "off") clearMealLog(db, date, key);
    // « on » ne remplace jamais un choix déjà fait dans l'appli (portion, autre plat).
    else if (!mealLogsFor(db, date).has(key)) {
      const res = logMeal(db, date, key, "valide", now);
      if (!res.ok) return ctx.answerCallbackQuery({ text: "Cette prise n'est plus au plan : tape /cocher pour la liste à jour", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: action === "off" ? "Décoché" : "Coché ✅" });
    await refresh(ctx, date);
    if (action === "on" && (key === "dejeuner" || key === "diner")) {
      // Plat jamais noté : une seule question par plat, juste après le repas.
      const dish = athleteRecipesForDate(db, date)[key];
      if (dish && tasteOf(dish) === null && askTasteOnce(db, date, dish.id)) return reply(ctx, tasteMessage(dish));
    }
  });

  // « J'ai mangé autre chose » : le repas (depuis /autre), puis la taille.
  bot.callbackQuery(/^offpick:(\d{4}-\d{2}-\d{2}):([a-z_]+)$/, async (ctx) => {
    const [, date, key] = ctx.match as unknown as [string, string, string];
    if (date !== deps.now().date || !(isMainMeal(key) || key === EXTRA_KEY)) return stale(ctx);
    await ctx.answerCallbackQuery();
    const msg = offPlanSizeMessage(date, key, mealLabel(key));
    return void (await ctx.editMessageText(msg.text, opts(msg.keyboard)).catch(() => reply(ctx, msg)));
  });

  bot.callbackQuery(/^off:(leger|normal|copieux):(\d{4}-\d{2}-\d{2}):([a-z_]+)$/, async (ctx) => {
    const [, size, date, key] = ctx.match as unknown as [string, OffPlanSize, string, string];
    const now = deps.now();
    if ((date !== now.date && date !== addDays(now.date, -1)) || !(isMainMeal(key) || key === EXTRA_KEY)) return stale(ctx);
    const db = deps.getDb();
    const res = key === EXTRA_KEY ? logExtra(db, date, size, now) : logMeal(db, date, key, "hors_plan", now, size);
    if (!res.ok) return ctx.answerCallbackQuery({ text: res.error, show_alert: true });
    await ctx.answerCallbackQuery({ text: "Noté" });
    const log = offPlanLogs(db, date).filter((l) => (key === EXTRA_KEY ? isExtraKey(l.key) : l.key === key)).at(-1)!;
    const msg = offPlanDoneMessage(mealLabel(key), size, date === now.date ? adviceAfter(db, log, now) : null);
    return void (await ctx.editMessageText(msg.text, opts()).catch(() => reply(ctx, msg)));
  });

  // Un imprévu, sa réponse, puis la consigne suivante, à la place de la liste.
  bot.callbackQuery(/^((?:feel|office|commute|move|full|late|skip|ko|out|night|batch)(?::[a-z0-9_-]+)*):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const now = deps.now();
    if (ctx.match[2] !== now.date) return stale(ctx);
    const res = await answerSurprise(deps.getDb(), deps.notifier(), now, ctx.match[1]!);
    if (!res.ok) return res.error === SURPRISE_STALE ? stale(ctx) : ctx.answerCallbackQuery({ text: res.error, show_alert: true });
    await ctx.answerCallbackQuery({ text: "C'est noté" });
    return editOr(ctx, answerText(res));
  });

  bot.callbackQuery(/^taste:(adore|correct|bof|jamais):(\d+)$/, async (ctx) => {
    const [, taste, recipeId] = ctx.match as unknown as [string, Taste, string];
    const res = setTaste(deps.getDb(), Number(recipeId), taste, deps.now());
    if (!res) return ctx.answerCallbackQuery({ text: "Cette recette n'existe plus", show_alert: true });
    await ctx.answerCallbackQuery({ text: "Merci, c'est noté" });
    const msg = tasteDoneMessage(res.title, taste, res.planned);
    return void (await ctx.editMessageText(msg.text, opts()).catch(() => reply(ctx, msg)));
  });

  // Check-list du sac (/sac), aujourd'hui ou demain : cochée sur place.
  bot.callbackQuery(/^bag:(on|off):(\d{4}-\d{2}-\d{2}):([a-z_]+\d*)$/, async (ctx) => {
    const [, action, date, key] = ctx.match as unknown as [string, "on" | "off", string, string];
    const now = deps.now();
    if (date !== now.date && date !== addDays(now.date, 1)) return stale(ctx);
    const known = packBagItem(deps.getDb(), date, key, action === "on", now);
    const msg = bagFor(date);
    if (!msg) return ctx.answerCallbackQuery({ text: "Pas de Bureau ce jour-là : pas de sac à préparer", show_alert: true });
    await ctx.answerCallbackQuery(known ? undefined : { text: "Le contenu du sac a changé, la liste est à jour" });
    return void (await ctx.editMessageText(msg.text, opts(msg.keyboard)).catch(() => undefined));
  });

  // « Changer le plat » depuis une alerte allergie (repas du jour uniquement).
  bot.callbackQuery(/^swap:(\d{4}-\d{2}-\d{2}):(dejeuner|diner)$/, async (ctx) => {
    const date = ctx.match[1]!;
    const now = deps.now();
    if (date !== now.date) return stale(ctx);
    const res = swapMeal(deps.getDb(), weekStart(date), date, ctx.match[2] as "dejeuner" | "diner", now);
    if (!res) return ctx.answerCallbackQuery({ text: "Pas de menu pour cette semaine", show_alert: true });
    const id = res.menu[date]?.[ctx.match[2] as "dejeuner" | "diner"]?.recipeId;
    const title = id != null ? recipesForDate(deps.getDb(), date)[ctx.match[2] as "dejeuner" | "diner"]?.title : null;
    await ctx.answerCallbackQuery({ text: "Plat changé" });
    const conflict = allergyConflicts(deps.getDb(), date).some((c) => c.slot === ctx.match[2]);
    return reply(ctx, {
      text: conflict
        ? "⚠️ Aucune autre recette compatible : choisis un plat sans œufs dans l'app (Menu → Changer)."
        : `✅ Nouveau plat : <b>${title ? title.replace(/[<>&]/g, "") : "aucune recette compatible"}</b>`,
    });
  });

  // Bouton d'une ancienne version, ou déjà utilisé.
  bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());
  bot.on("callback_query:data", (ctx) => stale(ctx));

  bot.catch((err) => console.error("[fuelme] Telegram :", err.error instanceof Error ? err.error.message : err.error));
  return bot;
}

export const BOT_COMMANDS = [
  { command: "today", description: "Toute ma journée, consigne par consigne" },
  { command: "imprevu", description: "Un imprévu ? Voici la suite" },
  { command: "autre", description: "J'ai mangé autre chose, ou un extra" },
  { command: "cocher", description: "Corriger ce qui est noté aujourd'hui" },
  { command: "preuves", description: "Relire mes preuves, ou en noter une" },
  { command: "sac", description: "Check-list du sac de bureau" },
  { command: "conjoint", description: "Carte du dîner de ce soir" },
  { command: "sos", description: "Fiches secours" },
  { command: "aide", description: "Aide" },
];
