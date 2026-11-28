import type { PartnerPresence } from "@/domain/partner";
import { partnerAction } from "@/app/day-actions";
import { swapMealAction } from "@/app/menu/actions";
import { TapButton } from "./TapButton";
import { chip } from "./ui";

const SOURCE = { manuel: "choix manuel", bureau: "bureau", agenda: "agenda", defaut: "par défaut" } as const;

/** Bascule 1 tap « Avec conjoint / Sans conjoint » (+ retour à l'automatique si forcé). */
export function PartnerToggle({ date, slot, presence, canEdit, compact = false }: {
  date: string;
  slot: "dejeuner" | "diner";
  presence: PartnerPresence;
  canEdit: boolean;
  compact?: boolean;
}) {
  const label = presence.present ? "👫 Avec conjoint" : "🙋 Sans conjoint";
  if (!canEdit) return <span className="text-xs text-zinc-500">{label} · {SOURCE[presence.source]}</span>;
  return (
    <form action={partnerAction} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="slot" value={slot} />
      <TapButton name="value" value={presence.present ? "sans" : "avec"} pressed={presence.present}
        className={`${compact ? "min-h-9 px-2 text-xs" : ""} ${chip(presence.present)}`} ariaLabel={`${label} (changer)`}>
        {label}
      </TapButton>
      <span className="text-xs text-zinc-500">{presence.source === "agenda" ? presence.reason : SOURCE[presence.source]}</span>
      {presence.source === "manuel" && (
        <TapButton name="value" value="auto" className={`${compact ? "min-h-9 px-2 text-xs" : ""} text-sky-600`}>Auto</TapButton>
      )}
    </form>
  );
}

/** Bandeau rouge : plat « contient des œufs » prévu sur un repas partagé avec le conjoint. */
export function AllergyBanner({ conflicts, week, canEdit }: {
  conflicts: readonly { slot: "petit_dejeuner" | "dejeuner" | "collation" | "diner"; date: string; title: string; reason: string }[];
  week: string;
  canEdit: boolean;
}) {
  if (!conflicts.length) return null;
  return (
    <section role="alert" className="rounded-2xl border-2 border-rouge bg-red-50 p-4 text-red-900 dark:bg-red-950 dark:text-red-100">
      {conflicts.map((c) => (
        <div key={`${c.date}-${c.slot}`} className="flex flex-col gap-2">
          <p className="font-semibold">
            ⚠️ Allergie œufs : « {c.title} » (contient des œufs) est prévu au {c.slot === "diner" ? "dîner" : "déjeuner"}, partagé avec le conjoint ({c.reason}).
          </p>
          {canEdit && (
            <form action={swapMealAction}>
              <input type="hidden" name="week" value={week} />
              <input type="hidden" name="date" value={c.date} />
              <input type="hidden" name="slot" value={c.slot} />
              <TapButton className="w-full bg-rouge text-white">🔄 Changer le plat</TapButton>
            </form>
          )}
        </div>
      ))}
    </section>
  );
}
