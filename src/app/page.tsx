import { getConfig } from "@/server/connections";
import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { buildConjointCard, cookLine, type ConjointCard } from "@/domain/conjoint";
import type { EaTrend } from "@/domain/ea";
import { dayTotals } from "@/domain/dayTotals";
import { intakeLogKeys } from "@/domain/dayPlan";
import { TRAVEL } from "@/domain/constants";
import { RECOVERY_RULES } from "@/domain/recovery";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { IntakeRow } from "@/components/Intakes";
import { MovementCard } from "@/components/Movement";
import { SessionRow } from "@/components/Sessions";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, COLOR_BG, COLOR_LABEL, formatDay } from "@/components/ui";
import { WeekStrip, type WeekDay } from "@/components/WeekStrip";
import { dayOverrides } from "@/server/db/schema";
import { getSetting } from "@/server/db/settings";
import { getEnv } from "@/server/env";
import { localNow } from "@/server/guard";
import { intervalsClientFromEnv } from "@/server/intervals/fromEnv";
import { loadDayPlan, officeDayInfo, retentionLikely } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { mealLogsFor, mealLogTimesFor } from "@/server/services/day";
import { loadEaTrend } from "@/server/services/ea";
import { treatFor } from "@/domain/treats";
import { treatPlannedOn } from "@/server/services/treats";
import { earnedRewards, loadMotivation, mantraFor } from "@/server/services/motivation";
import { allergyConflicts, athleteRecipesForDate, defaultMenuWeek, getWeek, oilAdviceFor, recipesForDate, weekProgress } from "@/server/services/menu";
import { dayName, weekName, weekSteps } from "@/domain/weekNav";
import { loadPresence } from "@/server/partner";
import { eveningKitchenFor } from "@/server/evening";
import { baseThawFor, eveningTasksFor } from "@/server/eveningTasks";
import { fuelingText } from "@/domain/fuelingText";
import { eveningHeadline, type EveningTask } from "@/domain/eveningTasks";

import type { EveningKitchen } from "@/domain/evening";
import { AllergyBanner } from "@/components/Partner";
import { BottomNav } from "@/components/BottomNav";
import { readFlash } from "@/server/flash";
import { currentRole, currentView } from "@/server/session";
import { FlashBanner } from "@/components/FlashBanner";
import { BodyTracking } from "@/components/BodyTracking";
import { recentMeasures } from "@/server/services/body";
import { loadCheckpoint } from "@/server/services/checkpoint";
import { setViewAction } from "./actions";
import { commuteAction, officeAction, syncAction } from "./day-actions";
import { daySummary, dayTimeline, officeBag } from "@/domain/daySummary";

const TASK_ICON: Record<EveningTask["kind"], string> = { decongeler: "🧊", diner: "🍽", boite: "🍱", minibatch: "🥘", oeufs: "🥚" };

export const dynamic = "force-dynamic";

function syncLabel(at: string, tz: string): string {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(at));
}

