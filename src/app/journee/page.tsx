import Link from "next/link";
import { redirect } from "next/navigation";
import { syncAction } from "@/app/day-actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { BottomNav } from "@/components/BottomNav";
import { DayHeader } from "@/components/DayHeader";
import { FlashBanner } from "@/components/FlashBanner";
import { StepButton, StepRow } from "@/components/Steps";
import { TapButton } from "@/components/TapButton";
import { VacationCard } from "@/components/VacationCard";
import { ViewToggle } from "@/components/ViewToggle";
import type { Step } from "@/domain/steps";
import { addDays, toMinutes } from "@/domain/time";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { loadWeekDays } from "@/server/home";
import { getDb } from "@/server/runtime";
import { loadSteps, toClose } from "@/server/services/steps";
import { currentRole, currentView } from "@/server/session";
import { loadContext } from "@/server/telegram/context";
import { vacationFor } from "@/server/vacations";

export const dynamic = "force-dynamic";

const REFRESH_S = 60;

/** « Toute ma journée » : les consignes dans l'ordre, celles qui sont passées en gris. Un autre jour se lit de la même façon. */
export default async function DayPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if ((await currentView(role)) !== "athlete") redirect("/");
  const { d } = await searchParams;
  const db = getDb();
  const now = localNow();
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : now.date;
  const ctx = loadContext(db, date, now);
  const day = loadSteps(db, date, now, ctx);
  const vacation = vacationFor(db, date);
  const flash = await readFlash();
  const state = (s: Step) => {
    if (day.done.has(s.id)) return "done";
    if (date !== now.date) return date < now.date ? "past" : "later";
    return toMinutes(s.until) <= toMinutes(now.time) ? "past" : toMinutes(s.time) <= toMinutes(now.time) ? "now" : "later";
  };
  // Hier se valide encore aujourd'hui ; aujourd'hui se valide depuis l'accueil, le soir.
  const closable = role === "athlete" && date === addDays(now.date, -1) && toClose(db, date, now);
  return (
    <div className="flex flex-col gap-3 pb-24">
      {date === now.date && <AutoRefresh inS={REFRESH_S} stamp={now.time} />}
      {flash && <FlashBanner message={flash} />}
      <DayHeader date={date} today={now.date} days={loadWeekDays(db, date, now, [ctx.plan, ctx.tomorrowPlan])} base="/journee">
        {role === "athlete" && (
          <form action={syncAction}>
            <TapButton className="!px-2 text-xl" ariaLabel="Relire mes séances et mes agendas">↻</TapButton>
          </form>
        )}
      </DayHeader>
      {vacation && <VacationCard to={vacation.to} streak={null} athlete />}
      {day.steps.length > 0 ? (
        <ol className="flex flex-col gap-2" aria-label="Consignes de la journée">
          {day.steps.map((s) => <StepRow key={s.id} step={s} state={state(s)} />)}
        </ol>
      ) : (
        !vacation && <p className="text-zinc-500">Aucune consigne ce jour-là.</p>
      )}
      {closable && <StepButton date={date} id="soir" className="bg-green-700 text-white">Journée suivie</StepButton>}
      <div className="flex items-center justify-between gap-2 text-sm">
        <Link href={`/detail?d=${date}`} className="flex min-h-11 items-center font-medium text-sky-700 dark:text-sky-400">Le détail chiffré, ou corriger une prise ›</Link>
        <ViewToggle view="athlete" />
      </div>
      <BottomNav active="/" />
    </div>
  );
}
