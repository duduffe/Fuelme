import Link from "next/link";
import { isoWeekday } from "@/domain/time";
import { dayName } from "@/domain/weekNav";
import { formatDay } from "./ui";
import { WeekStrip, type WeekDay } from "./WeekStrip";

/** Haut de page d'un jour : la date et les réglages sur une ligne, la semaine sur la suivante. `children` : autres boutons. */
export function DayHeader({ date, today, days, base, children }: { date: string; today: string; days: WeekDay[]; base: string; children?: React.ReactNode }) {
  const name = dayName(date, today);
  return (
    <>
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0 leading-tight">
          <h1 className="sr-only">Fuelme</h1>
          {name && <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{name}</p>}
          <p className="truncate text-xl font-bold">{formatDay(date, isoWeekday(date))}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {date !== today && <Link href="/" className="flex min-h-11 items-center rounded-full bg-sky-100 px-3 text-sm font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200" aria-label="Revenir à aujourd'hui">↩ Auj.</Link>}
          {children}
          <Link href="/reglages" className="flex min-h-11 min-w-9 items-center justify-center text-xl" aria-label="Réglages">⚙︎</Link>
        </div>
      </header>
      <WeekStrip days={days} selected={date} today={today} base={base} />
    </>
  );
}
