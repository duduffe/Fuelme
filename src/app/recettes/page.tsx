import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { PROTEIN_LABEL, SLOT_LABEL } from "@/components/labels";
import { Badge, Card, COLOR_DOT } from "@/components/ui";
import { flavorLabel, flavorOf, isDiscovery } from "@/domain/flavors";
import { isRetired, SEASON_LABEL } from "@/domain/recipeFeedback";
import { normalizeText } from "@/domain/text";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { getDb } from "@/server/runtime";
import { convertibleRecipeIds, listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function RecipesPage({ searchParams }: { searchParams: Promise<{ q?: string; slot?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const { q = "", slot } = await searchParams;
  const all = listRecipes(getDb());
  const canEdit = role === "athlete";
  // Étape 6 bis : recettes qui peuvent prendre des lignes sur les bases du batch.
  const convertible = canEdit ? convertibleRecipeIds(getDb()) : new Set<number>();
  const retiredCount = all.filter(isRetired).length;
  const topCount = all.filter((r) => (r.rating ?? 0) >= 4).length;
  const discoverable = (r: (typeof all)[number]) => r.kind === "plat" && isDiscovery(r) && !isRetired(r);
  const discoverCount = all.filter(discoverable).length;
  const needle = normalizeText(q);
  const recipes = all.filter(
    (r) =>
      (!needle || normalizeText(`${r.title} ${r.slug}`).includes(needle)) &&
      (!slot || (slot === "base" ? r.kind === "base" : slot === "convertir" ? convertible.has(r.id) : slot === "retirees" ? isRetired(r) : slot === "decouvrir" ? discoverable(r) : slot === "top" ? (r.rating ?? 0) >= 4 : r.slots.includes(slot as MealSlot))),
  );

  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Recettes <span className="text-base font-normal text-zinc-500">({all.length})</span></h1>
        {canEdit && (
          <div className="flex gap-2">
            <Link href="/recettes/import" className="flex min-h-11 items-center rounded-xl bg-zinc-100 px-3 text-sm dark:bg-zinc-800">📄 Importer mon fichier</Link>
            <Link href={slot === "base" ? "/recettes/nouvelle?type=base" : "/recettes/nouvelle"} className="flex min-h-11 items-center rounded-xl bg-zinc-900 px-3 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">{slot === "base" ? "+ Nouvelle base" : "+ Nouvelle"}</Link>
          </div>
        )}
      </header>
      <form className="flex flex-col gap-2">
        <input name="q" defaultValue={q} placeholder="Rechercher…" className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950" />
        <div className="flex flex-wrap gap-1">
          {[undefined, ...MEAL_SLOTS, "base" as const, ...(discoverCount ? (["decouvrir"] as const) : []), ...(convertible.size ? (["convertir"] as const) : []), ...(topCount ? (["top"] as const) : []), ...(retiredCount ? (["retirees"] as const) : [])].map((s) => (
            <Link key={s ?? "all"} href={`/recettes?${new URLSearchParams({ ...(q ? { q } : {}), ...(s ? { slot: s } : {}) })}`}
              className={`min-h-9 rounded-full px-3 py-2 text-sm ${slot === s || (!slot && !s) ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800"}`}>
              {s === "base" ? "Bases du batch" : s === "decouvrir" ? `🌍 À découvrir (${discoverCount})` : s === "convertir" ? `À convertir (${convertible.size})` : s === "top" ? `★ 4 et 5 (${topCount})` : s === "retirees" ? `Retirées (${retiredCount})` : s ? SLOT_LABEL[s] : "Toutes"}
            </Link>
          ))}
        </div>
      </form>
      <ul className="flex flex-col gap-2">
        {recipes.map((r) => (
          <li key={r.id}>
            <Link href={`/recettes/${r.id}`}>
              <Card className="active:scale-[0.99]">
                <p className="font-semibold">{r.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {r.allowed_colors.map((c) => <span key={c} className={`h-2.5 w-2.5 rounded-full ${COLOR_DOT[c]}`} aria-label={c} />)}
                  {r.kind === "base" && <Badge tone="ok">Base du batch</Badge>}
                  {r.slots.map((s) => <Badge key={s}>{SLOT_LABEL[s]}</Badge>)}
                  {r.kind === "plat" && r.ingredients.some((i) => i.base) && <Badge>Assemblage</Badge>}
                  {convertible.has(r.id) && <Badge tone="warn">Peut utiliser une base</Badge>}
                  <Badge>{PROTEIN_LABEL[r.protein_main]}</Badge>
                  {r.kind === "plat" && isDiscovery(r) && <Badge tone="ok">🌍 {flavorLabel(flavorOf(r)!.id)}</Badge>}
                  {r.office_friendly && <Badge>Bureau</Badge>}
                  {r.is_sos && <Badge tone="warn">SOS</Badge>}
                  {r.egg_status !== "aucun" && <Badge tone="warn">Œufs</Badge>}
                  {r.rating !== null && <Badge>★ {r.rating}</Badge>}
                  {r.seasons.length > 0 && <Badge>{r.seasons.map((x) => SEASON_LABEL[x]).join(", ")}</Badge>}
                  {isRetired(r) && <Badge tone="warn">{r.retired === "general" ? "À retirer du général" : "Retirée"}</Badge>}
                </div>
              </Card>
            </Link>
          </li>
        ))}
        {recipes.length === 0 && <p className="text-zinc-500">Aucune recette.</p>}
      </ul>
      <BottomNav active="/recettes" />
    </div>
  );
}
