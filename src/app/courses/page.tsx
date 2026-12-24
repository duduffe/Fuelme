import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { CopyButton } from "@/components/CopyButton";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { WeekFixes } from "@/components/WeekFixes";
import { parseWeek, WeekHeader } from "@/components/WeekNav";
import { formatQuantity, freezeText, leftToBuy, shoppingExport, shoppingKey, toFreeze, type ShoppingItem } from "@/domain/shopping";
import { weekStart } from "@/domain/time";
import { weekSteps } from "@/domain/weekNav";
import { getConfig } from "@/server/connections";
import { getSetting } from "@/server/db/settings";
import { getEnv } from "@/server/env";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { shoppingClosed } from "@/server/services/fridgeSync";
import { defaultMenuWeek, liveWeek, weekAffectedMeals, weekProgress } from "@/server/services/menu";
import { currentRole } from "@/server/session";
import { isVacationWeek } from "@/server/vacations";
import { finishShoppingAction, sendShoppingTelegramAction, sendShoppingTodoistAction, toggleItemAction } from "../menu/actions";

export const dynamic = "force-dynamic";

const summary = "flex min-h-11 cursor-pointer items-center font-medium";
const fold = "rounded-2xl border border-zinc-200 bg-white px-4 py-1 text-sm dark:border-zinc-800 dark:bg-zinc-900";
const plural = (n: number, one: string) => `${n} ${one}${n > 1 ? "s" : ""}`;

/** Une marque sur un article : dans le chariot, déjà à la maison, pas trouvé, ou « Il en manque ». */
function Mark({ week, item, list, on, label, className, children }: { week: string; item: ShoppingItem; list: "cart" | "home" | "missing" | "restock"; on: boolean; label: string; className: string; children: React.ReactNode }) {
  return (
    <form action={toggleItemAction} className={list === "cart" ? "min-w-0 flex-1" : "shrink-0"}>
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="key" value={item.key} />
      <input type="hidden" name="list" value={list} />
      <TapButton pressed={on} ariaLabel={`${item.name} : ${label}`} className={className}>{children}</TapButton>
    </form>
  );
}

