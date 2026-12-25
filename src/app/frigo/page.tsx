import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { FlashBanner } from "@/components/FlashBanner";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, chip, formatDay } from "@/components/ui";
import { parseWeek } from "@/components/WeekNav";
import type { FridgeMatch } from "@/domain/fridge";
import { keepsLong } from "@/domain/leftovers";
import { RAW_FRIDGE_DAYS } from "@/domain/rawFood";
import { basesBySlug, cutById, MEAT_CUTS, recipeCuts } from "@/domain/purchases";
import { formatQuantity } from "@/domain/shopping";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { weekName } from "@/domain/weekNav";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { CookedList } from "@/components/CookedList";
import { RawList } from "@/components/RawList";
import { eatNowDishes, rawInFridge, readyBases, readyFoods } from "@/server/services/cooked";
import { fridgeView } from "@/server/services/fridge";
import { defaultMenuWeek, liveWeek, menuDays, passedUses, placementOptions, slotOver } from "@/server/services/menu";
import { purchaseOverview } from "@/server/services/purchases";
import { listRecipes, type RecipeWithId } from "@/server/services/recipes";
import { currentRole } from "@/server/session";
import { generateMenuAction } from "../menu/actions";
import { addFoodsAction, clearFridgeAction, deleteFoodAction, deletePurchaseAction, weighMeatAction } from "./actions";

export const dynamic = "force-dynamic";

/** Recettes affichées avant « Voir la suite ». */
const SHOWN = 8;
const MAX_SHOWN = 30;

/** Ajout en un tap, sans clavier. La viande demande ensuite son poids. */
const QUICK: readonly (readonly [string, readonly string[]])[] = [
  ["Légumes", ["Courgettes", "Carottes", "Tomates", "Poivrons", "Brocoli", "Haricots verts", "Champignons", "Salade", "Chou-fleur", "Aubergine", "Petits pois", "Concombre"]],
  ["Frais et œufs", ["Œufs", "Skyr", "Yaourts", "Fromage blanc", "Feta", "Mozzarella", "Emmental râpé", "Crème légère", "Lait"]],
  ["Restes et placard", ["Reste de poulet", "Reste de dinde", "Pommes de terre", "Patate douce", "Tomates concassées", "Haricots rouges", "Crevettes", "Colin"]],
];

const kg = (g: number) => formatQuantity(Math.round(g / 10) * 10, "g");
const amount = (i: { quantity: number | null; unit: "g" | "ml" | "piece" | null; note: string | null }) =>
  i.quantity !== null && i.unit ? (i.unit === "piece" ? `× ${(Math.round(i.quantity * 2) / 2 || 0.5).toLocaleString("fr-FR")}` : formatQuantity(Math.max(5, Math.round(i.quantity / 5) * 5), i.unit)) : (i.note ?? "");

