import { feelingAction } from "@/app/day-actions";
import { FEELING_LABEL, FEELINGS, type Feeling } from "@/domain/feeling";
import { TapButton } from "./TapButton";
import { Card } from "./ui";

/** « Faim et énergie » : une question par jour ; répondue, la carte se replie sur le conseil. */
export function FeelingCard({ date, today, advice }: { date: string; today: Feeling | null; advice: readonly string[] }) {
  const buttons = (
    <form action={feelingAction} className="mt-2 grid grid-cols-2 gap-1" aria-label="Faim et énergie">
      <input type="hidden" name="date" value={date} />
      {FEELINGS.map((f) => (
        <TapButton key={f} name="feeling" value={f} className={f === today ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" : "bg-zinc-100 dark:bg-zinc-800"}>{FEELING_LABEL[f]}</TapButton>
      ))}
    </form>
  );
  if (!today) return <Card><h2 className="font-semibold">Faim ou énergie, aujourd&apos;hui ?</h2>{buttons}</Card>;
  return (
    <Card>
      {advice.map((t) => <p key={t} className="text-sm [&+p]:mt-1">{t}</p>)}
      <details className="group text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none items-center text-zinc-600 dark:text-zinc-400 [&::-webkit-details-marker]:hidden">
          Faim et énergie : {FEELING_LABEL[today]} <span aria-hidden className="ml-1 transition-transform group-open:rotate-180">▾</span>
        </summary>
        {buttons}
      </details>
    </Card>
  );
}
