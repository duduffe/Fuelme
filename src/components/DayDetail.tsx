import Link from "next/link";
import { commuteAction, officeAction } from "@/app/day-actions";
import { TRAVEL } from "@/domain/constants";
import { buildConjointCard, cookLine, type ConjointCard } from "@/domain/conjoint";
import { intakeLogKeys } from "@/domain/dayPlan";
import { daySummary, dayTimeline, officeBag } from "@/domain/daySummary";
import { dayTotals } from "@/domain/dayTotals";
import type { EveningKitchen } from "@/domain/evening";
import { eveningHeadline, type EveningTask } from "@/domain/eveningTasks";
import { fuelingText } from "@/domain/fuelingText";
import { PAUSE_TEXT } from "@/domain/goal";
import { nowIntakeIndex } from "@/domain/nowIntake";
import { isExtraKey } from "@/domain/offPlan";
import { RECOVERY_RULES } from "@/domain/recovery";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import type { Role } from "@/server/auth/core";
import { getConfig } from "@/server/connections";
import { getSetting } from "@/server/db/settings";
import { getEnv } from "@/server/env";
import { eveningKitchenFor } from "@/server/evening";
import { baseThawFor, eveningTasksFor } from "@/server/eveningTasks";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { loadWeekDays } from "@/server/home";
import { intervalsClientFromEnv } from "@/server/intervals/fromEnv";
import { loadPresence } from "@/server/partner";
import { officeDayInfo } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { adviceAfter, mealLogsFor, mealLogTimesFor, offPlanLogs } from "@/server/services/day";
import { allergyConflicts, athleteRecipesForDate, loadMealPlan, oilAdviceFor, recipesForDate } from "@/server/services/menu";
import { vacationFor } from "@/server/vacations";
import { BottomNav } from "./BottomNav";
import { DayHeader } from "./DayHeader";
import { FlashBanner } from "./FlashBanner";
import { IntakeRow } from "./Intakes";
import { MovementCard } from "./Movement";
import { ExtrasCard, OffPlanNext } from "./OffPlan";
import { AllergyBanner } from "./Partner";
import { SessionRow } from "./Sessions";
import { Badge, Card, COLOR_BG, COLOR_LABEL } from "./ui";
import { VacationCard } from "./VacationCard";
import { ViewToggle } from "./ViewToggle";

const TASK_ICON: Record<EveningTask["kind"], string> = { decongeler: "🧊", diner: "🍽", boite: "🍱", minibatch: "🥘", oeufs: "🥚" };

function syncLabel(at: string, tz: string): string {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(at));
}

