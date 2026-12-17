import { motivationLines } from "../services/motivation";
import { Bot, type Context } from "grammy";
import { isOfficeDay } from "../plan";
import type { BotConfig } from "grammy";
type UserFromGetMe = NonNullable<BotConfig<FuelmeContext>["botInfo"]>;
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { listSosRecipes } from "../db/recipes";
import { setCommuteMode, setMovementStatus, setOfficeDay } from "../services/day";
import { allergyConflicts, recipesForDate, swapMeal } from "../services/menu";
import { weekStart } from "@/domain/time";
import { zapWithAlerts } from "./alerts";
import { loadContext } from "./context";
import { splitMessage, truncate, type InlineKeyboard, type OutgoingMessage } from "./format";
import { conjointMessage, HELP_TEXT, morningBrief, sosMessage, zappable } from "./messages";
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
    const motivation = motivationLines(deps.getDb(), c.plan, deps.now(), "matin");
    return reply(ctx, morningBrief(c.plan, c.recipes, zappable(c.plan, c.tomorrowPlan).length > 0, { oil: c.oil, allergy: c.card.allergyAlerts, thawMorning: c.card.thisMorning, motivation, creatineG: c.creatineG }));
  });

  bot.command("conjoint", (ctx) => {
    const c = context();
    return reply(ctx, conjointMessage(c.card, c.now.date));
  });

  bot.command("sos", (ctx) => reply(ctx, sosMessage(listSosRecipes(deps.getDb()))));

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

  bot.callbackQuery(/^office:tt:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const date = ctx.match[1]!;
    if (!DATE_RE.test(date) || date !== deps.now().date) return stale(ctx);
    setOfficeDay(deps.getDb(), date, false);
    await ctx.answerCallbackQuery({ text: "Passé en Télétravail" });
    const c = context();
    const brief = morningBrief(c.plan, c.recipes, zappable(c.plan, c.tomorrowPlan).length > 0, { oil: c.oil, allergy: c.card.allergyAlerts, thawMorning: c.card.thisMorning, creatineG: c.creatineG });
    return reply(ctx, { text: `🏠 <b>Télétravail</b> — plan mis à jour\n\n${brief.text}`, keyboard: brief.keyboard });
  });

  bot.callbackQuery(/^commute:(velotaf|voiture):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const date = ctx.match[2]!;
    if (!DATE_RE.test(date) || date !== deps.now().date) return stale(ctx);
    if (!isOfficeDay(deps.getDb(), date)) return stale(ctx); // plus un jour de Bureau
    const mode = ctx.match[1] as "velotaf" | "voiture";
    setCommuteMode(deps.getDb(), date, mode);
    await ctx.answerCallbackQuery({ text: mode === "voiture" ? "Passé en Voiture" : "Passé en Vélotaf" });
    const c = context();
    const brief = morningBrief(c.plan, c.recipes, zappable(c.plan, c.tomorrowPlan).length > 0, { oil: c.oil, allergy: c.card.allergyAlerts, thawMorning: c.card.thisMorning, creatineG: c.creatineG });
    return reply(ctx, { text: `${mode === "voiture" ? "🚗 <b>Voiture</b>" : "🚲 <b>Vélotaf</b>"} — plan mis à jour\n\n${brief.text}`, keyboard: brief.keyboard });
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
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return reply(ctx, { text: status === "done" ? "✅ Mouvement du jour validé" : "❌ Mouvement du jour zappé" });
  });

  bot.on("callback_query:data", (ctx) => ctx.answerCallbackQuery());

  bot.catch((err) => console.error("[fuelme] Telegram :", err.error instanceof Error ? err.error.message : err.error));
  return bot;
}

export const BOT_COMMANDS = [
  { command: "today", description: "Brief du jour (Athlète)" },
  { command: "conjoint", description: "Carte du dîner de ce soir" },
  { command: "sos", description: "Fiches secours" },
  { command: "aide", description: "Aide" },
];
