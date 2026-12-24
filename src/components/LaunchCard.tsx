import { launchCheckAction } from "@/app/day-actions";
import { LAUNCH_CHECK_LABEL, LAUNCH_CHECKS, SEASON_RULES } from "@/domain/season";
import type { Launch } from "@/server/services/motivation";
import { TapButton } from "./TapButton";
import { Card } from "./ui";

/** Lancement de 14 jours : les règles du jour (« Journée suivie » les coche), puis le bilan à partir du 7ᵉ jour. */
export function LaunchCard({ launch, date, canEdit }: { launch: Launch; date: string; canEdit: boolean }) {
  const row = "flex min-h-11 w-full items-center gap-2 text-left text-sm";
  const box = (on: boolean) => (
    <span aria-hidden className={`flex size-6 shrink-0 items-center justify-center rounded-md text-sm ${on ? "bg-vert text-white" : "bg-zinc-200 dark:bg-zinc-700"}`}>{on ? "✓" : ""}</span>
  );
  return (
    <Card>
      <h2 className="font-semibold">🚀 {launch.day === null ? "Lancement terminé, bravo !" : `Lancement, jour ${launch.day} sur ${SEASON_RULES.launchDays}`}</h2>
      {launch.day !== null && (
        <ul className="mt-1">
          <li className={row}>{box(launch.complete)}<span>Mes 4 prises à 40 g de protéines <span className="text-zinc-500">(se coche avec tes repas)</span></span></li>
          {LAUNCH_CHECKS.map((c) => {
            const on = launch.checks.includes(c);
            return (
              <li key={c}>
                {canEdit ? (
                  <form action={launchCheckAction}>
                    <input type="hidden" name="date" value={date} />
                    <TapButton name="check" value={c} pressed={on} className={`${row} !px-0 !font-normal`}>{box(on)}<span>{LAUNCH_CHECK_LABEL[c]}</span></TapButton>
                  </form>
                ) : <div className={row}>{box(on)}<span>{LAUNCH_CHECK_LABEL[c]}</span></div>}
              </li>
            );
          })}
        </ul>
      )}
      {launch.day !== null && <p className="mt-1 text-xs text-zinc-500">« Journée suivie », le soir, coche tout.</p>}
      {launch.review.length > 0 && (
        <div className="mt-2 rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
          <p className="font-semibold">Ton bilan</p>
          <ul className="mt-1">{launch.review.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      )}
    </Card>
  );
}