function ConjointCardView({ card }: { card: ConjointCard }) {
  const a = card.athletePlate;
  return (
    <>
      <Card>
        {!card.partnerAtDinner && <p className="mb-2 text-sm text-zinc-500">ℹ️ Dîner sans le conjoint ce soir (agenda ou choix manuel)</p>}
        {card.dinnerHasEggs && !card.partnerAtDinner && (
          <p className="mb-3 rounded-xl border-2 border-rouge bg-red-50 p-3 text-sm font-semibold text-red-900 dark:bg-red-950 dark:text-red-100">
            🥚 Plat contenant des œufs (prévu car tu es noté absent) : ne pas en manger.
          </p>
        )}
        {card.lateReturn && (
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            ⏰ <strong>Retour tardif de l&apos;Athlète</strong> : « {card.lateReturn.session} » jusqu&apos;à {card.lateReturn.sessionEnd} → son dîner à{" "}
            <strong>{card.lateReturn.dinnerTime}</strong> (au lieu de {card.lateReturn.plannedTime}). Garder son assiette au chaud.
          </p>
        )}
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">1 · Socle commun famille</h2>
        <p className="mt-1 text-lg font-semibold">{card.familyBase.dish ?? "Pas de plat planifié (menu de la semaine)"}</p>
        {card.familyBase.reheat && <p className="mt-1 text-sm">Réchauffage : {card.familyBase.reheat}</p>}
        {card.familyBase.cook && (
          <div className="mt-2 text-sm">
            <p className="font-medium">{cookLine(card.familyBase.cook)}</p>
            <ul className="mt-1 text-zinc-600 dark:text-zinc-300">{card.familyBase.cook.steps.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
      </Card>
      <Card>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">2 · Assiette Athlète (Lego)</h2>
        {card.athleteAway ? (
          <p className="mt-1 text-sm">🧳 Athlète en déplacement ce soir : pas d'assiette à préparer.</p>
        ) : (<>
        <p className="mt-1">
          <strong>{a.proteinG} g</strong> de protéines
          {a.starchG !== null && <> · <strong>{a.starchG} g</strong> de {a.starchLabel?.toLowerCase() ?? "féculents"} cuits, pesés à part</>}
        </p>
        {a.completeDish && <p className="mt-1 text-sm font-medium">{a.completeDish}</p>}
        {a.bread && <p className="text-xs text-zinc-500">Pour saucer : {a.bread}</p>}
        {a.vegetables && <p className="mt-1 text-sm">{a.vegetables}</p>}
        {a.lowFat && <p className="mt-1 text-sm">Pauvre en graisses (grosse séance demain matin)</p>}
        {card.oil && <p className="mt-1 text-sm">🫒 {card.oil}</p>}
        </>)}
      </Card>
      <Card>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">3 · Demain matin</h2>
        {card.tomorrowMorning.length ? (
          <ul className="mt-1 list-disc pl-5">{card.tomorrowMorning.map((t) => <li key={t}>{t}</li>)}</ul>
        ) : (
          <p className="mt-1 text-sm text-zinc-500">Rien à sortir du congélateur.</p>
        )}
      </Card>
    </>
  );
}

/** Tuile de cible (dans le bandeau coloré du jour). */
function Target({ label, value, extra }: { label: string; value: string; extra?: string | null }) {
  return (
    <div className="rounded-2xl bg-black/10 px-2.5 py-2">
      <p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p>
      <p className="whitespace-nowrap text-[15px] font-semibold tabular-nums leading-tight">{value}</p>
      {extra && <p className="text-[11px] leading-tight opacity-80">{extra}</p>}
    </div>
  );
}

const EA_LABEL = {
  basse: { text: "Basse (< 30 kcal/kg MM)", tone: "warn" },
  moderee: { text: "Modérée (30–45)", tone: "neutral" },
  optimale: { text: "Optimale (≥ 45)", tone: "ok" },
  insuffisant: { text: "Pas assez de jours validés", tone: "muted" },
} as const;

const COOK_LABEL: Record<EveningKitchen["who"], string> = {
  athlete: "toi",
  conjoint: "ton conjoint",
  les_deux: "toi ou ton conjoint",
  personne: "personne avant le dîner",
};

function EveningCard({ k, plan }: { k: EveningKitchen & { agendaKnown: boolean }; plan: { tasks: EveningTask[]; totalMin: number } }) {
  const head = eveningHeadline(plan.totalMin, k.minutes, k.level);
  return (
    <Card>
      <h2 className="font-semibold">🍳 {head.title}</h2>
      <p className="mt-1 text-sm">
        {head.available}
        {k.who !== "personne" && <> · en cuisine : {COOK_LABEL[k.who]}</>}
      </p>
      <p className="mt-1 text-xs text-zinc-500 tabular-nums">
        {k.freeMin} min libres entre {k.window.from} et le dîner ({k.window.to})
        {k.who === "les_deux" && k.athleteFreeMin < k.freeMin && <>, dont {k.athleteFreeMin} min pour toi (le reste : ton conjoint)</>}
      </p>
      {plan.tasks.length > 0 && (
        <>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {plan.tasks.map((t) => (
              <li key={t.text} className="flex gap-2">
                <span aria-hidden>{TASK_ICON[t.kind]}</span>
                {t.recipeId ? <Link href={`/recettes/${t.recipeId}`} className="text-sky-700 dark:text-sky-400">{t.text} ›</Link> : <span>{t.text}</span>}
              </li>
            ))}
          </ul>
          {plan.totalMin > k.minutes && (
            <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
              ⚠ {plan.totalMin} min prévues pour {k.minutes} min ce soir : avancer la boîte de demain ou échanger le dîner (« Changer » dans Menu)
            </p>
          )}
        </>
      )}
      {k.reasons.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-zinc-600 dark:text-zinc-400">
          {k.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {!k.agendaKnown && <p className="mt-2 text-xs text-zinc-500">Agenda non synchronisé : trajets du soir inconnus.</p>}
    </Card>
  );
}

function EaCard({ trend }: { trend: EaTrend }) {
  const s = EA_LABEL[trend.status];
  const counted = trend.days.filter((d) => d.ea !== null);
  const fueling = counted.reduce((s, d) => s + d.fuelingKcal, 0);
  const oil = counted.reduce((s, d) => s + d.oilKcal, 0);
  const enough = trend.status !== "insuffisant";
  const delta = trend.average !== null && trend.previousAverage !== null ? trend.average - trend.previousAverage : null;
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Disponibilité énergétique · 7 j</h2>
        <Badge tone={s.tone === "muted" ? "neutral" : s.tone}>{s.text}</Badge>
      </div>
      <p className="mt-1 text-sm">
        {enough && trend.average !== null ? (
          <>Moyenne <strong>{trend.average}</strong> kcal/kg de masse maigre</>
        ) : (
          <>
            {trend.completeDays} jour{trend.completeDays > 1 ? "s" : ""} complet{trend.completeDays > 1 ? "s" : ""} sur 7 — il en faut 3 pour une tendance.
            {trend.average !== null && <span className="text-zinc-500"> Provisoire : {trend.average} kcal/kg.</span>}
          </>
        )}
        {enough && delta !== null && <span className="text-zinc-500"> ({delta >= 0 ? "+" : ""}{delta.toFixed(1)} vs semaine précédente)</span>}
      </p>
      <div className="mt-2 flex items-end gap-1" aria-label="EA par jour">
        {trend.days.map((d) => (
          <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
            <div className={`w-full rounded-sm ${d.ea === null ? "bg-zinc-200 dark:bg-zinc-800" : d.ea < 30 ? "bg-amber-400" : d.ea < 45 ? "bg-sky-500" : "bg-vert"}`}
              style={{ height: `${d.ea === null ? 4 : Math.max(4, Math.min(48, d.ea))}px` }} title={d.ea === null ? "incomplet" : `${d.ea}`} />
            <span className="text-[10px] text-zinc-500">{Number(d.date.slice(8))}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-500">
        Indicateur de tendance (jours avec ≥ 3 prises validées), jamais une alerte sur une journée isolée.
        {fueling > 0 && <> Dont {fueling} kcal de fueling intra-effort estimé (40 g/h).</>}
        {oil > 0 && <> Dont {oil} kcal d&apos;huile crue conseillée (comptée avec le déjeuner / dîner validé).</>}
      </p>
    </Card>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const view = await currentView(role);
  const env = getConfig(getDb(), getEnv());
  const db = getDb();
  const now = localNow();
  const { d } = await searchParams;
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : now.date;
  const tomorrow = addDays(date, 1);

  const plan = loadDayPlan(db, date, now);
  const office = officeDayInfo(db, date);
  const tomorrowPlan = loadDayPlan(db, tomorrow, now);
  const monday = weekStart(date);
  const week: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    const p = day === date ? plan : day === tomorrow ? tomorrowPlan : loadDayPlan(db, day, now);
    return { date: day, weekday: isoWeekday(day), color: p.classification.color, isOffice: p.isOfficeDay, isTravel: p.isTravelDay, commute: p.commute };
  });
  const logs = mealLogsFor(db, date);
  const logTimes = mealLogTimesFor(db, date, env.APP_TIMEZONE);
  const stiffness = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get()?.tendonStiffness ?? false;
  const sync = getSetting(db, "intervals_sync_status");
  const syncConfigured = intervalsClientFromEnv(env) !== null;
  const canEdit = role === "athlete";
  // « À faire » : prochaine étape de la semaine à préparer (la suivante à partir du vendredi).
  const todo = (() => {
    if (!canEdit) return null;
    // Affichée quel que soit le jour regardé : en revenant d'une autre semaine, on retrouve où on en est.
    // Semaine à venir affichée : c'est son étape à elle ; sinon celle de la semaine à préparer.
    const target = [weekStart(date), defaultMenuWeek(now.date)].sort()[1]!;
    const step = weekSteps(weekProgress(getWeek(db, target)), target, now.date).steps.find((x) => x.state === "todo");
    return step ? { week: target, step } : null;
  })();
  const zappable = (day: string) => day === now.date || day === addDays(now.date, 1);
  const c = plan.classification;
  const flash = await readFlash();
  const family = recipesForDate(db, date);
  const recipesToday = athleteRecipesForDate(db, date);
  const presence = loadPresence(db, date);
  const oil = oilAdviceFor(db, date, plan);
  const totals = dayTotals(plan, recipesToday);
  const conflicts = allergyConflicts(db, date).map((c) => ({ slot: c.slot, date, title: c.recipe.title, reason: c.reason }));
  const card = buildConjointCard({
    plan, dinner: family.diner ?? null, tomorrow: recipesForDate(db, tomorrow), oil,
    partnerAtDinner: presence.diner.present, allergy: conflicts, ...baseThawFor(db, date),
  });
  const ea = date === now.date ? loadEaTrend(db, now.date) : null;
  const evening = plan.isTravelDay ? null : eveningKitchenFor(db, date, plan);
  const tonight = evening ? eveningTasksFor(db, date) : { tasks: [], totalMin: 0 };
  // Prochaine prise : la première d'aujourd'hui pas encore passée ni validée.
  // Motivation : mantra du jour affiché, séries de réussites sur la journée en cours.
  const mantra = mantraFor(db, plan, "matin");
  const motivation = date === now.date ? loadMotivation(db, now, plan) : null;
  const journee = motivation?.streaks.find((s) => s.id === "journee") ?? null;
  // Objectif affiché : le plaisir en jeu aujourd'hui, sinon le prochain.
  const goal = motivation ? (!motivation.stake.todayDone && motivation.stake.today) || motivation.stake.next : null;
  const earned = (motivation ? earnedRewards(db, now.date) : []).map((e) => {
    const treat = treatFor(e.reward);
    return { ...e, treat, plannedOn: treat ? treatPlannedOn(db, treat.slug, e.date, now.date) : null };
  });
  const sessionToday = plan.sessions.some((e) => e.category === "cardio" || e.category === "strength");
  const logKeys = intakeLogKeys(plan.intakes);
  const nextIndex = date === now.date ? plan.intakes.findIndex((i, k) => !i.locked && !logs.get(logKeys[k]!)) : -1;

  const creatine = getSetting(db, "creatine_reminder");
  const summary = [...daySummary(plan, { thawMorning: card.thisMorning }), ...(creatine.enabled ? [`💊 Créatine : ${String(creatine.doseG).replace(".", ",")} g (avec un repas)`] : [])];
  const bag = officeBag(plan, recipesToday);
  const bagTomorrow = date === now.date ? officeBag(tomorrowPlan, athleteRecipesForDate(db, tomorrow)) : [];
  const timeline = dayTimeline(plan);
  // Ravitaillement d'un bloc d'effort : affiché sur la première séance du bloc.
  const fuelingFor = (workoutId: string) => {
    const f = plan.intraFueling.find((x) => x.workoutId === workoutId);
    return f ? fuelingText(f) : null;
  };

  return (
    <div className="flex flex-col gap-4 pb-24">
      {flash && <FlashBanner message={flash} />}
      {/* Haut de page compact : la date et les réglages sur une ligne, la semaine sur la suivante. */}
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0 leading-tight">
          <h1 className="sr-only">Fuelme</h1>
          {dayName(date, now.date) && <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{dayName(date, now.date)}</p>}
          <p className="truncate text-xl font-bold">{formatDay(date, isoWeekday(date))}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {date !== now.date && (
            <Link href="/" className="flex min-h-9 items-center rounded-full bg-sky-100 px-3 text-sm font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200" aria-label="Revenir à aujourd'hui">↩ Auj.</Link>
          )}
          <form action={setViewAction}>
            <button name="view" value={view === "athlete" ? "conjoint" : "athlete"} className="min-h-9 rounded-full bg-zinc-200 px-3 text-sm dark:bg-zinc-800" aria-label={`Vue ${view === "athlete" ? "Athlète" : "Conjoint"} (changer)`}>
              {view === "athlete" ? "Athlète" : "Conjoint"} ⇄
            </button>
          </form>
          {canEdit && syncConfigured && (
            <form action={syncAction}>
              <button className="flex min-h-11 min-w-9 items-center justify-center text-xl" aria-label="Synchroniser les séances" title="Synchroniser les séances (intervals.icu)">↻</button>
            </form>
          )}
          <Link href="/reglages" className="flex min-h-11 min-w-9 items-center justify-center text-xl" aria-label="Réglages">⚙︎</Link>
        </div>
      </header>

      <WeekStrip days={week} selected={date} today={now.date} prev={`/?d=${weekStart(addDays(date, -7))}`} next={`/?d=${weekStart(addDays(date, 7))}`} />

      {todo && (
        <Link href={`/${todo.step.id}?w=${todo.week}`} className="flex items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <span>
            <span className="block text-xs font-semibold uppercase tracking-wide">À faire · {weekName(todo.week, now.date).toLowerCase()}</span>
            <span className="block font-semibold">Étape {todo.step.n} sur 3 : {todo.step.id === "menu" ? "générer le menu" : todo.step.id === "courses" ? "faire les courses" : "préparer le batch"}</span>
          </span>
          <span aria-hidden className="text-2xl">›</span>
        </Link>
      )}

      {view === "athlete" && plan.untimed && plan.untimed.today.length + plan.untimed.tomorrow.length > 0 && (
        <section role="alert" aria-label="Séances sans horaire" className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p className="font-semibold">⏰ Horaire à renseigner dans intervals.icu</p>
          {plan.untimed.today.map((u) => <p key={`t-${u.title}`} className="mt-1">{date === now.date ? "Aujourd'hui" : "Ce jour-là"} : « {u.title} », placée à {u.start.replace(":", " h ")} en attendant</p>)}
          {plan.untimed.tomorrow.map((u) => <p key={`d-${u.title}`} className="mt-1">{date === now.date ? "Demain" : "Le lendemain"} : « {u.title} », placée à {u.start.replace(":", " h ")} en attendant</p>)}
        </section>
      )}

      <section className={`rounded-2xl px-4 py-2 ${COLOR_BG[c.color]}`} aria-label="Type de journée">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">{COLOR_LABEL[c.color]}{c.color === "jaune" ? (c.kind === "jaune_force" ? " · musculation" : " · endurance") : ""}</span>
          {canEdit ? (
            <form action={officeAction}>
              <input type="hidden" name="date" value={date} />
              <button name="value" value={plan.isTravelDay ? "bureau" : plan.isOfficeDay ? "teletravail" : "deplacement"} className="min-h-9 rounded-full bg-black/15 px-3 text-xs" aria-label="Changer de lieu de travail">
                {plan.isTravelDay ? "🧳 Déplacement" : plan.isOfficeDay ? "🏢 Bureau" : "🏠 Télétravail"}
              </button>
            </form>
          ) : (
            <span className="opacity-80">· {plan.isTravelDay ? "Déplacement" : plan.isOfficeDay ? "Bureau" : "Télétravail"}</span>
          )}
          {plan.commute && (canEdit ? (
            <form action={commuteAction}>
              <input type="hidden" name="date" value={date} />
              <button name="value" value={plan.commute === "voiture" ? "velotaf" : "voiture"} className="min-h-9 rounded-full bg-black/15 px-3 text-xs" aria-label="Changer de transport">
                {plan.commute === "voiture" ? "🚗 Voiture" : "🚲 Vélotaf"}
              </button>
            </form>
          ) : (
            <span className="text-xs">{plan.commute === "voiture" ? "🚗 Voiture" : "🚲 Vélotaf"}</span>
          ))}
          {office.source === "agenda" && <span className="text-xs">· agenda {office.reason}</span>}
          {office.source === "manuel" && <span className="text-xs">· choix manuel</span>}
          {office.source === "manuel" && canEdit && (
            <form action={officeAction}>
              <input type="hidden" name="date" value={date} />
              <button name="value" value="defaut" className="min-h-8 rounded-full bg-black/15 px-3 text-xs">Auto</button>
            </form>
          )}
        </div>
        {view === "athlete" && (
          <ul className="mt-1 flex flex-col gap-0.5 text-sm" aria-label="Résumé de la journée">
            {summary.map((l) => <li key={l}>{l}</li>)}
          </ul>
        )}
        {view !== "athlete" && plan.j1.active && <p className="mt-1 text-sm">Dîner anticipé J-1 : {COLOR_LABEL[plan.dinnerColor]}</p>}
        {view === "athlete" && (plan.recovery.maintenance || plan.luteal.active) && (
          <div className="mt-1 flex flex-wrap gap-2 text-xs">
            {plan.recovery.maintenance && (
              <span className="rounded-full bg-black/15 px-2 py-0.5" title={plan.recovery.degraded.join(", ")}>
                Vert entretien{plan.intakes.find((i) => i.kind === "diner")?.starch?.bonusG && !recipesToday.diner?.starch_included ? ` · dîner ${RECOVERY_RULES.dinnerStarch.value} g` : ""}
              </span>
            )}
            {plan.luteal.active && <span className="rounded-full bg-black/15 px-2 py-0.5">Phase lutéale</span>}
          </div>
        )}
        {view === "athlete" && plan.luteal.notes.map((n) => <p key={n} className="mt-1 text-sm">{n}</p>)}
        {plan.isTravelDay && (
          <div className="mt-3 rounded-2xl bg-black/10 p-3 text-sm">
            <p className="font-semibold">🧳 {TRAVEL.title}</p>
            <p className="mt-1">{TRAVEL.kit}</p>
            <p className="mt-1">{TRAVEL.anchors}</p>
          </div>
        )}
        {view === "athlete" && (
          <details className="group mt-1 text-sm">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 text-xs opacity-80 [&::-webkit-details-marker]:hidden">
              Détails du jour (charge et cibles)
              <span aria-hidden className="text-base leading-none transition-transform group-open:rotate-180">▾</span>
            </summary>
            <p className="mt-1 text-sm">
              TSS cardio {Math.round(c.cardioTss)}
              {c.anyTssEstimated && <span className="ml-2 rounded-full bg-black/15 px-2 py-0.5 text-xs">TSS estimé</span>}
            </p>
          <div className="mt-2 grid grid-cols-3 gap-2" aria-label="Cibles du jour">
            <Target label="Protéines" value={`${plan.targets.proteinG.join("–")} g`} extra={plan.targets.effortProteinG > 0 ? `+ ${plan.targets.effortProteinG} g d'effort` : null} />
            <Target label="Glucides" value={`${plan.targets.plateCarbsG.join("–")} g`} extra={plan.targets.effortCarbsG[1] > 0 ? `+ ${plan.targets.effortCarbsG.join("–")} g à l'effort` : "à l'assiette"} />
            <Target label="Lipides" value={`${plan.targets.fatG.join("–")} g`} />
          </div>
          <p className="mt-2 text-xs opacity-80" aria-label="Déficit du jour">
            {plan.targets.energy.deficitKcal[1] > 0
              ? `Déficit visé : −${plan.targets.energy.deficitKcal[0] === plan.targets.energy.deficitKcal[1] ? plan.targets.energy.deficitKcal[0] : plan.targets.energy.deficitKcal.join(" à −")} kcal (phase « m'affiner »)`
              : plan.j1.active ? "Pas de déficit : veille d'une grosse séance" : "Pas de déficit aujourd'hui : séance d'endurance ou grosse journée"}
          </p>
          </details>
        )}
      </section>

      {view === "athlete" && (bag.length > 0 || bagTomorrow.length > 0) && (
        <Card>
          <h2 className="font-semibold">🎒 {bag.length > 0 ? "Dans mon sac pour le bureau" : "Mon sac de demain (bureau)"}</h2>
          {bag.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-sm" aria-label="Sac du jour">
              {bag.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
          {bagTomorrow.length > 0 && (
            <details className="mt-1 text-sm" open={bag.length === 0}>
              <summary className="flex min-h-9 cursor-pointer items-center font-medium text-zinc-600 dark:text-zinc-400">À préparer ce soir pour demain (bureau)</summary>
              <ul className="list-disc pl-5" aria-label="Sac de demain">
                {bagTomorrow.map((l) => <li key={l}>{l}</li>)}
              </ul>
            </details>
          )}
        </Card>
      )}

      {view === "athlete" && mantra && (
        <p className="px-2 text-center text-[15px] italic leading-snug text-zinc-700 dark:text-zinc-300">« {mantra.text} »</p>
      )}
      {view === "athlete" && motivation && journee && (
        <section aria-label="Séries de réussites" className="flex flex-col gap-2">
          <div className={`rounded-2xl border p-3 shadow-sm ${journee.todayDone ? "border-green-300 bg-green-50 dark:border-green-900 dark:bg-green-950" : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{journee.current > 0 ? "🔥 " : ""}{journee.current} journée{journee.current > 1 ? "s" : ""} complète{journee.current > 1 ? "s" : ""} d&apos;affilée</h2>
              {journee.best > journee.current && <span className="shrink-0 text-xs text-zinc-500">record {journee.best}</span>}
            </div>
            {goal && (
              <>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={goal.at} aria-valuenow={Math.min(journee.current, goal.at)}>
                  <div className="h-full rounded-full bg-vert" style={{ width: `${Math.min(100, Math.round((journee.current / goal.at) * 100))}%` }} />
                </div>
                <p className="mt-2 text-sm">🎁 <strong>{goal.at} jours</strong> : {goal.reward}</p>
              </>
            )}
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {journee.todayDone
                ? "Journée complète ✓ — bravo."
                : <>Aujourd&apos;hui, il reste : {motivation.remaining.join(", ")}.{motivation.stake.today && <strong> Fais-le et tu gagnes ton plaisir ce soir.</strong>}</>}
            </p>
            {earned.map((e) => (
              <div key={`${e.date}-${e.at}`} className="mt-1 text-sm font-medium text-green-800 dark:text-green-300">
                <p>🏅 Gagné le {formatDay(e.date, isoWeekday(e.date))} ({e.at} jours) : {e.reward}</p>
                {e.plannedOn && <p className="font-normal">Au dîner du {formatDay(e.plannedOn, isoWeekday(e.plannedOn))} ✓</p>}
                {canEdit && e.treat && !e.plannedOn && (
                  <Link href={`/menu/recompense?plat=${e.treat.slug}`} className="mt-1 flex min-h-11 items-center justify-center rounded-xl bg-green-700 px-4 font-semibold text-white">
                    🎁 Mettre au menu
                  </Link>
                )}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {motivation.streaks.filter((s) => s.id !== "journee").map((s) => (
              <div key={s.id} className={`rounded-2xl border p-2 text-center shadow-sm ${s.todayDone ? "border-green-300 bg-green-50 dark:border-green-900 dark:bg-green-950" : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"}`}>
                <p className="text-lg font-bold tabular-nums leading-tight">{s.current > 0 ? "🔥 " : ""}{s.current}</p>
                <p className="text-[11px] leading-tight text-zinc-600 dark:text-zinc-400">{s.id === "mouvement" ? "Mouvement" : s.label}</p>
                <p className="mt-0.5 text-[10px] leading-tight text-zinc-500">
                  {s.todayDone ? "fait aujourd'hui ✓" : s.id === "seances" && !sessionToday ? "pas de séance aujourd'hui" : s.current > 0 ? "à prolonger aujourd'hui" : "à lancer aujourd'hui"}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <AllergyBanner conflicts={conflicts} week={monday} canEdit={canEdit} />

      {view === "conjoint" ? (
        <ConjointCardView card={card} />
      ) : (
        <>

          {/* Chronologie du jour : prises et séances à leur heure, la séance avec son ravitaillement. */}
          <ul className="flex flex-col gap-3" aria-label="Chronologie du jour">
            {timeline.flatMap((t) => [
              // « Ce soir en cuisine » : à sa place dans la journée, juste avant le dîner (pas en tête le matin).
              ...(evening && !t.session && plan.intakes[t.k]!.kind === "diner" ? [<li key="soir"><EveningCard k={evening} plan={tonight} /></li>] : []),
              t.session ? (
                <SessionRow key={`s-${t.session.workout.id}`} e={t.session} canEdit={canEdit} canZap={zappable(date)} timeline fueling={fuelingFor(t.session.workout.id)} />
              ) : (
                <IntakeRow key={logKeys[t.k]} i={plan.intakes[t.k]!} logKey={logKeys[t.k]!} date={date} log={logs.get(logKeys[t.k]!)} loggedAt={logTimes.get(logKeys[t.k]!)} canEdit={canEdit} next={t.k === nextIndex}
                  changeHref={plan.intakes[t.k]!.kind in recipesToday && recipesToday[plan.intakes[t.k]!.kind as keyof typeof recipesToday] ? `/menu/choisir?w=${monday}&d=${date}&slot=${plan.intakes[t.k]!.kind}` : undefined}
                  recipe={plan.intakes[t.k]!.kind in recipesToday ? recipesToday[plan.intakes[t.k]!.kind as keyof typeof recipesToday] : undefined}
                  presence={plan.intakes[t.k]!.kind in presence ? presence[plan.intakes[t.k]!.kind as keyof typeof presence] : undefined} />
              ),
            ])}
          </ul>
          {evening && !plan.intakes.some((i) => i.kind === "diner") && <EveningCard k={evening} plan={tonight} />}

          <Card>
            <h2 className="mb-2 font-semibold">Séances de demain</h2>
            {tomorrowPlan.sessions.length === 0 && <p className="text-sm text-zinc-500">Aucune séance demain.</p>}
            {tomorrowPlan.sessions.length > 0 && (
              <>
                <ul>
                  {tomorrowPlan.sessions.map((e) => (
                    <SessionRow key={e.workout.id} e={e} canEdit={canEdit} canZap={zappable(tomorrow)} />
                  ))}
                </ul>
              </>
            )}
            <p className="mt-3 text-xs text-zinc-500">
              {!syncConfigured
                ? canEdit || role === "conjoint"
                  ? <>intervals.icu non connecté : <Link href="/reglages#connexions" className="font-medium text-sky-700 underline dark:text-sky-400">Réglages → Connexions</Link></>
                  : "intervals.icu non connecté"
                : sync
                  ? <>{sync.ok ? "Synchro" : <Badge tone="warn">Échec synchro</Badge>} {syncLabel(sync.at, env.APP_TIMEZONE)} — {sync.message}</>
                  : "Première synchro en cours…"}
            </p>
          </Card>


          {oil && (
            <Card className={oil.status === "surplus" ? "border-amber-400 bg-amber-50 dark:bg-amber-950" : ""}>
              <h2 className="font-semibold">{oil.status === "surplus" ? "⚠️ Surplus lipides" : "🫒 Marge Huile Crue"}</h2>
              <p className="mt-1 text-sm">{oil.text}</p>
              <p className="mt-1 text-xs text-zinc-500">Lipides des plats du jour : {oil.sumFatG} g (cible 75 g huile crue comprise, plafond 80 g)</p>
              {totals.complete ? (
                <p className="mt-2 text-sm tabular-nums">
                  Bilan planifié : <strong>{totals.proteinG} g</strong> prot. (cible {totals.proteinTarget.join("–")}
                  {totals.effortProteinG > 0 && <> + {totals.effortProteinG} g d'effort</>}) · <strong>{totals.carbsG} g</strong> gluc. d'assiette (cible {totals.carbsTarget.join("–")})
                </p>
              ) : (
                <p className="mt-2 text-xs text-zinc-500">Bilan du jour : menu incomplet ({totals.planned}/4)</p>
              )}
            </Card>
          )}

          <MovementCard plan={plan} tendonStiffness={stiffness} canEdit={canEdit} />

          {ea && <EaCard trend={ea} />}

          {date === now.date && <BodyTracking date={date} measures={recentMeasures(db, date)} goal={plan.targets.energy.goal} canEdit={canEdit} checkpoint={loadCheckpoint(db, date)} luteal={retentionLikely(db, date)} />}

        </>
      )}
      <BottomNav active="/" />
    </div>
  );
}
