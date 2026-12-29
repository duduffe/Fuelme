import { WithoutFields } from "./WithoutFields";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";

/** Champs « convives » communs au séjour et au repas invités. */
export function PartyFields({ childPortion, defaults }: { childPortion: number; defaults?: { adults: number; bigEaters: number; children: number; childPortion?: number; without?: readonly string[] } }) {
  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Adultes
          <input type="number" name="adults" min={0} max={20} defaultValue={defaults?.adults ?? 2} required className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Gros mangeurs
          <input type="number" name="big_eaters" min={0} max={20} defaultValue={defaults?.bigEaters ?? 0} required className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Enfants
          <input type="number" name="children" min={0} max={20} defaultValue={defaults?.children ?? 0} required className={input} />
        </label>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        Part d&apos;un enfant invité
        <input type="number" name="child_portion" min={0.3} max={1.2} step={0.1} defaultValue={defaults?.childPortion ?? childPortion} className={`${input} w-24`} />
      </label>
      <p className="-mt-2 text-xs text-zinc-500">Adulte = 1 part, gros mangeur (ado, sportif) = 1,3 part, enfant = {String(childPortion).replace(".", ",")} part comme les tiens (modifiable).</p>
      <details open={!!defaults?.without?.length} className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium">Ils mangent sans… (allergie, goûts)</summary>
        <WithoutFields defaults={defaults?.without} />
        <p className="mt-2 text-xs text-zinc-500">Écarté des repas pris avec eux seulement. Pour une allergie, vérifie aussi les étiquettes.</p>
      </details>
    </>
  );
}
