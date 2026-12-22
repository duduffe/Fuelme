import { getConfig } from "@/server/connections";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { parseWeek, WeekHeader } from "@/components/WeekNav";
import { weekSteps } from "@/domain/weekNav";
import { weekStart } from "@/domain/time";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek, liveWeek, weekAffectedMeals, weekProgress } from "@/server/services/menu";
import { WeekFixes } from "@/components/WeekFixes";
import { isVacationWeek } from "@/server/vacations";
import { currentRole } from "@/server/session";
import { sendShoppingTelegramAction, sendShoppingTodoistAction, toggleItemAction } from "../menu/actions";
import { CopyButton } from "@/components/CopyButton";
import { FlashBanner } from "@/components/FlashBanner";
import { formatQuantity, shoppingExport } from "@/domain/shopping";
import { getEnv } from "@/server/env";
import { readFlash } from "@/server/flash";

export const dynamic = "force-dynamic";


export default async function ShoppingPage({ searchParams }: { searchParams: Promise<{ w?: string; placard?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const sp = await searchParams;
  const week = parseWeek(sp.w, defaultMenuWeek(localNow().date), weekStart);
  const stored = liveWeek(getDb(), week, localNow());
  const showPantry = sp.placard === "1";
  const checked = new Set(stored?.shopping.checked ?? []);
  const home = new Set(stored?.shopping.home ?? []);
  const missing = new Set(stored?.shopping.missing ?? []);
  const affected = stored ? weekAffectedMeals(getDb(), stored, localNow()) : [];
  const toBuy = stored ? shoppingExport(stored.shopping.groups, stored.shopping) : [];
  const canEdit = role === "athlete";
  const away = isVacationWeek(getDb(), week);
  const env = getConfig(getDb(), getEnv());
  const todoist = !!env.TODOIST_API_TOKEN && !!env.TODOIST_PROJECT_ID;
  const flash = await readFlash();

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Liste de courses</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <WeekHeader away={away} base="/courses" week={week} today={localNow().date} {...weekSteps(weekProgress(stored), week, localNow().date)} />
      {away ? null : !stored ? (
        <Card>
          <p>La liste de courses se calcule à partir du menu, et cette semaine n&apos;en a pas encore.</p>
          <Link href={`/menu?w=${week}`} className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Étape 1 : aller au menu</Link>
        </Card>
      ) : (
        <>
          <Card>
            <p className="text-sm"><strong>{toBuy.length}</strong> article{toBuy.length > 1 ? "s" : ""} à acheter (hors placard, « Déjà à la maison », chariot et « Pas trouvé »)</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <CopyButton text={toBuy.join("\n")} label="📋 Copier la liste" className="bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" />
              {canEdit && (
                <form action={sendShoppingTelegramAction}>
                  <input type="hidden" name="week" value={week} />
                  <TapButton name="to" value="athlete" className="w-full bg-sky-600 text-white">✈️ Sur Telegram</TapButton>
                </form>
              )}
              {canEdit && (
                <form action={sendShoppingTelegramAction}>
                  <input type="hidden" name="week" value={week} />
                  <TapButton name="to" value="conjoint" className="w-full bg-zinc-100 dark:bg-zinc-800">✈️ Au conjoint</TapButton>
                </form>
              )}
              {canEdit && todoist && (
                <form action={sendShoppingTodoistAction}>
                  <input type="hidden" name="week" value={week} />
                  <TapButton className="w-full bg-zinc-100 dark:bg-zinc-800">✅ Vers Todoist</TapButton>
                </form>
              )}
            </div>
            <p className="mt-2 text-xs text-zinc-500">Une ligne par article, préfixée par l&apos;enseigne : prête pour un Raccourci Apple « Rappels ».</p>
          </Card>
          <Link href={`/frigo?w=${week}`} className="flex min-h-11 items-center justify-between rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            <span><span className="font-semibold">🧊 Mon frigo</span> <span className="text-zinc-500">{stored.shopping.fridge?.length ? `déjà retiré de la liste : ${stored.shopping.fridge.join(", ")}` : "ce que tu y notes sort de la liste"}</span></span>
            <span aria-hidden className="text-zinc-400">›</span>
          </Link>
          <details className="rounded-2xl bg-emerald-50 px-4 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">Repères d&apos;achat (cadre Riché)</summary>
            <ul className="list-disc pb-2 pl-5">
              <li>Viande non Bleu-Blanc-Cœur : coupes maigres seulement (rumsteck, bavette, paleron, filet mignon de porc, blancs de volaille sans peau) ; ni pièces persillées ni saucisses.</li>
              <li>Surgelés : légumes 100 % bruts, sans sauce ni huile.</li>
              <li>Huiles : olive vierge extra pour la cuisson douce ; colza, noix ou lin vierges au réfrigérateur, à cru uniquement.</li>
              <li>Féculents : riz basmati, quinoa, patate douce, pâtes semi-complètes, lentilles (bocaux rincés).</li>
            </ul>
          </details>
          <WeekFixes week={week} meals={affected} canEdit={canEdit} />
          <div className="flex items-center justify-between text-sm">
            <span className="text-zinc-500">☐ chariot · 🏠 déjà à la maison · ❌ pas trouvé</span>
            <Link href={`/courses?w=${week}${showPantry ? "" : "&placard=1"}`} className="text-sky-600">
              {showPantry ? "Masquer le placard" : "Afficher le placard"}
            </Link>
          </div>
          {stored.shopping.groups.map((g) => {
            // « Déjà à la maison » et « Pas trouvé » rangés en bas de leur enseigne.
            const done = (k: string) => Number(home.has(k) || missing.has(k));
            const visible = g.items.filter((i) => showPantry || !i.pantry).sort((a, b) => done(a.key) - done(b.key));
            if (!visible.length) return null;
            return (
              <Card key={g.store}>
                <h2 className="mb-1 font-semibold">{g.label}</h2>
                <ul>
                  {visible.map((i) => {
                    const inCart = checked.has(i.key);
                    const atHome = home.has(i.key);
                    const notFound = missing.has(i.key);
                    const dim = inCart || atHome || notFound;
                    return (
                      <li key={i.key} className={`flex items-center gap-1 border-t border-zinc-100 first:border-t-0 dark:border-zinc-800 ${atHome ? "opacity-50" : ""}`}>
                        <form action={toggleItemAction} className="min-w-0 flex-1">
                          <input type="hidden" name="week" value={week} />
                          <input type="hidden" name="key" value={i.key} />
                          <input type="hidden" name="list" value="cart" />
                          <TapButton pressed={inCart} ariaLabel={`${i.name} : dans le chariot`} className={`flex w-full items-center gap-3 px-0 text-left text-base font-normal ${canEdit ? "" : "pointer-events-none"}`}>
                            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${inCart ? "border-vert bg-vert text-white" : "border-zinc-300 dark:border-zinc-600"}`}>{inCart ? "✓" : ""}</span>
                            {/* L'état passe sous le nom : sur un écran étroit, le nom garde toute la largeur. */}
                            <span className="min-w-0 flex-1 leading-snug">
                              <span className={dim ? "text-zinc-400 line-through" : ""}>{i.name}</span>
                              {i.pantry && <span className="ml-1 text-xs text-zinc-500">(placard)</span>}
                              {atHome && <span className="block text-xs text-zinc-500">à la maison</span>}
                              {i.fridge && !atHome && <span className="block text-xs text-sky-700 dark:text-sky-300">au frigo : vérifie la quantité</span>}
                              {notFound && <span className="block text-xs font-medium text-rose-600">pas trouvé</span>}
                              {i.guests?.map((g) => (
                                <span key={g.label} className="block text-xs text-sky-700 dark:text-sky-400">👥 dont {formatQuantity(Math.min(g.quantity, i.quantity), i.unit)} pour les {g.label}</span>
                              ))}
                            </span>
                            <span className={`shrink-0 tabular-nums ${dim ? "text-zinc-400" : "font-semibold"}`}>{formatQuantity(i.quantity, i.unit)}</span>
                          </TapButton>
                        </form>
                        <form action={toggleItemAction}>
                          <input type="hidden" name="week" value={week} />
                          <input type="hidden" name="key" value={i.key} />
                          <input type="hidden" name="list" value="home" />
                          <TapButton pressed={atHome} ariaLabel={`${i.name} : déjà à la maison`} className={`min-w-11 px-2 text-lg ${atHome ? "bg-amber-100 dark:bg-amber-950" : "bg-transparent"} ${canEdit ? "" : "pointer-events-none"}`}>
                            🏠
                          </TapButton>
                        </form>
                        <form action={toggleItemAction}>
                          <input type="hidden" name="week" value={week} />
                          <input type="hidden" name="key" value={i.key} />
                          <input type="hidden" name="list" value="missing" />
                          <TapButton pressed={notFound} ariaLabel={`${i.name} : pas trouvé`} className={`min-w-11 px-2 text-lg ${notFound ? "bg-rose-100 dark:bg-rose-950" : "bg-transparent opacity-60"} ${canEdit ? "" : "pointer-events-none"}`}>
                            ❌
                          </TapButton>
                        </form>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
        </>
      )}
      <BottomNav active="/courses" week={week} />
    </div>
  );
}
