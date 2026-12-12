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
  const mode = (d: WeekDay) => MODE[d.isTravel ? "travel" : d.isOffice ? "office" : "remote"];
  return (
    <div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => (
          <Link
            key={d.date}
            href={`/?d=${d.date}`}
            className={`flex min-h-11 w-full flex-col items-center rounded-xl py-1 ${d.date === selected ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : ""}`}
          >
            <span className="text-xs opacity-70">{LETTERS[d.weekday]}</span>
            <span className={`text-sm font-semibold ${d.date === today ? "underline" : ""}`}>{Number(d.date.slice(8))}</span>
            <span className="flex items-center gap-1">
              <span className={`h-2 w-2 rounded-full ${COLOR_DOT[d.color]}`} aria-label={`Jour ${d.color}`} />
              <span className="text-[10px] leading-none" aria-label={mode(d).label}>{mode(d).icon}</span>
            </span>
          </Link>
        ))}
      </div>
      {/* Bascules Bureau / Télétravail / Déplacement et transport : repliées (le calendrier prenait trop de place). */}
      {canEdit && (
        <details className="text-sm">
          <summary className="flex min-h-9 cursor-pointer items-center justify-center text-xs text-zinc-500">Changer bureau, télétravail ou transport</summary>
          <div className="mt-1 grid grid-cols-7 gap-1" aria-label="Lieu de travail de la semaine">
            {days.map((d) => (
              <div key={d.date} className="flex flex-col items-center gap-1">
                <form action={officeAction} className="w-full">
                  <input type="hidden" name="date" value={d.date} />
                  <TapButton name="value" value={mode(d).next} ariaLabel={`${d.date} : ${mode(d).label} (changer)`} className={`w-full px-0 text-base ${mode(d).cls}`}>
                    {mode(d).icon}
                  </TapButton>
                </form>
                {d.isOffice && d.commute && (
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
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