/** La liste du samedi : le placard à vérifier, un magasin après l'autre, puis « Tout est acheté ». */
export default async function ShoppingPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const db = getDb();
  const now = localNow();
  const week = parseWeek((await searchParams).w, defaultMenuWeek(now.date), weekStart);
  const stored = liveWeek(db, week, now);
  const canEdit = role === "athlete";
  const away = isVacationWeek(db, week);
  const flash = await readFlash();
  const marks = stored?.shopping;
  const [checked, home, missing, restock] = [marks?.checked, marks?.home, marks?.missing, marks?.restock].map((x) => new Set(x ?? []));
  const affected = stored ? weekAffectedMeals(db, stored, now) : [];
  const left = marks ? leftToBuy(marks.groups, marks).reduce((n, g) => n + g.items.length, 0) : 0;
  const done = left === 0 || shoppingClosed(db, week);
  const pantry = (marks?.groups ?? []).flatMap((g) => g.items).filter((i) => i.pantry);
  const freeze = marks ? toFreeze(marks.groups) : [];
  const env = getConfig(db, getEnv());
  const tap = canEdit ? "" : "pointer-events-none";

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Liste de courses</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <WeekHeader away={away} base="/courses" week={week} today={now.date} {...weekSteps(weekProgress(stored, getSetting(db, "batch_done_week")), week, now.date)} />
      {away ? null : !stored ? (
        <Card>
          <p>La liste de courses se calcule à partir du menu, et cette semaine n&apos;en a pas encore.</p>
          <Link href={`/menu?w=${week}`} className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Étape 1 : aller au menu</Link>
        </Card>
      ) : (
        <>
          <WeekFixes week={week} meals={affected} canEdit={canEdit} />
          <Card>
            <h2 className="font-semibold">{done ? "Tout est acheté ✓" : `${plural(left, "article")} à acheter`}</h2>
            {freeze.length > 0 && <p className="mt-1 text-sm">{freezeText(freeze)}</p>}
            {canEdit && (
              <form action={finishShoppingAction} className="mt-3">
                <input type="hidden" name="week" value={week} />
                <TapButton name="done" value={done ? "0" : "1"} className={`min-h-12 w-full ${done ? "bg-zinc-100 dark:bg-zinc-800" : "bg-green-700 text-base text-white"}`}>{done ? "Je n'ai pas encore fait les courses" : "Tout est acheté"}</TapButton>
              </form>
            )}
          </Card>
          {pantry.length > 0 && (
            <details className={fold}>
              <summary className={summary}>Avant de partir, vérifie ton placard : {plural(pantry.length, "produit")}</summary>
              <ul className="pb-2">
                {pantry.map((i) => (
                  <li key={i.key} className="flex items-center gap-2 border-t border-zinc-100 text-base first:border-t-0 dark:border-zinc-800">
                    <span className="min-w-0 flex-1 leading-snug">{i.name} <span className="text-sm text-zinc-500">{formatQuantity(i.quantity, i.unit)}</span></span>
                    <Mark week={week} item={i} list="restock" on={restock!.has(i.key)} label="il en manque" className={`text-sm ${restock!.has(i.key) ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-zinc-100 dark:bg-zinc-800"} ${tap}`}>{restock!.has(i.key) ? "Dans la liste ✓" : "Il en manque"}</Mark>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!done && <p className="px-1 text-sm text-zinc-500">Touche un article pour le cocher. 🏠 j&apos;en ai déjà · ❌ introuvable</p>}
          {stored.shopping.groups.map((g) => {
            // Ce qui est à la maison ou introuvable passe en bas de son magasin.
            const last = (k: string) => Number(home!.has(k) || missing!.has(k));
            const visible = g.items.filter((i) => !i.pantry || restock!.has(i.key)).sort((a, b) => last(a.key) - last(b.key));
            if (!visible.length) return null;
            return (
              <Card key={g.store}>
                <h2 className="mb-1 font-semibold">{g.label}</h2>
                <ul>
                  {visible.map((i) => {
                    const [inCart, atHome, notFound] = [checked!.has(i.key), home!.has(i.key), missing!.has(i.key)];
                    const dim = inCart || atHome || notFound;
                    const needed = affected.some((m) => m.missing.some((n) => shoppingKey(n, i.unit) === i.key));
                    return (
                      <li key={i.key} className={`flex items-center gap-1 border-t border-zinc-100 first:border-t-0 dark:border-zinc-800 ${atHome ? "opacity-50" : ""}`}>
                        <Mark week={week} item={i} list="cart" on={inCart} label="dans le chariot" className={`flex w-full items-center gap-3 px-0 text-left text-base font-normal ${tap}`}>
                          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${inCart ? "border-vert bg-vert text-white" : "border-zinc-300 dark:border-zinc-600"}`}>{inCart ? "✓" : ""}</span>
                          {/* L'état passe sous le nom : sur un écran étroit, le nom garde toute la largeur. */}
                          <span className="min-w-0 flex-1 leading-snug">
                            <span className={dim ? "text-zinc-400 line-through" : ""}>{i.name}</span>
                            {atHome && <span className="block text-xs text-zinc-500">à la maison</span>}
                            {i.fridge && !atHome && <span className="block text-xs text-sky-700 dark:text-sky-300">au frigo : vérifie la quantité</span>}
                            {notFound && <span className="block text-xs font-medium text-rose-600">{needed ? "introuvable : change les repas, en haut" : "introuvable : tes plats se font sans"}</span>}
                            {i.guests?.map((x) => <span key={x.label} className="block text-xs text-sky-700 dark:text-sky-400">dont {formatQuantity(Math.min(x.quantity, i.quantity), i.unit)} pour les {x.label}</span>)}
                          </span>
                          <span className={`shrink-0 tabular-nums ${dim ? "text-zinc-400" : "font-semibold"}`}>{formatQuantity(i.quantity, i.unit)}</span>
                        </Mark>
                        <Mark week={week} item={i} list="home" on={atHome} label="déjà à la maison" className={`min-w-11 px-2 text-lg ${atHome ? "bg-amber-100 dark:bg-amber-950" : "bg-transparent"} ${tap}`}>🏠</Mark>
                        <Mark week={week} item={i} list="missing" on={notFound} label="introuvable" className={`min-w-11 px-2 text-lg ${notFound ? "bg-rose-100 dark:bg-rose-950" : "bg-transparent opacity-60"} ${tap}`}>❌</Mark>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
          {canEdit && !done && (
            <details className={fold}>
              <summary className={summary}>Envoyer la liste</summary>
              <div className="grid grid-cols-2 gap-2 pb-3">
                <form action={sendShoppingTelegramAction}>
                  <input type="hidden" name="week" value={week} />
                  <TapButton name="to" value="conjoint" className="w-full bg-zinc-100 dark:bg-zinc-800">À ton conjoint</TapButton>
                </form>
                <form action={sendShoppingTelegramAction}>
                  <input type="hidden" name="week" value={week} />
                  <TapButton name="to" value="athlete" className="w-full bg-zinc-100 dark:bg-zinc-800">Sur ton Telegram</TapButton>
                </form>
                <CopyButton text={shoppingExport(stored.shopping.groups, stored.shopping).join("\n")} label="Copier" className="bg-zinc-100 dark:bg-zinc-800" />
                {!!env.TODOIST_API_TOKEN && !!env.TODOIST_PROJECT_ID && (
                  <form action={sendShoppingTodoistAction}>
                    <input type="hidden" name="week" value={week} />
                    <TapButton className="w-full bg-zinc-100 dark:bg-zinc-800">Vers Todoist</TapButton>
                  </form>
                )}
              </div>
            </details>
          )}
          <Link href={`/frigo?w=${week}`} className={`${fold} flex min-h-11 items-center justify-between py-2`}>
            <span><span className="font-semibold">Mon frigo</span> <span className="text-zinc-500">{stored.shopping.fridge?.length ? `déjà retiré de la liste : ${stored.shopping.fridge.join(", ")}` : "ce que tu y notes sort de la liste"}</span></span>
            <span aria-hidden className="text-zinc-400">›</span>
          </Link>
          <details className={fold}>
            <summary className={summary}>Repères d&apos;achat</summary>
            <ul className="list-disc pb-2 pl-5">
              <li>Viande non Bleu-Blanc-Cœur : coupes maigres seulement (rumsteck, bavette, paleron, filet mignon de porc, blancs de volaille sans peau) ; ni pièces persillées ni saucisses.</li>
              <li>Surgelés : légumes 100 % bruts, sans sauce ni huile.</li>
              <li>Huiles : olive vierge extra pour la cuisson douce ; colza, noix ou lin vierges au réfrigérateur, à cru uniquement.</li>
              <li>Féculents : riz basmati, quinoa, patate douce, pâtes semi-complètes, lentilles (bocaux rincés).</li>
            </ul>
          </details>
        </>
      )}
      <BottomNav active="/courses" week={week} />
    </div>
  );
}
