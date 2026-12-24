import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { BottomNav } from "@/components/BottomNav";
import { DayDetail } from "@/components/DayDetail";
import { DayHeader } from "@/components/DayHeader";
import { FlashBanner } from "@/components/FlashBanner";
import { AllergyBanner } from "@/components/Partner";
import { NextStep, NowStep, StepButton } from "@/components/Steps";
import { SurpriseNote } from "@/components/SurpriseNote";
import { VacationCard } from "@/components/VacationCard";
import { ViewToggle } from "@/components/ViewToggle";
import { clock, weekStart } from "@/domain/time";
import { weekName } from "@/domain/weekNav";
import { getSetting } from "@/server/db/settings";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { isEvening, loadHome, loadWeekDays, weekTodo } from "@/server/home";
import { getDb } from "@/server/runtime";
import { closingText } from "@/server/services/steps";
import { currentRole, currentView } from "@/server/session";
import { loadSurpriseNote } from "@/server/surpriseNote";
import { vacationFor } from "@/server/vacations";

export const dynamic = "force-dynamic";

const row = "flex min-h-12 items-center justify-between gap-3 rounded-2xl px-4 font-medium";
const TODO = { menu: "générer le menu", courses: "faire les courses", batch: "préparer le batch" } as const;

/**
 * L'accueil de l'Athlète (24 décembre 2026) : la consigne de maintenant, la suivante, et un bouton pour les imprévus.
 * Le reste est à un appui : toute la journée, le détail chiffré, les progrès. Le Conjoint garde la carte du dîner.
 */
export default async function Home({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const view = await currentView(role);
  const { d } = await searchParams;
  const now = localNow();
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : now.date;
  if (view === "conjoint") return <DayDetail role={role} view={view} date={date} base="/" />;
  if (date !== now.date) redirect(`/journee?d=${date}`);

  const db = getDb();
  const canEdit = role === "athlete";
  const home = loadHome(db, now);
  const { ctx, now: current, next } = home;
  const vacation = vacationFor(db, now.date);
  const note = loadSurpriseNote(db, now);
  const todo = canEdit ? weekTodo(db, now) : null;
  const flash = await readFlash();
  const conflicts = ctx.allergy.map((a) => ({ slot: a.slot, date: now.date, title: a.recipe.title, reason: a.reason }));

  return (
    <div className="flex flex-col gap-3 pb-24">
      <AutoRefresh inS={Math.max(1, home.changesInS - new Date().getSeconds())} stamp={now.time} />
      {flash && <FlashBanner message={flash} />}
      <DayHeader date={now.date} today={now.date} days={loadWeekDays(db, now.date, now, [ctx.plan, ctx.tomorrowPlan])} base="/journee">
        {role === "conjoint" && <ViewToggle view={view} />}
      </DayHeader>

      <AllergyBanner conflicts={conflicts} week={weekStart(now.date)} canEdit={canEdit} />
      {todo && (
        <Link href={`/${todo.step.id}?w=${todo.week}`} className="flex items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <span>
            <span className="block text-xs font-semibold uppercase tracking-wide">À faire · {weekName(todo.week, now.date).toLowerCase()}</span>
            <span className="block font-semibold">Étape {todo.step.n} sur 3 : {TODO[todo.step.id]}</span>
          </span>
          <span aria-hidden className="text-2xl">›</span>
        </Link>
      )}
      {canEdit && !getSetting(db, "usual_sessions").confirmedOn && (
        <Link href="/seances" className="flex items-center justify-between gap-3 rounded-2xl border-2 border-sky-500 bg-sky-50 p-3 text-sky-950 dark:bg-sky-950 dark:text-sky-100">
          <span>
            <span className="block text-xs font-semibold uppercase tracking-wide">Une seule fois · 1 min</span>
            <span className="block font-semibold">Confirme tes heures de séance</span>
          </span>
          <span aria-hidden className="text-2xl">›</span>
        </Link>
      )}
      {home.checkpointDue && (
        <Link href="/progres" className={`${row} bg-violet-50 text-violet-900 dark:bg-violet-950 dark:text-violet-200`}>
          Point des 4 semaines : 3 questions t&apos;attendent <span aria-hidden>›</span>
        </Link>
      )}
      {vacation && <VacationCard to={vacation.to} streak={null} athlete />}
      {canEdit && home.yesterday && <StepButton date={home.yesterday} id="soir" className="bg-zinc-200 dark:bg-zinc-800">Hier : journée suivie</StepButton>}

      {note && <SurpriseNote note={note} />}
      {current && (
        <NowStep step={current} date={now.date} evening={isEvening(current)} canEdit={canEdit}
          note={isEvening(current) && home.launch ? `Touche ${closingText(db, now.date)}` : null} />
      )}
      {!current && next && !vacation && <p className="px-1 font-medium">{next.tomorrow ? "Ta journée est finie. Repose-toi." : `Rien à faire avant ${clock(next.step.time)}.`}</p>}
      {next && <NextStep step={next.step} tomorrow={next.tomorrow} main={!current} />}

      {!vacation && canEdit && (
        <Link href="/imprevu" className={`${row} justify-center border-2 border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100`}>Un imprévu ?</Link>
      )}
      <Link href="/journee" className={`${row} bg-zinc-200/70 dark:bg-zinc-800`}>Toute ma journée <span aria-hidden>›</span></Link>
      {!vacation && home.line && (
        <Link href="/progres" className="flex min-h-11 items-center justify-center px-3 text-center text-[15px] text-zinc-600 dark:text-zinc-400">{home.line}</Link>
      )}
      <BottomNav active="/" />
    </div>
  );
}
