import { motivationLines, shortMotivationLines } from "../services/motivation";
import { Bot, type Context } from "grammy";
import { isOfficeDay } from "../plan";
import type { BotConfig } from "grammy";
type UserFromGetMe = NonNullable<BotConfig<FuelmeContext>["botInfo"]>;
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { listSosRecipes } from "../db/recipes";
import { loadBag, packBagItem } from "../services/bag";
import { adviceAfter, clearMealLog, logExtra, logMeal, mealLogsFor, offPlanLogs, setCommuteMode, setMovementStatus, setOfficeDay } from "../services/day";
import { allergyConflicts, athleteRecipesForDate, recipesForDate, swapMeal } from "../services/menu";
import { addDays, weekStart } from "@/domain/time";
import { MOVEMENT_KEY, SHORT_LABEL } from "@/domain/checklist";
import { EXTRA_KEY, isExtraKey, type OffPlanSize } from "@/domain/offPlan";
import { tasteOf, type Taste } from "@/domain/recipeFeedback";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { eq } from "drizzle-orm";
import { notificationsSent } from "../db/schema";
import { setTaste } from "../services/tastes";
import { unzapWithAlerts, zapWithAlerts } from "./alerts";
import { loadContext } from "./context";
import { FEELING_LABEL, type Feeling } from "@/domain/feeling";
import { loadFeeling, saveFeeling } from "../services/feeling";
import { vacationFor } from "../vacations";
import { esc, splitMessage, truncate, type InlineKeyboard, type OutgoingMessage } from "./format";
import { CHECK_RE, refreshChecks, skippedKeyboard } from "./checkKeyboard";
import { readyFoods } from "../services/cooked";
import { bagMessage, briefFrom, checklistMessage, conjointMessage, dayDetails, HELP_TEXT, offPlanDoneMessage, offPlanPickMessage, offPlanSizeMessage, sosMessage, tasteDoneMessage, tasteMessage, vacationMessage, zappable } from "./messages";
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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

  bot.command(["start", "aide", "help"], (ctx) => reply(ctx, { text: HELP_TEXT }));

  bot.command("today", async (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Le brief du jour est réservé au profil Athlète. Essaie /conjoint." });
    const c = context();
    const vacation = vacationFor(deps.getDb(), c.now.date);
    if (vacation) return reply(ctx, vacationMessage(vacation, c.plan.sessions));
    return reply(ctx, briefFrom(c, shortMotivationLines(deps.getDb(), c.plan, c.now, "matin")));
  });

  bot.command("cocher", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Cocher est réservé au profil Athlète. Essaie /conjoint." });
    const c = context();
    return reply(ctx, checklistMessage(c.now.date, c.checks));
  });

  bot.command("autre", (ctx) => {
    if (ctx.role !== "athlete") return reply(ctx, { text: "Noter un repas est réservé au profil Athlète. Essaie /conjoint." });
    const c = context();
    return reply(ctx, offPlanPickMessage(c.now.date, c.checks.filter((x) => isMainMeal(x.key) && x.state === "todo")));
  });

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

  bot.command("sos", (ctx) => reply(ctx, sosMessage(listSosRecipes(deps.getDb()), readyFoods(deps.getDb(), deps.now()))));

  // --- Boutons inline (profil Athlète uniquement) ---
  bot.on("callback_query:data", async (ctx, next) => {
    if (ctx.role !== "athlete") {
      await ctx.answerCallbackQuery({ text: "Réservé au profil Athlète", show_alert: true });
      return;
    }
    await next();
  });

  const zap = async (ctx: FuelmeContext, workoutId: number) => {
    const c = context();
    // Bouton d'un ancien message : la séance doit encore être zappable maintenant.
    if (!zappable(c.plan, c.tomorrowPlan).some((e) => Number(e.workout.id) === workoutId)) {
      await ctx.answerCallbackQuery({ text: "Cette séance n'est plus zappable", show_alert: true });
      return;
    }
    const res = await zapWithAlerts(deps.getDb(), deps.notifier(), workoutId, c.now, { notifyAthlete: false });
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error, show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Séance zappée" });
    await reply(ctx, {
      ...res.message,
      text: res.message.text + (res.conjointAlerted ? "\n\n📨 Conjoint prévenu (dîner modifié)" : ""),
    });
  };

  bot.callbackQuery(/^zap(?::d:(\d{4}-\d{2}-\d{2}))?$/, async (ctx) => {
    const c = context();
    if (ctx.match[1] !== undefined && ctx.match[1] !== c.now.date) return stale(ctx);
    const list = zappable(c.plan, c.tomorrowPlan);
    if (list.length === 0) return ctx.answerCallbackQuery({ text: "Aucune séance à zapper", show_alert: true });
    if (list.length === 1 && ctx.match[1] !== undefined) return zap(ctx, Number(list[0]!.workout.id));
    await ctx.answerCallbackQuery();
    return reply(ctx, {
      text: "Quelle séance zapper ?",
      keyboard: {
        inline_keyboard: [
          ...list.map((e) => [{
            text: truncate(`${e.workout.date === c.now.date ? "Aujourd'hui" : "Demain"} ${e.start} · ${e.workout.title}`, 60),
            callback_data: `zap:${e.workout.id}`,
          }]),
          [{ text: "Annuler", callback_data: "zap:cancel" }],
        ],
      },
    });
  });

  bot.callbackQuery("zap:cancel", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Rien n'a été zappé" });
    await ctx.editMessageText("Aucune séance zappée.").catch(() => undefined);
  });

  bot.callbackQuery(/^zap:(\d+)$/, (ctx) => zap(ctx, Number(ctx.match[1])));

  // Rattrapage d'un zap : la séance doit être encore zappée, et prévue aujourd'hui ou demain.
  bot.callbackQuery(/^unzap:(\d+)$/, async (ctx) => {
    const c = context();
    const id = Number(ctx.match[1]);
    const zapped = [...c.plan.sessions, ...c.tomorrowPlan.sessions].some((e) => Number(e.workout.id) === id && e.workout.status === "skipped");
    if (!zapped) return ctx.answerCallbackQuery({ text: "Cette séance n'est plus zappée", show_alert: true });
    const res = await unzapWithAlerts(deps.getDb(), deps.notifier(), id, c.now, { notifyAthlete: false });
    if (!res.ok) return ctx.answerCallbackQuery({ text: res.error, show_alert: true });
    await ctx.answerCallbackQuery({ text: "Séance rétablie" });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return reply(ctx, { ...res.message, text: res.message.text + (res.conjointAlerted ? "\n\n📨 Conjoint prévenu (dîner modifié)" : "") });
  });

  /** Met à jour les cases du message d'où vient l'appui (sans effet si rien ne change). */
  const refresh = async (ctx: FuelmeContext, date: string) => {
    const rows = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard;
    if (!rows) return;
    const checks = loadContext(deps.getDb(), date, deps.now()).checks;
    await ctx.editMessageReplyMarkup({ reply_markup: refreshChecks(rows, date, checks) }).catch(() => undefined);
  };

  // Cocher / décocher une prise ou le mouvement. Hier reste possible : le dîner se coche parfois après minuit.
  bot.callbackQuery(CHECK_RE, async (ctx) => {
    const [, action, date, key] = ctx.match as unknown as [string, "on" | "off" | "alt" | "skip", string, string];
    const now = deps.now();
    if (date !== now.date && date !== addDays(now.date, -1)) return stale(ctx);
    const db = deps.getDb();
    if (action === "skip") {
      // Une prise zappée n'est pas une prise mangée : elle reste non cochée (ni apport, ni série).
      clearMealLog(db, date, key);
      await ctx.answerCallbackQuery({ text: "Zappé" });
      return void (await ctx.editMessageReplyMarkup({ reply_markup: skippedKeyboard(date, key) }).catch(() => undefined));
    }
    if (key === MOVEMENT_KEY) setMovementStatus(db, date, action === "off" ? "pending" : "done");
    else if (action === "off") clearMealLog(db, date, key);
    // « on » ne remplace jamais un choix déjà fait dans l'appli (portion, autre plat).
    else if (action === "alt" || !mealLogsFor(db, date).has(key)) {
      // « Autre » appuyé deux fois : la taille déjà notée est gardée.
      const known = action === "alt" && mealLogsFor(db, date).get(key) === "hors_plan";
      const res = known ? { ok: true } : logMeal(db, date, key, action === "alt" ? "hors_plan" : "valide", now);
      if (!res.ok) return ctx.answerCallbackQuery({ text: "Cette prise n'est plus au plan : tape /cocher pour la liste à jour", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: action === "off" ? "Décoché" : action === "alt" ? "Noté : autre chose que prévu" : "Coché ✅" });
    await refresh(ctx, date);
    if (action === "alt" && isMainMeal(key)) return reply(ctx, offPlanSizeMessage(date, key, mealLabel(key)));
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

  bot.callbackQuery(/^feel:(ok|faim|fatigue|les_deux):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const [, feeling, date] = ctx.match as unknown as [string, Feeling, string];
    const now = deps.now();
    if (date !== now.date && date !== addDays(now.date, -1)) return stale(ctx);
    saveFeeling(deps.getDb(), date, feeling);
    await ctx.answerCallbackQuery({ text: "Noté, merci" });
    // La question disparaît du message, les cases à cocher restent.
    const rows = ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? [];
    const rest = rows.filter((r) => !r.some((b) => "callback_data" in b && b.callback_data?.startsWith("feel:")));
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: rest } }).catch(() => undefined);
    return reply(ctx, { text: [`<b>${FEELING_LABEL[feeling]}</b>`, ...loadFeeling(deps.getDb(), date).advice.map(esc)].join("\n") });
  });

  bot.callbackQuery(/^taste:(adore|correct|bof|jamais):(\d+)$/, async (ctx) => {
    const [, taste, recipeId] = ctx.match as unknown as [string, Taste, string];
    const res = setTaste(deps.getDb(), Number(recipeId), taste, deps.now());
    if (!res) return ctx.answerCallbackQuery({ text: "Cette recette n'existe plus", show_alert: true });
    await ctx.answerCallbackQuery({ text: "Merci, c'est noté" });
    const msg = tasteDoneMessage(res.title, taste, res.planned);
    return void (await ctx.editMessageText(msg.text, opts()).catch(() => reply(ctx, msg)));
  });

  // Check-list du sac (aujourd'hui ou demain) : ouverte depuis un brief, puis cochée sur place.
  bot.callbackQuery(/^bag:(show|on|off):(\d{4}-\d{2}-\d{2})(?::([a-z_]+\d*))?$/, async (ctx) => {
    const [, action, date, key] = ctx.match as unknown as [string, "show" | "on" | "off", string, string | undefined];
    const now = deps.now();
    if (date !== now.date && date !== addDays(now.date, 1)) return stale(ctx);
    const known = action === "show" || (key !== undefined && packBagItem(deps.getDb(), date, key, action === "on", now));
    const msg = bagFor(date);
    if (!msg) return ctx.answerCallbackQuery({ text: "Pas de Bureau ce jour-là : pas de sac à préparer", show_alert: true });
    await ctx.answerCallbackQuery(known ? undefined : { text: "Le contenu du sac a changé, la liste est à jour" });
    if (action === "show") return reply(ctx, msg);
    return void (await ctx.editMessageText(msg.text, opts(msg.keyboard)).catch(() => undefined));
  });

  bot.callbackQuery(/^more:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    if (ctx.match[1] !== deps.now().date) return stale(ctx);
    await ctx.answerCallbackQuery();
    const c = context();
    return reply(ctx, dayDetails(c.plan, c.recipes, { oil: c.oil, creatineG: c.creatineG, motivation: motivationLines(deps.getDb(), c.plan, c.now, "matin") }));
  });

  /** Mode de la journée changé : le brief est remplacé sur place (renvoyé si Telegram refuse la modification). */
  const updateBrief = async (ctx: FuelmeContext) => {
    const c = context();
    const brief = briefFrom(c, shortMotivationLines(deps.getDb(), c.plan, c.now, "matin"));
    await ctx.editMessageText(brief.text, opts(brief.keyboard)).catch(() => reply(ctx, brief));
  };

  bot.callbackQuery(/^office:tt:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const date = ctx.match[1]!;
    if (!DATE_RE.test(date) || date !== deps.now().date) return stale(ctx);
    setOfficeDay(deps.getDb(), date, false);
    await ctx.answerCallbackQuery({ text: "Passé en Télétravail" });
    return updateBrief(ctx);
  });

  bot.callbackQuery(/^commute:(velotaf|voiture):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const date = ctx.match[2]!;
    if (!DATE_RE.test(date) || date !== deps.now().date) return stale(ctx);
    if (!isOfficeDay(deps.getDb(), date)) return stale(ctx); // plus un jour de Bureau
    const mode = ctx.match[1] as "velotaf" | "voiture";
    setCommuteMode(deps.getDb(), date, mode);
    await ctx.answerCallbackQuery({ text: mode === "voiture" ? "Passé en Voiture" : "Passé en Vélotaf" });
    return updateBrief(ctx);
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

  bot.callbackQuery(/^move:(done|skip):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    if (ctx.match[2] !== deps.now().date) return stale(ctx);
    const status = ctx.match[1] === "done" ? "done" : "skipped";
    setMovementStatus(deps.getDb(), ctx.match[2]!, status);
    await ctx.answerCallbackQuery({ text: status === "done" ? "Bravo ✅" : "Noté" });
    return void (await ctx.editMessageReplyMarkup().catch(() => undefined));
  });

  bot.on("callback_query:data", (ctx) => ctx.answerCallbackQuery());

  bot.catch((err) => console.error("[fuelme] Telegram :", err.error instanceof Error ? err.error.message : err.error));
  return bot;
}

export const BOT_COMMANDS = [
  { command: "today", description: "Brief du jour (Athlète)" },
  { command: "cocher", description: "Cocher mes prises et mon mouvement" },
  { command: "autre", description: "J'ai mangé autre chose, ou un extra" },
  { command: "sac", description: "Check-list du sac de bureau" },
  { command: "conjoint", description: "Carte du dîner de ce soir" },
  { command: "sos", description: "Fiches secours" },
  { command: "aide", description: "Aide" },
];
