import Link from "next/link";
import { addDays, weekStart } from "@/domain/time";
import type { DayColor } from "@/domain/types";
import { COLOR_BG, COLOR_DOT } from "./ui";

export interface WeekDay {
  date: string;
  weekday: number;
  color: DayColor;
  isOffice: boolean;
  isTravel?: boolean;
  isVacation?: boolean;
  /** Congés à la maison, notés dans l'agenda. */
  isLeave?: boolean;
  /** Transport d'un jour de Bureau. */
  commute?: "velotaf" | "voiture" | null;
}

const MODE = {
  office: { icon: "🏢", label: "Bureau" },
  remote: { icon: "🏠", label: "Télétravail" },
  travel: { icon: "🧳", label: "Déplacement" },
  leave: { icon: "🏖", label: "Congés" },
  vacation: { icon: "🏖", label: "Vacances" },
} as const;

const LETTERS = ["", "L", "M", "M", "J", "V", "S", "D"];
const arrow = "flex min-h-11 w-7 items-center justify-center text-xl text-zinc-500";

/**
 * Semaine sur une ligne : lettre, date, couleur du jour et lieu de travail. Le jour choisi prend la couleur
 * du jour. `base` : la page qui montre un jour (« /journee » pour l'Athlète, l'accueil pour le Conjoint).
 */
export function WeekStrip({ days, selected, today, base }: { days: WeekDay[]; selected: string; today: string; base: string }) {
  const week = (shift: number) => `${base}?d=${weekStart(addDays(selected, shift))}`;
  const mode = (d: WeekDay) => MODE[d.isVacation ? "vacation" : d.isTravel ? "travel" : d.isOffice ? "office" : d.isLeave ? "leave" : "remote"];
  return (
    <nav className="flex items-center gap-0.5" aria-label="Semaine">
      <Link href={week(-7)} className={arrow} aria-label="Semaine précédente" title="Semaine précédente">‹</Link>
      <div className="grid flex-1 grid-cols-7 gap-0.5">
        {days.map((d) => (
          <Link
            key={d.date}
            href={`${base}?d=${d.date}`}
            aria-current={d.date === selected ? "date" : undefined}
            className={`flex min-h-11 w-full flex-col items-center rounded-xl py-1 ${d.date === selected ? COLOR_BG[d.color] : ""}`}
          >
            <span className="text-[11px] leading-tight opacity-70">{LETTERS[d.weekday]}</span>
            <span className={`text-sm font-semibold leading-tight ${d.date === today ? "underline" : ""}`}>{Number(d.date.slice(8))}</span>
            <span className="flex items-center gap-0.5">
              {d.date !== selected && <span className={`h-2 w-2 rounded-full ${COLOR_DOT[d.color]}`} aria-label={`Jour ${d.color}`} />}
              <span className="text-[10px] leading-none" aria-label={mode(d).label}>{mode(d).icon}</span>
            </span>
          </Link>
        ))}
      </div>
      <Link href={week(7)} className={arrow} aria-label="Semaine suivante" title="Semaine suivante">›</Link>
    </nav>
  );
}