export default async function FridgePage({ searchParams }: { searchParams: Promise<{ w?: string; repas?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const now = localNow();
  const sp = await searchParams;
  const week = parseWeek(sp.w, defaultMenuWeek(now.date), weekStart);
  const small = sp.repas === "matin";
  const db = getDb();
  const stored = liveWeek(db, week, now);
  const recipes = listRecipes(db);
  const meat = purchaseOverview(db, week, stored?.menu ?? null, menuDays(db, week, now));
  const passed = passedUses(db, now);
  const cooked = readyFoods(db, now, passed);
  const view = fridgeView(db, now, meat, recipes, readyBases(cooked), passed);
  const canEdit = role === "athlete";
  const flash = await readFlash();
  const weeks = [...new Set([weekStart(now.date), addDays(weekStart(now.date), 7), week])].sort();
  const unplanned = meat.cuts.filter((c) => c.recipes > 0 && c.meals.length === 0);
  const toWeigh = view.items.filter((i) => i.cuts.length > 0 && !i.cart);
  const weighed = new Set(toWeigh.map((i) => i.id));
  const raw = rawInFridge(db, now, passed).map((f) => ({ ...f, sources: f.sources.filter((x) => x.kind === "purchase" || !weighed.has(x.id)) })).filter((f) => f.sources.length > 0);
  const rawIds = new Set(raw.flatMap((f) => f.sources.filter((x) => x.kind === "food").map((x) => x.id)));
  const foods = view.items.filter((i) => !weighed.has(i.id) && !rawIds.has(i.id));
  // Des courses, ce qui se garde : replié, rien ne presse.
  const stocked = foods.filter((i) => i.cart && keepsLong(i.name, i.unit));
  const empty = view.items.length === 0 && meat.cuts.length === 0 && cooked.length === 0;

  const matches = (small ? view.small : view.main).slice(0, MAX_SHOWN);
  const ready = matches.filter((m) => m.missing.length === 0);
  const almost = matches.filter((m) => m.missing.length > 0 && m.missing.length <= 2);
  const placeable = canEdit ? placementOptions(db, week, [...ready, ...almost].map((m) => m.recipe.id), now) : null;

  // Viande des courses déjà destinée à un repas à venir : on prévient avant de l'utiliser pour un autre plat.
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const bases = basesBySlug(recipes);
  const upcoming = Object.entries(stored?.menu ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([d, day]) => (["dejeuner", "diner"] as const).flatMap((slot) => {
      const r = byId.get(day[slot]?.recipeId ?? -1);
      return r && !slotOver(d, slot, now) ? [{ id: r.id, when: `${formatDay(d, isoWeekday(d))}, ${SLOT_LABEL[slot].toLowerCase()}`, cuts: recipeCuts(r, bases).map((c) => c.id) }] : [];
    }));
  const reservedFor = (m: FridgeMatch<RecipeWithId>) => {
    const base = cooked.find((c) => c.planned.length > 0 && m.recipe.ingredients.some((i) => i.base === c.recipe.slug));
    if (base) return base.planned.map((p) => `${formatDay(p.date, isoWeekday(p.date))}, ${SLOT_LABEL[p.slot].toLowerCase()}`)[0];
    const cuts = view.items.filter((i) => i.cart && m.uses.includes(i.name)).flatMap((i) => i.cuts);
    return cuts.length ? upcoming.find((u) => u.id !== m.recipe.id && u.cuts.some((c) => cuts.includes(c)))?.when : undefined;
  };

  const recipeCard = (m: FridgeMatch<RecipeWithId>) => {
    const options = placeable?.get(m.recipe.id) ?? [];
    const reserved = reservedFor(m);
    const planned = options.find((o) => o.current?.recipeId === m.recipe.id);
    return (
      <li key={m.recipe.id} className="border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0 dark:border-zinc-800">
        <Link href={`/recettes/${m.recipe.id}`} className="flex items-start justify-between gap-2 font-medium leading-snug">
          <span>{m.recipe.title}<span className="ml-1 text-zinc-400" aria-hidden>›</span></span>
          <span className="shrink-0 text-sm font-normal tabular-nums text-zinc-500">{m.minutes} min</span>
        </Link>
        <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Avec : {m.uses.join(", ").toLowerCase()}</p>
        {m.missing.length > 0 && <p className="mt-0.5 text-sm font-medium text-amber-800 dark:text-amber-200">Il manque : {m.missing.join(", ")}</p>}
        {m.minor.length > 0 && <p className="mt-0.5 text-xs text-zinc-500">À vérifier : {m.minor.join(", ")}</p>}
        {reserved && !planned && <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">⚠ Déjà prévu au menu pour un autre repas : {reserved}</p>}
        {m.recipe.egg_status === "athlete_seule" && <p className="mt-1"><Badge tone="warn">🥚 Sans conjoint</Badge></p>}
        {canEdit && (planned ? (
          <p className="mt-2 text-sm font-medium text-sky-700 dark:text-sky-300">✓ Au menu : {formatDay(planned.date, isoWeekday(planned.date))}, {SLOT_LABEL[planned.slot].toLowerCase()}</p>
        ) : options.some((o) => o.ok) ? (
          <Link href={`/frigo/placer?w=${week}&r=${m.recipe.id}`} className="mt-2 flex min-h-11 items-center justify-center rounded-xl bg-zinc-100 text-sm font-medium dark:bg-zinc-800">＋ Mettre au menu</Link>
        ) : (
          <p className="mt-2 text-xs text-zinc-500">Ne convient à aucun repas restant de cette semaine.</p>
        ))}
      </li>
    );
  };
  const foodList = (list: typeof foods, label: string) => (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {list.map((i) => (
        <li key={i.id}>
          <form action={deleteFoodAction}>
            <input type="hidden" name="id" value={i.id} />
            <TapButton ariaLabel={`Retirer ${i.name}`} className="bg-zinc-100 dark:bg-zinc-800">
              {i.name}{amount(i) && <span className="ml-1 font-normal tabular-nums text-zinc-500">{amount(i)}</span>}{i.maybeGone && <span className="ml-1 font-normal text-amber-700 dark:text-amber-300">encore là ?</span>} <span className="ml-1 text-zinc-400" aria-hidden>✕</span>
            </TapButton>
          </form>
        </li>
      ))}
    </ul>
  );
  const recipeList = (list: FridgeMatch<RecipeWithId>[]) => (
    <>
      <ul>{list.slice(0, SHOWN).map(recipeCard)}</ul>
      {list.length > SHOWN && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-sky-700 dark:text-sky-300">Voir {list.length - SHOWN} recette{list.length - SHOWN > 1 ? "s" : ""} de plus</summary>
          <ul>{list.slice(SHOWN).map(recipeCard)}</ul>
        </details>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Mon frigo</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <nav aria-label="Semaine à cuisiner" className="grid grid-flow-col auto-cols-fr gap-2">
        {weeks.map((w) => (
          <Link key={w} href={`/frigo?w=${w}`} aria-current={w === week ? "page" : undefined}
            className={`flex min-h-11 flex-col items-center justify-center rounded-xl px-2 text-center text-xs leading-tight ${w === week ? "font-semibold" : ""} ${chip(w === week)}`}>
            <span>{weekName(w, now.date)}</span>
            <span className="opacity-70">{formatDay(w, 1)}</span>
          </Link>
        ))}
      </nav>

      <Card>
        <form action={addFoodsAction} className="flex flex-col gap-2">
          <input type="hidden" name="week" value={week} />
          <label htmlFor="foods" className="font-semibold">Qu&apos;est-ce que tu as ?</label>
          <textarea id="foods" name="text" rows={3} required maxLength={4000} placeholder="ex. 3 courgettes, 6 œufs, feta, 800 g de filets de poulet, reste de riz"
            className="w-full rounded-xl border border-zinc-300 p-3 text-base dark:border-zinc-700 dark:bg-zinc-900" />
          <p className="text-xs text-zinc-500">Sépare par des virgules. Les quantités sont facultatives, sauf le poids de la viande, qui guide le menu et les courses.</p>
          <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">＋ Ajouter</TapButton>
        </form>
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Ajouter sans taper <span className="ml-1 text-zinc-400" aria-hidden>▾</span></summary>
          <form action={addFoodsAction} className="flex flex-col gap-3 pb-1">
            <input type="hidden" name="week" value={week} />
            {[...QUICK, ["Viande et autres achats", MEAT_CUTS.map((c) => c.label.replace(/ \(.*\)$/, "").split(",")[0]!)] as const].map(([title, foods]) => (
              <div key={title}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</p>
                <div className="flex flex-wrap gap-2">
                  {foods.map((f) => <TapButton key={f} name="text" value={f} className="bg-zinc-100 dark:bg-zinc-800">{f}</TapButton>)}
                </div>
              </div>
            ))}
          </form>
        </details>
      </Card>

      {cooked.length > 0 && (
        <Card>
          <h2 className="mb-2 font-semibold">Déjà cuisiné</h2>
          <CookedList foods={cooked} now={now} eatNow={canEdit ? eatNowDishes(db, cooked, now) : new Set()} />
        </Card>
      )}

      {(raw.length > 0 || toWeigh.length > 0 || meat.cuts.length > 0) && (
        <Card>
          <h2 className="mb-2 font-semibold">Reste à cuisiner</h2>
          <RawList foods={raw} today={now.date} editable />
          <ul className={raw.length > 0 ? "mt-3 border-t border-zinc-100 dark:border-zinc-800" : ""}>
            {toWeigh.map((i) => (
              <li key={i.id} className="border-t border-zinc-100 py-2 first:border-t-0 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 leading-snug">
                    <span className="font-medium">🥩 {i.name}</span>
                    <span className="block text-xs text-zinc-500">Indique le poids : le menu et les courses en tiendront compte.</span>
                  </p>
                  <form action={deleteFoodAction}>
                    <input type="hidden" name="id" value={i.id} />
                    <TapButton ariaLabel={`Retirer ${i.name}`} className="min-w-11 text-zinc-500">✕</TapButton>
                  </form>
                </div>
                <form action={weighMeatAction} className="mt-1 grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input type="hidden" name="week" value={week} />
                  <input type="hidden" name="id" value={i.id} />
                  {i.cuts.length === 1 ? <input type="hidden" name="cut" value={i.cuts[0]} /> : (
                    <select name="cut" aria-label="Morceau" className="col-span-2 min-h-11 min-w-0 rounded-xl border border-zinc-300 bg-white px-2 text-base sm:col-span-1 dark:border-zinc-700 dark:bg-zinc-900">
                      {i.cuts.map((c) => <option key={c} value={c}>{cutById(c)?.label}</option>)}
                    </select>
                  )}
                  <input name="grams" inputMode="decimal" required aria-label={`Poids de ${i.name}, en grammes ou en kilos`} placeholder="Poids : 800 ou 1,2"
                    defaultValue={i.unit === "g" && i.quantity !== null ? i.quantity : undefined}
                    className="min-h-11 min-w-0 rounded-xl border border-zinc-300 px-3 text-base dark:border-zinc-700 dark:bg-zinc-900" />
                  <TapButton className="bg-zinc-900 px-5 text-white dark:bg-zinc-100 dark:text-zinc-900">OK</TapButton>
                </form>
              </li>
            ))}
          </ul>
          {meat.cuts.length > 0 && (
            <details className="mt-2">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Viande pesée : où va chaque achat <span className="ml-1 text-zinc-400" aria-hidden>▾</span></summary>
              <ul>
            {meat.cuts.map((c) => {
              const lines = meat.purchases.filter((p) => p.cut === c.cut.id);
              const boughtOn = lines.map((p) => p.boughtOn).sort()[0]!;
              const late = c.meals.find((m) => m.date > addDays(boughtOn, RAW_FRIDGE_DAYS));
              return (
                <li key={c.cut.id} className="border-t border-zinc-100 py-2 first:border-t-0 dark:border-zinc-800">
                  <p className="font-medium">🥩 {c.cut.label}</p>
                  {c.recipes === 0 && (
                    <p className="text-xs text-zinc-500">
                      Aucune recette du catalogue n&apos;utilise ce morceau.{" "}
                      {canEdit && <Link href="/recettes/nouvelle" className="font-medium underline">Ajouter une recette</Link>}
                    </p>
                  )}
                  {c.meals.map((m) => (
                    <p key={`${m.date}#${m.slot}`} className="text-xs text-zinc-600 dark:text-zinc-400">
                      {formatDay(m.date, isoWeekday(m.date))}, {SLOT_LABEL[m.slot].toLowerCase()} : {m.title} ({kg(m.grams)})
                    </p>
                  ))}
                  {c.meals.length > 0 && c.left >= 100 && <p className="text-xs text-zinc-600 dark:text-zinc-400">Reste environ {kg(c.left)} non prévu : à placer ci-dessous ou à congeler.</p>}
                  {late && <p className="text-xs text-zinc-600 dark:text-zinc-400">🧊 Servi à partir du {formatDay(late.date, isoWeekday(late.date))} : à congeler en rentrant, sauf date limite plus longue sur l&apos;étiquette.</p>}
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {lines.map((p) => (
                      <li key={p.id}>
                        <form action={deletePurchaseAction}>
                          <input type="hidden" name="week" value={week} />
                          <input type="hidden" name="id" value={p.id} />
                          <TapButton ariaLabel={`Retirer ${p.label} ${kg(p.grams)}`} className="bg-zinc-100 text-xs dark:bg-zinc-800">
                            {kg(p.grams)} · {formatDay(p.boughtOn, isoWeekday(p.boughtOn))} ✕
                          </TapButton>
                        </form>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
              </ul>
            </details>
          )}
        </Card>
      )}

      {view.items.length > 0 && (
        <Card>
          <h2 className="font-semibold">Légumes, frais et autres</h2>
          {foods.length > stocked.length && <div className="mt-2">{foodList(foods.filter((i) => !stocked.includes(i)), "Autres aliments")}</div>}
          {stocked.length > 0 && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-sky-700 dark:text-sky-300">Placard et congélateur : {stocked.length} produit{stocked.length > 1 ? "s" : ""}</summary>
              {foodList(stocked, "Placard et congélateur")}
            </details>
          )}
          <p className="mt-2 text-xs text-zinc-500">Un article coché dans Courses arrive ici. Un repas passé en retire ses ingrédients, sauf si tu as noté « autre chose » ; un plat « Cuisiné » dans Batch aussi. Touche un aliment pour l&apos;enlever.</p>
          {foods.some((i) => i.unused) && <p className="mt-2 text-xs text-zinc-500">Sans recette au catalogue : {foods.filter((i) => i.unused).map((i) => i.name).join(", ")}.</p>}
          {view.items.length > 1 && (
            <form action={clearFridgeAction} className="mt-2">
              <ConfirmSubmit message="Retirer tous les aliments, plats déjà cuisinés compris ? La viande pesée est gardée." className="min-h-11 w-full text-sm text-zinc-500">Vider le frigo</ConfirmSubmit>
            </form>
          )}
        </Card>
      )}

      {unplanned.length > 0 && (stored ? (
        <Card className="border-2 border-amber-400">
          <p className="text-sm">
            <strong>{unplanned.map((c) => c.cut.label).join(", ")}</strong> : pas encore au menu.{" "}
            {canEdit ? "Place un plat ci-dessous, ou régénère le menu pour les utiliser (tes choix manuels sont gardés)." : "Le profil Athlète régénère le menu pour en tenir compte."}
          </p>
          {canEdit && (
            <form action={generateMenuAction} className="mt-2">
              <input type="hidden" name="week" value={week} />
              <TapButton className="w-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">✨ Régénérer le menu avec ma viande</TapButton>
            </form>
          )}
        </Card>
      ) : (
        <Card><p className="text-sm">Le menu de cette semaine n&apos;est pas encore généré : il partira de cette viande. Tu peux aussi placer tes plats à la main ci-dessous.</p></Card>
      ))}

      {empty ? (
        <p className="text-center text-sm text-zinc-500">Note ce que tu as : les recettes possibles s&apos;affichent ici, avec ce qui manque.</p>
      ) : (
        <>
          <nav aria-label="Type de repas" className="grid grid-cols-2 gap-2">
            {([["Déjeuner, dîner", false], ["Petit-déj., collation", true]] as const).map(([label, value]) => (
              <Link key={label} href={`/frigo?w=${week}${value ? "&repas=matin" : ""}`} aria-current={value === small ? "page" : undefined}
                className={`flex min-h-11 items-center justify-center rounded-xl text-sm font-medium ${chip(value === small)}`}>{label}</Link>
            ))}
          </nav>
          {ready.length > 0 && (
            <Card className="border-2 border-emerald-400">
              <h2 className="mb-2 font-semibold">Tu as l&apos;essentiel</h2>
              {recipeList(ready)}
            </Card>
          )}
          {almost.length > 0 && (
            <Card>
              <h2 className="mb-2 font-semibold">Il manque 1 ou 2 choses</h2>
              {recipeList(almost)}
            </Card>
          )}
          {ready.length + almost.length === 0 && <Card><p className="text-sm">Aucune recette proche avec ces aliments. Ajoute une viande, des œufs ou un légume, ou ouvre les <Link href="/sos" className="font-medium underline">repas de secours</Link>.</p></Card>}
          <p className="text-xs text-zinc-500">Le fond de placard (huile, épices…) et les féculents secs (riz, pâtes, quinoa, semoule, lentilles) sont supposés à la maison.</p>
        </>
      )}
      <BottomNav active="/frigo" week={week} />
    </div>
  );
}
