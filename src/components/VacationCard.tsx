import Link from "next/link";
import { isoWeekday } from "@/domain/time";
import { VACATION_TIPS } from "@/domain/vacation";
import { Card, formatDay } from "./ui";

/** Accueil pendant les vacances : les repères remplacent le menu et les cases à cocher. */
export function VacationCard({ to, streak, athlete }: { to: string; streak: number | null; athlete: boolean }) {
  return (
    <Card>
      <h2 className="text-lg font-semibold">🏖 Vacances jusqu&apos;au {formatDay(to, isoWeekday(to))}</h2>
      {athlete ? (
        <>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Pas de menu, rien à cocher. Juste quelques repères :</p>
          <ul className="mt-2 list-disc pl-5">{VACATION_TIPS.map((t) => <li key={t} className="mt-1">{t}</li>)}</ul>
          {streak !== null && (
            <p className="mt-3 text-sm">
              {streak > 0 ? `🔥 Ta série repas est en pause à ${streak} jour${streak > 1 ? "s" : ""} : elle reprend à ton retour.` : "Tes séries sont en pause : tu repars tranquillement à ton retour."}
            </p>
          )}
        </>
      ) : (
        <p className="mt-1">Pas de dîner planifié ni de batch ces jours-là.</p>
      )}
      <Link href="/vacances" className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">{athlete ? "Changer les dates, ou je suis rentrée" : "Voir les dates"}</Link>
    </Card>
  );
}
