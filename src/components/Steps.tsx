import Link from "next/link";
import { stepAction } from "@/app/day-actions";
import type { Step } from "@/domain/steps";
import { unbroken } from "@/domain/text";
import { clock } from "@/domain/time";
import { TapButton } from "./TapButton";

/** Ce qu'il faut, une chose par ligne ; la recette se déplie. */
export function StepLines({ step, className = "" }: { step: Step; className?: string }) {
  if (step.lines.length === 0) return null;
  return (
    <ul className={`flex flex-col gap-1 ${className}`}>
      {step.lines.map((l) => (
        <li key={l.text}>
          {l.list ? null : l.recipeId ? <Link href={`/recettes/${l.recipeId}`} className="underline decoration-zinc-300 underline-offset-4 dark:decoration-zinc-600">{unbroken(l.text)}</Link> : unbroken(l.text)}
          {l.how && l.how.length > 0 && (
            <details className="group">
              <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden ${l.list ? "justify-between" : "text-sm font-medium text-sky-700 dark:text-sky-400"}`}>
                {l.list ? unbroken(l.text) : "Comment faire"} <span aria-hidden className="shrink-0 text-sky-700 transition-transform group-open:rotate-180 dark:text-sky-400">▾</span>
              </summary>
              <ol className="mb-1 flex flex-col gap-1.5 rounded-xl bg-zinc-100 p-3 text-[15px] dark:bg-zinc-800">{l.how.map((h) => <li key={h}>{unbroken(h)}</li>)}</ol>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export const StepButton = ({ date, id, children, className = "" }: { date: string; id: string; children: React.ReactNode; className?: string }) => (
  <form action={stepAction}>
    <input type="hidden" name="date" value={date} />
    <TapButton name="step" value={id} className={`min-h-12 w-full text-base font-semibold ${className}`}>{children}</TapButton>
  </form>
);

const MAIN_BUTTON = "bg-green-700 text-white";
const QUIET_BUTTON = "bg-zinc-100 dark:bg-zinc-800";

/** « Maintenant » : une consigne, et un bouton dont on peut se passer (l'écran avance tout seul). */
export function NowStep({ step, date, evening, note, canEdit }: { step: Step; date: string; evening: boolean; note?: string | null; canEdit: boolean }) {
  // Le batch se suit sur sa page : c'est elle, le bouton principal.
  const [onPage, here] = step.kind === "batch" ? [MAIN_BUTTON, QUIET_BUTTON] : [QUIET_BUTTON, MAIN_BUTTON];
  return (
    <section aria-label="Maintenant" className="rounded-2xl border-2 border-zinc-900 bg-white p-4 shadow-sm dark:border-zinc-100 dark:bg-zinc-900">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Maintenant · <span className="tabular-nums normal-case">{clock(step.time)}</span></p>
      <h2 className="mt-1 text-2xl font-bold leading-tight">{unbroken(step.title)}</h2>
      <StepLines step={step} className="mt-2 text-[17px] leading-snug" />
      {step.link && <Link href={step.link.href} className={`mt-3 flex min-h-12 items-center justify-center rounded-xl px-3 font-semibold ${onPage}`}>{step.link.label}</Link>}
      {note && <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">{note}</p>}
      {canEdit && <div className="mt-3"><StepButton date={date} id={step.id} className={here}>{evening ? "Journée suivie" : (step.done ?? "Fait")}</StepButton></div>}
    </section>
  );
}

/** « Ensuite » : ce qui vient, pour ne pas y penser. `main` : il n'y a rien à faire d'ici là. */
export function NextStep({ step, tomorrow, main }: { step: Step; tomorrow: boolean; main: boolean }) {
  return (
    <section aria-label="Ensuite" className={`rounded-2xl bg-white p-4 shadow-sm dark:bg-zinc-900 ${main ? "border-2 border-zinc-900 dark:border-zinc-100" : "border border-zinc-200 dark:border-zinc-800"}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{tomorrow ? "Demain" : "Ensuite"} · <span className="tabular-nums normal-case">{clock(step.time)}</span></p>
      <h2 className={`mt-1 font-bold leading-tight ${main ? "text-2xl" : "text-lg"}`}>{unbroken(step.title)}</h2>
      <StepLines step={step} className={`mt-1 ${main ? "text-[17px] leading-snug" : "text-[15px] text-zinc-600 dark:text-zinc-400"}`} />
    </section>
  );
}

/** Une consigne dans « Toute ma journée ». */
export function StepRow({ step, state }: { step: Step; state: "done" | "now" | "past" | "later" }) {
  return (
    <li aria-current={state === "now" ? "step" : undefined} className={`flex gap-3 rounded-2xl bg-white p-3 dark:bg-zinc-900 ${state === "now" ? "border-2 border-zinc-900 dark:border-zinc-100" : "border border-zinc-200 dark:border-zinc-800"}`}>
      <span className={`w-16 shrink-0 pt-0.5 text-sm font-semibold tabular-nums ${state === "done" || state === "past" ? "text-zinc-500" : "text-zinc-700 dark:text-zinc-300"}`}>{clock(step.time)}</span>
      <div className="min-w-0 flex-1">
        <h2 className={`font-semibold leading-snug ${state === "done" || state === "past" ? "text-zinc-500" : ""}`}>
          {unbroken(step.title)}{state === "done" && <span className="ml-1 text-green-700 dark:text-green-400" aria-label="Fait">✓</span>}
        </h2>
        <StepLines step={step} className={`mt-0.5 text-[15px] ${state === "done" || state === "past" ? "text-zinc-500" : "text-zinc-700 dark:text-zinc-300"}`} />
        {step.link && <Link href={step.link.href} className="mt-1 flex min-h-11 items-center text-sm font-medium text-sky-700 dark:text-sky-400">{step.link.label} ›</Link>}
      </div>
    </li>
  );
}