function ConjointCardView({ card }: { card: ConjointCard }) {
  const a = card.athletePlate;
  if (card.familyOut) return <Card><p className="text-lg font-semibold">Resto en famille ce soir : rien à préparer.</p></Card>;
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
          <p className="mt-1 text-sm">{card.athleteAway === "resto" ? "Athlète au resto ce soir" : "🧳 Athlète en déplacement ce soir"} : pas d&apos;assiette à préparer.</p>
        ) : (<>
        <p className="mt-1">
          <strong>{a.proteinG} g</strong> de protéines
          {a.starchG !== null && <> · <strong>{a.starchG} g</strong> de {a.starchLabel ?? "féculents cuits"}, pesés à part</>}
        </p>
        {a.completeDish && <p className="mt-1 text-sm font-medium">{a.completeDish}</p>}
        {a.bread && <p className="text-xs text-zinc-500">Pour saucer : {a.bread}</p>}
        {a.vegetables && <p className="mt-1 text-sm">{a.vegetables}</p>}
        {a.lowFat && <p className="mt-1 text-sm">Pauvre en graisses (grosse séance demain matin)</p>}
        {a.sides.length > 0 && <p className="mt-1 text-sm">En plus : {a.sides.join(", ")}</p>}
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

/**
 * Le détail d'un jour : cibles, prises et séances une par une, à corriger. C'est l'accueil du Conjoint (la carte du
 * dîner) ; pour l'Athlète, une page à part, dont la journée n'a pas besoin.
 */
export async function DayDetail({ role, view, date, base }: { role: Role; view: Role; date: IsoDate; base: "/" | "/detail" }) {
  const env = getConfig(getDb(), getEnv());
  const db = getDb();
  const now = localNow();
  const tomorrow = addDays(date, 1);

  const plan = loadMealPlan(db, date, now);
  const vacation = vacationFor(db, date);
  const office = officeDayInfo(db, date);
  const tomorrowPlan = loadMealPlan(db, tomorrow, now);
  const monday = weekStart(date);
  const week = loadWeekDays(db, date, now, [plan, tomorrowPlan]);
  const logs = mealLogsFor(db, date);
  const logTimes = mealLogTimesFor(db, date, env.APP_TIMEZONE);
  const sync = getSetting(db, "intervals_sync_status");
  const syncConfigured = intervalsClientFromEnv(env) !== null;
  const canEdit = role === "athlete";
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
    plan, dinner: family.diner ?? null, tomorrow: recipesForDate(db, tomorrow),
    partnerAtDinner: presence.diner.present, allergy: conflicts, ...baseThawFor(db, date),
  });
  const evening = plan.isTravelDay ? null : eveningKitchenFor(db, date, plan);
  const tonight = evening ? eveningTasksFor(db, date) : { tasks: [], totalMin: 0 };
  const pauses = plan.targets.energy.goal.reasons.filter((r) => r !== "reglage");
  const logKeys = intakeLogKeys(plan.intakes);
  // Écarts du jour : le conseil « et maintenant » suit seulement le dernier (à l'heure près), aujourd'hui.
  const offPlan = offPlanLogs(db, date);
  const lastOff = date === now.date && offPlan.length > 0 ? offPlan.reduce((a, b) => ((b.time ?? now.time) >= (a.time ?? now.time) ? b : a)) : null;
  const offAdvice = lastOff ? adviceAfter(db, lastOff, now, plan) : null;
  const offPlanFor = (key: string) => {
    const l = offPlan.find((x) => x.key === key);
    return l ? { size: l.size, advice: l.key === lastOff?.key ? offAdvice : null } : undefined;
  };
  const nextIndex = date === now.date ? nowIntakeIndex(plan.intakes, (key) => !!logs.get(key), now.time) : -1;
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

  const top = (
    <>
      {flash && <FlashBanner message={flash} />}
      <DayHeader date={date} today={now.date} days={week} base={base}>
        <ViewToggle view={view} />
      </DayHeader>
    </>
  );

  // Vacances : les repères et les séances prévues, rien d'autre (ni menu, ni case à cocher, ni courses à faire).
  if (vacation)
    return (
      <div className="flex flex-col gap-4 pb-24">
        {top}
        <VacationCard to={vacation.to} streak={null} athlete={view === "athlete"} />
        {view === "athlete" && plan.sessions.length > 0 && (
          <ul className="flex flex-col gap-3" aria-label="Séances du jour">
            {plan.sessions.map((e) => <SessionRow key={e.workout.id} e={e} canEdit={canEdit} canZap={zappable(date)} timeline fueling={fuelingFor(e.workout.id)} />)}
          </ul>
        )}
        <BottomNav active="/" />
      </div>
    );

  return (
    <div className="flex flex-col gap-4 pb-24">
      {top}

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
                {plan.isTravelDay ? "🧳 Déplacement" : plan.isOfficeDay ? "🏢 Bureau" : plan.isLeaveDay ? "🏖 Congés" : "🏠 Télétravail"}
              </button>
            </form>
          ) : (
            <span className="opacity-80">· {plan.isTravelDay ? "Déplacement" : plan.isOfficeDay ? "Bureau" : plan.isLeaveDay ? "Congés" : "Télétravail"}</span>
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
              : pauses.length > 0 ? `Pas de déficit : ${pauses.map((r) => PAUSE_TEXT[r]).join(", ")}`
              : plan.j1.active ? "Pas de déficit : veille d'une grosse séance" : "Pas de déficit aujourd'hui : séance d'endurance ou grosse journée"}
          </p>
          </details>
        )}
      </section>

      <AllergyBanner conflicts={conflicts} week={monday} canEdit={canEdit} />

      {/* Écart du jour : la suite se lit tout de suite, sans descendre jusqu'au repas. */}
      {view === "athlete" && offAdvice && <OffPlanNext advice={offAdvice} />}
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
                <IntakeRow key={logKeys[t.k]} i={plan.intakes[t.k]!} logKey={logKeys[t.k]!} date={date} log={logs.get(logKeys[t.k]!)} loggedAt={logTimes.get(logKeys[t.k]!)} canEdit={canEdit} next={t.k === nextIndex} offPlan={offPlanFor(logKeys[t.k]!)}
                  changeHref={plan.intakes[t.k]!.kind in recipesToday && recipesToday[plan.intakes[t.k]!.kind as keyof typeof recipesToday] ? `/menu/choisir?w=${monday}&d=${date}&slot=${plan.intakes[t.k]!.kind}` : undefined}
                  recipe={plan.intakes[t.k]!.kind in recipesToday ? recipesToday[plan.intakes[t.k]!.kind as keyof typeof recipesToday] : undefined}
                  presence={plan.intakes[t.k]!.kind in presence ? presence[plan.intakes[t.k]!.kind as keyof typeof presence] : undefined} />
              ),
            ])}
          </ul>
          {date <= now.date && (canEdit || offPlan.some((l) => isExtraKey(l.key))) && (
            <ExtrasCard date={date} extras={offPlan.filter((l) => isExtraKey(l.key)).map((l) => ({ ...l, advice: offPlanFor(l.key)?.advice ?? null }))} canEdit={canEdit} />
          )}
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
              <h2 className="font-semibold">{oil.status === "surplus" ? "⚠️ Surplus lipides" : "🫒 Huile et noix du jour"}</h2>
              <p className="mt-1 text-sm">{oil.text}</p>
              <p className="mt-1 text-xs text-zinc-500">Lipides des plats du jour : {String(oil.sumFatG).replace(".", ",")} g (cible {plan.targets.fatG.join("–")} g, huile et noix comprises)</p>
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

          <MovementCard plan={plan} canEdit={canEdit} />
        </>
      )}
      <BottomNav active="/" />
    </div>
  );
}
