import Link from "next/link";
import type { DayColor } from "@/domain/types";
import { officeAction } from "@/app/day-actions";
import { TapButton } from "./TapButton";
import { COLOR_DOT } from "./ui";

export interface WeekDay {
  date: string;
  weekday: number;
  color: DayColor;
  isOffice: boolean;
}

const LETTERS = ["", "L", "M", "M", "J", "V", "S", "D"];

/** Semaine : couleur du jour + bascule Bureau / Télétravail en 1 tap. */
export function WeekStrip({ days, selected, today, canEdit }: { days: WeekDay[]; selected: string; today: string; canEdit: boolean }) {
  return (
    <div className="grid grid-cols-7 gap-1">
      {days.map((d) => (
        <div key={d.date} className="flex flex-col items-center gap-1">
          <Link
            href={`/?d=${d.date}`}
            className={`flex w-full flex-col items-center rounded-xl py-1.5 ${d.date === selected ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : ""}`}
          >
            <span className="text-xs opacity-70">{LETTERS[d.weekday]}</span>
            <span className={`text-sm font-semibold ${d.date === today ? "underline" : ""}`}>{Number(d.date.slice(8))}</span>
            <span className={`mt-0.5 h-2 w-2 rounded-full ${COLOR_DOT[d.color]}`} aria-label={`Jour ${d.color}`} />
          </Link>
          {canEdit ? (
            <form action={officeAction} className="w-full">
              <input type="hidden" name="date" value={d.date} />
              <TapButton
                name="value"
                value={d.isOffice ? "teletravail" : "bureau"}
                ariaLabel={`${d.date} : ${d.isOffice ? "Bureau" : "Télétravail"} (changer)`}
                className={`w-full px-0 text-base ${d.isOffice ? "bg-sky-100 dark:bg-sky-950" : "bg-zinc-100 dark:bg-zinc-800"}`}
              >
                {d.isOffice ? "🏢" : "🏠"}
              </TapButton>
            </form>
          ) : (
            <span className="text-base">{d.isOffice ? "🏢" : "🏠"}</span>
          )}
        </div>
      ))}
    </div>
  );
}
