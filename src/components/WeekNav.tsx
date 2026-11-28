import Link from "next/link";
import { addDays } from "@/domain/time";
import { formatDay } from "./ui";

export function WeekNav({ base, week }: { base: string; week: string }) {
  return (
    <nav className="flex items-center justify-between">
      <Link href={`${base}?w=${addDays(week, -7)}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Semaine précédente">‹</Link>
      <p className="font-semibold">Semaine du {formatDay(week, 1)}</p>
      <Link href={`${base}?w=${addDays(week, 7)}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Semaine suivante">›</Link>
    </nav>
  );
}

export function parseWeek(w: string | undefined, fallback: string, mondayOf: (d: string) => string): string {
  return w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? mondayOf(w) : fallback;
}
