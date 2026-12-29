import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { RELAX_LABEL } from "@/components/labels";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, COLOR_DOT, COLOR_LABEL, formatDay } from "@/components/ui";
import { parseWeek, WeekHeader } from "@/components/WeekNav";
import { dayName, menuComing } from "@/domain/weekNav";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { catalogSize, emptySlots, eveningWorkMin, isAssembly, overRepeatedSlots } from "@/domain/menu";
import { MEAL_SLOTS } from "@/domain/types";
import { localNow } from "@/server/guard";
import { getSetting } from "@/server/db/settings";
import { officeDayInfo } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { weekHeader } from "@/server/services/batchMove";
import { allergyConflicts, defaultMenuWeek, liveWeek, menuDays } from "@/server/services/menu";
import { pendingRepairs } from "@/server/services/repair";
import { listRecipes } from "@/server/services/recipes";
import { listPurchases } from "@/server/services/purchases";
import { shownFridge } from "@/server/services/fridge";
import { startManualWeekAction } from "../frigo/actions";
import { basesBySlug, cutById } from "@/domain/purchases";
import { weekDiscoveries } from "@/domain/flavors";
import { weekVegetables } from "@/domain/vegetables";
import { currentRole } from "@/server/session";
import { loadPresence } from "@/server/partner";
import { AllergyBanner, PartnerToggle } from "@/components/Partner";
import { generateMenuAction, swapMealAction } from "./actions";
import { FlashBanner } from "@/components/FlashBanner";
import { readFlash } from "@/server/flash";
import { loadGuests } from "@/server/guests";
import { withoutText } from "@/domain/without";
import { weekWish } from "@/server/wishes";
import { guestCount, partySummary } from "@/domain/guests";

export const dynamic = "force-dynamic";

/** Pourquoi un repas ne peut plus avoir lieu tel quel. */
const CHANGING_LABEL = { allergie: "Des œufs, et ton conjoint est là", sans: "Contient un aliment à éviter", bureau: "Pas prêt à emporter", trop_tard: "Ne se garde pas jusque-là", manque: "Il manque un article", batch: "Attend le batch" } as const;

const hm = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;

