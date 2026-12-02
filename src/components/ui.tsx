import type { DayColor } from "@/domain/types";

export const COLOR_BG: Record<DayColor, string> = {
  vert: "bg-vert text-white",
  jaune: "bg-jaune text-zinc-900",
  rouge: "bg-rouge text-white",
};
export const COLOR_DOT: Record<DayColor, string> = { vert: "bg-vert", jaune: "bg-jaune", rouge: "bg-rouge" };
export const COLOR_LABEL: Record<DayColor, string> = { vert: "Jour Vert", jaune: "Jour Jaune", rouge: "Jour Rouge" };

export function Card({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`scroll-mt-16 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 ${className}`}>
      {children}
    </section>
  );
}

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "muted" }) {
  const tones = {
    neutral: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    ok: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
    warn: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
    muted: "bg-zinc-100 text-zinc-500 line-through dark:bg-zinc-800",
  } as const;
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

/** Segment de choix (chips) — le choix courant est mis en avant. */
export const chip = (active: boolean) =>
  active
    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
    : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";

const WEEKDAYS = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

export function formatDay(date: string, weekday: number): string {
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}
