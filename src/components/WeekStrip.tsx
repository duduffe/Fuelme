import Link from "next/link";
import type { DayColor } from "@/domain/types";
import { commuteAction, officeAction } from "@/app/day-actions";
import { TapButton } from "./TapButton";
import { COLOR_DOT } from "./ui";

export interface WeekDay {
  date: string;
  weekday: number;
  color: DayColor;
  isOffice: boolean;
  isTravel?: boolean;
  /** Transport d'un jour de Bureau. */
  commute?: "velotaf" | "voiture" | null;
}

const MODE = {
  office: { icon: "🏢", label: "Bureau", next: "teletravail", cls: "bg-sky-100 dark:bg-sky-950" },
  remote: { icon: "🏠", label: "Télétravail", next: "deplacement", cls: "bg-zinc-100 dark:bg-zinc-800" },
  travel: { icon: "🧳", label: "Déplacement", next: "bureau", cls: "bg-amber-100 dark:bg-amber-950" },
} as const;

const LETTERS = ["", "L", "M", "M", "J", "V", "S", "D"];

/** Semaine : couleur du jour + bascule Bureau → Télétravail → Déplacement en 1 tap. */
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
          {(() => {
            const m = MODE[d.isTravel ? "travel" : d.isOffice ? "office" : "remote"];
            return canEdit ? (
              <form action={officeAction} className="w-full">
                <input type="hidden" name="date" value={d.date} />
                <TapButton name="value" value={m.next} ariaLabel={`${d.date} : ${m.label} (changer)`} className={`w-full px-0 text-base ${m.cls}`}>
                  {m.icon}
                </TapButton>
              </form>
            ) : (
              <span className="text-base" aria-label={m.label}>{m.icon}</span>
            );
          })()}
          {d.isOffice && d.commute && (canEdit ? (
            <form action={commuteAction} className="w-full">
              <input type="hidden" name="date" value={d.date} />
              <TapButton
                name="value"
                value={d.commute === "voiture" ? "velotaf" : "voiture"}
                ariaLabel={`${d.date} : ${d.commute === "voiture" ? "Voiture" : "Vélotaf"} (changer)`}
                className="w-full px-0 text-base bg-zinc-50 dark:bg-zinc-900"
              >
                {d.commute === "voiture" ? "🚗" : "🚲"}
              </TapButton>
            </form>
          ) : (
            <span className="text-base">{d.commute === "voiture" ? "🚗" : "🚲"}</span>
          ))}
        </div>
      ))}
    </div>
  );
}
