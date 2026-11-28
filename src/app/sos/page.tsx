import Link from "next/link";
import { redirect } from "next/navigation";
import { STORE_LABELS } from "@/domain/recipe.schema";
import { Badge, Card } from "@/components/ui";
import { listSosRecipes } from "@/server/db/recipes";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

const ORDER = ["placard_5min", "batch_express_35min", "secours_bureau"] as const;
const KIND_LABEL = {
  placard_5min: "Kit placard 5 min — frigo vide",
  batch_express_35min: "Batch express 35 min — dimanche sauté",
  secours_bureau: "Secours bureau — boîte oubliée",
} as const;

export default async function SosPage() {
  if (!(await currentRole())) redirect("/login");
  const recipes = listSosRecipes(getDb()).sort(
    (a, b) => ORDER.indexOf(a.sos_kind ?? "placard_5min") - ORDER.indexOf(b.sos_kind ?? "placard_5min"),
  );
  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">SOS Imprévu</h1>
      </header>
      {recipes.length === 0 && <p className="text-zinc-500">Aucune fiche SOS dans le catalogue.</p>}
      {recipes.map((r) => (
        <details key={r.slug} className="group" open={recipes.length <= 3}>
          <summary className="cursor-pointer list-none">
            <Card className="group-open:rounded-b-none">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-600">{r.sos_kind && KIND_LABEL[r.sos_kind]}</p>
              <p className="mt-1 text-lg font-semibold">{r.title}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge>{r.prep_active_min + r.temps_cuisson_autonome_min} min</Badge>
                <Badge>{r.macros_athlete.protein_g} g prot. (part athlète)</Badge>
                {r.office_friendly && <Badge>Bureau</Badge>}
                {r.egg_status === "athlete_seule" && <Badge tone="warn">🥚 Œufs libres — sans le conjoint</Badge>}
                {r.egg_status === "cuit_a_coeur_four" && <Badge>Œufs cuits à cœur</Badge>}
              </div>
            </Card>
          </summary>
          <Card className="-mt-px rounded-t-none">
            <h2 className="text-sm font-semibold">Ingrédients</h2>
            <ul className="mt-1 text-sm">
              {r.ingredients.map((i, k) => (
                <li key={k} className="flex justify-between gap-2 py-0.5">
                  <span>{i.name}{i.scope === "athlete" && <span className="text-zinc-500"> (part athlète)</span>}</span>
                  <span className="shrink-0 tabular-nums text-zinc-500">
                    {i.quantity} {i.unit === "piece" ? "pc" : i.unit} · {STORE_LABELS[i.store]}
                  </span>
                </li>
              ))}
            </ul>
            {r.lego.instructions && <p className="mt-3 text-sm"><strong>Lego :</strong> {r.lego.instructions}</p>}
            <h2 className="mt-3 text-sm font-semibold">Étapes</h2>
            <p className="mt-1 whitespace-pre-line text-sm">{r.steps_md}</p>
          </Card>
        </details>
      ))}
    </div>
  );
}