export default async function MenuPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const now = localNow();
  const week = parseWeek((await searchParams).w, defaultMenuWeek(now.date), weekStart);
  const db = getDb();
  const stored = liveWeek(db, week, now);
  const days = menuDays(db, week, now);
  const recipes = listRecipes(db);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  // Repas impossibles tels quels : l'appli les change toute seule, au plus tard la veille (`repairWeek`).
  const changing = stored ? pendingRepairs(db, week, now) : new Map<string, keyof typeof CHANGING_LABEL>();
  const repeated = stored ? overRepeatedSlots(stored.menu, recipes, days) : new Set<string>();
  // Portion en plus : boîte bureau d'un plat du batch servi au-delà de son rendement (la dernière de la semaine).
  const extraBox = new Set<string>();
  if (stored)
    for (const r of recipes) {
      if (!r.batch_cooking) continue;
      const uses = days.flatMap((d) => (["dejeuner", "diner"] as const).filter((s) => stored.menu[d.date]?.[s]?.recipeId === r.id).map((s) => ({ d, s })));
      const box = uses.filter((u) => u.s === "dejeuner" && u.d.isOffice).at(-1);
      if (box && uses.length > r.yield_athlete_meals) extraBox.add(`${box.d.date}#dejeuner`);
    }
  const presences = Object.fromEntries(days.map((d) => [d.date, loadPresence(db, d.date)]));
  const canEdit = role === "athlete";
  const coming = menuComing(week, now.date);
  // Toute la semaine en vacances : rien à générer.
  const away = days.every((d) => d.vacation);
  const leave = new Set(days.filter((d) => officeDayInfo(db, d.date).leave).map((d) => d.date));
  const flash = await readFlash();
  const wish = weekWish(db, week);
  const wished = [withoutText(wish.without), wish.cheap ? "pas chère" : ""].filter(Boolean).join(", ");
  const guests = loadGuests(db);
  const weekEnd = addDays(week, 6);
  const weekStays = guests.stays.filter((s) => s.from <= weekEnd && s.to >= week);
  const guestMeal = (date: string, slot: string) => guests.meals.find((m) => m.date === date && m.slot === slot);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Menu de la semaine</h1>
      {flash && <FlashBanner message={flash} />}
      <WeekHeader away={away} base="/menu" week={week} today={now.date} {...weekHeader(db, week, stored, now)} />
      {(() => {
        const bought = [...new Set([...listPurchases(db, week).map((p) => cutById(p.cut)?.label), ...shownFridge(db, now).map((i) => i.name)].filter(Boolean))];
        return (
          <Link href={`/frigo?w=${week}`} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            <span className="min-w-0">
              <span className="font-semibold">🧊 Mon frigo</span>
              <span className="block truncate text-xs text-zinc-500">{bought.length ? bought.join(", ") : "Note ce que tu as : recettes possibles et viande cuisinée en priorité."}</span>
            </span>
            <span aria-hidden className="text-zinc-400">›</span>
          </Link>
        );
      })()}
      {!stored && !away && (
        <Card className={coming ? "" : "border-2 border-amber-400"}>
          <h2 className="font-semibold">{coming ? "Ce menu se fera tout seul vendredi à 18 h" : "Étape 1 : générer le menu"}</h2>
          <p className="mt-1 text-sm">
            {coming
              ? "D'après tes séances, le bureau et ceux qui sont là. Tu n'as rien à faire."
              : canEdit
                ? "Fuelme choisit les repas de la semaine selon tes séances, le bureau, la présence du conjoint et le temps de batch. Tu pourras ensuite changer chaque plat."
                : "Le menu de cette semaine n'est pas encore généré (profil Athlète)."}
          </p>
          {canEdit && (
            <form action={generateMenuAction} className="mt-3">
              <input type="hidden" name="week" value={week} />
              <TapButton className={`w-full ${coming ? "bg-zinc-100 dark:bg-zinc-800" : "bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900"}`}>{coming ? "Le faire maintenant" : "✨ Générer le menu de la semaine"}</TapButton>
            </form>
          )}
          {canEdit && (
            <form action={startManualWeekAction} className="mt-2">
              <input type="hidden" name="week" value={week} />
              <TapButton className="w-full bg-zinc-100 dark:bg-zinc-800">Choisir mes repas moi-même</TapButton>
            </form>
          )}
        </Card>
      )}
      {stored && !away && canEdit && (
        <p className="text-center text-xs text-zinc-500">Touche le nom d&apos;un plat pour ouvrir sa recette. « Changer » passe au plat suivant, « Choisir… » ouvre la liste.</p>
      )}
      {stored && week <= now.date && now.date <= addDays(week, 6) && now.date !== week && (
        <a href="#aujourdhui" className="mx-auto flex min-h-9 items-center rounded-full bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">↓ Aller à aujourd&apos;hui</a>
      )}
      {stored && (() => {
        const goal = getSetting(db, "batch_work_max_min");
        const b = stored.batch;
        const dishes = (b.dishes ?? []).filter((d) => d.batch !== false && b.phases.some((ph) => ph.tasks.some((t) => t.recipeSlug === d.slug)));
        if (dishes.length === 0) return null;
        const over = Math.max(b.activeMin, b.launchedMin ?? 0) - goal;
        return (
          <Link href={`/batch?w=${week}`} className={`block rounded-2xl p-3 text-sm ${over > 0 ? "border-2 border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"}`}>
            <p className="font-semibold">
              {over > 0 ? "⚠ " : "✓ "}Batch : {dishes.length} plat{dishes.length > 1 ? "s" : ""} · {hm(b.activeMin)} de travail
              <span className="font-normal"> (objectif {hm(goal)})</span>
            </p>
            <p className="mt-0.5 text-xs">
              {over > 0
                ? `${over} min de trop : remplace un plat « Batch » par une cuisson du jour avec « Changer ».`
                : "Les plats « Batch » sont cuits en une fois et resservis en boîtes ; le reste se cuisine le jour même."}
            </p>
          </Link>
        );
      })()}
      {stored && (() => {
        // Variété des légumes : légumes différents des déjeuners et dîners de la semaine (plats différents).
        const ids = new Set(days.flatMap((d) => (["dejeuner", "diner"] as const).map((s) => stored.menu[d.date]?.[s]?.recipeId)).filter((x): x is number => x != null));
        const veg = weekVegetables([...ids].map((id) => byId.get(id)), basesBySlug(recipes));
        if (veg.length === 0) return null;
        const often = veg.filter((v) => v.dishes >= 4);
        return (
          <details className="rounded-2xl bg-emerald-50 px-4 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">
              🥦 {veg.length} légume{veg.length > 1 ? "s" : ""} différent{veg.length > 1 ? "s" : ""} cette semaine{often.length > 0 ? ` · beaucoup de ${often.map((v) => v.label).join(", ")}` : ""}
            </summary>
            <p className="pb-2">{veg.map((v) => `${v.label} (${v.dishes} plat${v.dishes > 1 ? "s" : ""})`).join(" · ")}</p>
            <p className="pb-2 text-xs">Hors entrées de crudités. Pour varier, « Changer » un plat dont le légume revient souvent.</p>
          </details>
        );
      })()}
      {stored && (() => {
        // Plats à découvrir de la semaine (cuisines d'ailleurs), au déjeuner ou au dîner.
        const found = weekDiscoveries(days.flatMap((d) => (["dejeuner", "diner"] as const).map((s) => byId.get(stored.menu[d.date]?.[s]?.recipeId ?? -1))));
        if (found.length === 0) return null;
        return (
          <details className="rounded-2xl bg-sky-50 px-4 py-2 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-200">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">
              🌍 {found.length} plat{found.length > 1 ? "s" : ""} à découvrir cette semaine
            </summary>
            <ul className="pb-2">
              {found.map((f) => (
                <li key={f.recipe.id}>
                  <Link href={`/recettes/${f.recipe.id}`} className="flex min-h-11 items-center underline">{f.recipe.title}</Link>
                </li>
              ))}
            </ul>
            <p className="pb-2 text-xs">Après l&apos;avoir goûté, note le plat dans « Mon avis » : le menu en tient compte.</p>
          </details>
        );
      })()}
      {canEdit ? (
        <Link href={`/menu/souhaits?w=${week}`} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          <span className="min-w-0">
            <span className="font-semibold">🛒 {wished ? `Semaine ${wished}` : "Semaine sans… ou pas chère"}</span>
            <span className="block text-xs text-zinc-500">{wished ? "Touche pour changer." : "Sans crevettes, sans gluten, ou les plats les moins chers."}</span>
          </span>
          <span aria-hidden className="text-zinc-400">›</span>
        </Link>
      ) : wished ? <p className="px-4 text-sm font-medium">🛒 Semaine {wished}</p> : null}
      <Link href="/invites" className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <span className="min-w-0">
          <span className="font-semibold">👥 Invités</span>
          <span className="block truncate text-xs text-zinc-500">
            {weekStays.length
              ? weekStays.map((s) => `${s.label || "Invités"} (${s.from.slice(8)}/${s.from.slice(5, 7)} → ${s.to.slice(8)}/${s.to.slice(5, 7)}, ${guestCount(s)} pers.)`).join(" · ") + " : quantités multipliées"
              : "Des invités sur une période ? Ta routine est gardée, les quantités suivent."}
          </span>
        </span>
        <span aria-hidden className="text-zinc-400">›</span>
      </Link>
      <Link href="/vacances" className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <span className="min-w-0">
          <span className="font-semibold">🏖 Vacances</span>
          <span className="block text-xs text-zinc-500">{days.some((d) => d.vacation) ? "Des jours de vacances cette semaine : pas de repas à prévoir." : "Quelques jours sans menu ? Tes séries t'attendent."}</span>
        </span>
        <span aria-hidden className="text-zinc-400">›</span>
      </Link>
      <AllergyBanner
        conflicts={days.filter((d) => d.date === now.date).flatMap((d) => allergyConflicts(db, d.date).map((c) => ({ slot: c.slot, date: d.date, title: c.recipe.title, reason: c.reason })))}
        week={week}
        canEdit={canEdit}
      />
      {stored && (() => {
        // Les repas passés restés vides ne sont plus à remplir.
        const empty = emptySlots(stored.menu, days.filter((d) => d.date >= now.date));
        const total = MEAL_SLOTS.reduce((n, s) => n + empty[s], 0);
        if (total === 0) return null;
        // Menu composé à la main : les vides sont voulus, l'appli propose seulement de compléter.
        const byHand = !days.some((d) => MEAL_SLOTS.some((s) => { const p = stored.menu[d.date]?.[s]; return p?.recipeId != null && !p.manual; }));
        if (byHand)
          return (
            <Card>
              <h2 className="font-semibold">{total} repas encore libre{total > 1 ? "s" : ""}</h2>
              <p className="mt-1 text-sm">Touche « choisir… » sur un repas, ou pars de <Link href={`/frigo?w=${week}`} className="font-medium underline">Mon frigo</Link>. Les courses suivent les plats choisis.</p>
              {canEdit && (
                <form action={generateMenuAction} className="mt-3">
                  <input type="hidden" name="week" value={week} />
                  <TapButton className="w-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">✨ Compléter les repas libres (mes choix sont gardés)</TapButton>
                </form>
              )}
            </Card>
          );
        const size = catalogSize(recipes);
        return (
          <Card className="border-2 border-amber-400">
            <h2 className="font-semibold">{total} repas sans recette cette semaine</h2>
            <p className="mt-1 text-sm">
              Un même plat n&apos;est cuisiné qu&apos;une fois par semaine (un dîner + des boîtes selon son rendement), jamais deux fois le même jour,
              et doit respecter la couleur du jour, la boîte bureau, sa durée de conservation, l&apos;allergie du conjoint{wish.without.length ? ` et ta semaine ${withoutText(wish.without)}` : ""}. Ajoute des recettes, surtout là où il en manque :
            </p>
            <ul className="mt-2 grid grid-cols-2 gap-1 text-sm">
              {MEAL_SLOTS.map((s) => (
                <li key={s} className={empty[s] > 0 ? "font-medium" : "text-zinc-500"}>
                  {SLOT_LABEL[s]} : {size[s]} recette{size[s] > 1 ? "s" : ""}{empty[s] > 0 ? ` · ${empty[s]} vide${empty[s] > 1 ? "s" : ""}` : ""}
                </li>
              ))}
            </ul>
            {canEdit && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Link href="/recettes/import" className="flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Importer (JSON)</Link>
                <Link href="/recettes/nouvelle" className="flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 text-sm font-medium dark:border-zinc-700">Ajouter une recette</Link>
              </div>
            )}
          </Card>
        );
      })()}
      {changing.size > 0 && (
        <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-200">
          {changing.size > 1 ? `${changing.size} repas ne conviennent plus` : "Un repas ne convient plus"} : Fuelme le{changing.size > 1 ? "s" : ""} change tout seul, au plus tard la veille. Tu n&apos;as rien à faire.
        </p>
      )}
      {repeated.size > 0 && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          ⚠ {repeated.size} repas reprennent un plat déjà cuisiné cette semaine (menu créé avant la règle « une préparation par plat ») :
          appuie sur « Tout régénérer » en bas de page pour corriger le menu et la liste de courses.
        </p>
      )}
      {stored && !away && days.map((day) => day.vacation ? (
        <Card key={day.date} className={day.date < now.date ? "opacity-60" : ""}>
          <h2 className="font-semibold">{formatDay(day.date, isoWeekday(day.date))}</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">🏖 Vacances, rien à prévoir</p>
        </Card>
      ) : (
        <Card key={day.date} id={day.date === now.date ? "aujourdhui" : undefined} className={day.date === now.date ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : day.date < now.date ? "opacity-60" : ""}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">
              {formatDay(day.date, isoWeekday(day.date))}
              {dayName(day.date, now.date) && (
                <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${day.date === now.date ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>{dayName(day.date, now.date)}</span>
              )}
            </h2>
            <div className="flex items-center gap-2 text-sm">
              <span className="flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium dark:bg-zinc-800">
                <span className={`h-2.5 w-2.5 rounded-full ${COLOR_DOT[day.colors.dejeuner]}`} aria-hidden />
                {COLOR_LABEL[day.colors.dejeuner].replace("Jour ", "")}
              </span>
              {day.colors.diner !== day.colors.dejeuner && <span className="text-xs">→ dîner <span className={`inline-block h-2.5 w-2.5 rounded-full align-middle ${COLOR_DOT[day.colors.diner]}`} aria-hidden /> {COLOR_LABEL[day.colors.diner].replace("Jour ", "")}</span>}
              {day.eveningMin !== undefined && (
                <span title="Temps de cuisine ce soir (agenda, séances, Bureau)" className="text-xs tabular-nums text-zinc-500">⏱ {day.eveningMin} min</span>
              )}
              <span title={day.travel ? "Déplacement" : day.isOffice ? "Bureau" : leave.has(day.date) ? "Congés" : "Maison"}>{day.travel ? "🧳" : day.isOffice ? "🏢" : leave.has(day.date) ? "🏖" : "🏠"}</span>
            </div>
          </div>
          <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
            {MEAL_SLOTS.map((slot) => {
              const pick = stored?.menu[day.date]?.[slot];
              const recipe = pick?.recipeId != null ? byId.get(pick.recipeId) : undefined;
              return (
                <li key={slot} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-zinc-500">
                      {SLOT_LABEL[slot]}
                      {recipe && (slot === "dejeuner" || slot === "diner") && (() => {
                        const prev = stored?.menu[addDays(day.date, -1)]?.diner.recipeId;
                        const assembly = isAssembly(recipe);
                        const label = recipe.batch_cooking
                          ? extraBox.has(`${day.date}#${slot}`) ? "Batch · portion en plus" : "Batch"
                          : slot === "dejeuner" && prev === recipe.id
                            ? "Reste d'hier soir"
                            : assembly
                              ? `Assemblage${slot === "dejeuner" && day.isOffice ? " la veille" : ""} · ${eveningWorkMin(recipe)} min`
                              : `Cuisson du jour · ${recipe.prep_active_min + recipe.temps_cuisson_autonome_min} min`;
                        return <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${recipe.batch_cooking || assembly ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>{label}</span>;
                      })()}
                    </p>
                    {canEdit && stored && !recipe ? (
                      <Link href={`/menu/choisir?w=${week}&d=${day.date}&slot=${slot}`} className="block font-medium leading-snug">
                        <span className="text-sm font-normal text-zinc-400">Aucune recette — choisir… ›</span>
                      </Link>
                    ) : recipe ? (
                      // Toucher le nom du plat ouvre sa recette (Athlète comme Conjoint) ; « Choisir… » est à droite.
                      <Link href={`/recettes/${recipe.id}`} className="block font-medium leading-snug">
                        <span className="line-clamp-2">{recipe.title}<span className="ml-1 text-zinc-400" aria-hidden>›</span></span>
                      </Link>
                    ) : (
                      <p className="text-sm text-zinc-400">{stored ? "Aucune recette (compatible ou supprimée)" : "—"}</p>
                    )}
                    {(slot === "dejeuner" || slot === "diner") && (
                      <div className="mt-1"><PartnerToggle date={day.date} slot={slot} presence={presences[day.date]![slot]} canEdit={canEdit} compact /></div>
                    )}
                    {(slot === "dejeuner" || slot === "diner") && (() => {
                      // Repas invités ponctuel (« J'ai des invités ») : convives en plus, plat à partager, allègement.
                      const g = guestMeal(day.date, slot);
                      const text = g ? `👥 ${partySummary(g)}${g.without?.length ? ` · ${withoutText(g.without)}` : ""}${g.lighten ? " · autres repas allégés" : ""}` : "👥 J'ai des invités";
                      const cls = `mt-1 inline-flex min-h-9 items-center rounded-full px-2.5 text-xs font-medium ${g ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`;
                      if (canEdit && stored && day.date >= now.date) return <Link href={`/menu/invites?w=${week}&d=${day.date}&slot=${slot}`} className={cls}>{text}</Link>;
                      return g ? <span className={cls}>{text}</span> : null;
                    })()}
                    <div className="flex flex-wrap gap-1">
                      {repeated.has(`${day.date}#${slot}`) && !changing.has(`${day.date}#${slot}`) && <Badge tone="warn">⚠ Trop répété</Badge>}
                      {recipe && day.travel && slot !== "diner" && !(slot === "dejeuner" && day.familyLunch) && <Badge tone="neutral">Déplacement : repas dehors</Badge>}
                      {changing.has(`${day.date}#${slot}`) && <Badge tone="neutral">{CHANGING_LABEL[changing.get(`${day.date}#${slot}`)!]} : il va changer</Badge>}
                      {pick?.manual && <Badge tone="neutral">Choix manuel</Badge>}
                      {pick?.relaxed.map((r) => <Badge key={r} tone="neutral">{RELAX_LABEL[r]}</Badge>)}
                    </div>
                  </div>
                  {canEdit && stored && (
                    <div className="flex shrink-0 flex-col items-stretch gap-1">
                      <form action={swapMealAction}>
                        <input type="hidden" name="week" value={week} />
                        <input type="hidden" name="date" value={day.date} />
                        <input type="hidden" name="slot" value={slot} />
                        <TapButton className="w-full bg-zinc-100 dark:bg-zinc-800">Changer</TapButton>
                      </form>
                      {recipe && (
                        <Link href={`/menu/choisir?w=${week}&d=${day.date}&slot=${slot}`} className="flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-3 text-sm dark:border-zinc-700">
                          Choisir…
                        </Link>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {stored && canEdit && (
        <form action={generateMenuAction} className="text-center">
          <input type="hidden" name="week" value={week} />
          <ConfirmSubmit
            message="Régénérer le menu ? Les plats à venir seront rechoisis (tes choix manuels encore compatibles et les jours passés sont gardés)."
            className="min-h-11 rounded-xl border border-zinc-300 px-4 text-sm font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
          >
            ↻ Tout régénérer
          </ConfirmSubmit>
          <p className="mt-1 text-xs text-zinc-500">Pour repartir d&apos;un nouveau menu. Pour un seul plat, utilise « Changer ».</p>
        </form>
      )}
      <BottomNav active="/menu" week={week} />
    </div>
  );
}
