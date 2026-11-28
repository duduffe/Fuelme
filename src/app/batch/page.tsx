import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { APPLIANCE_LABEL, formatT } from "@/components/labels";
import { Badge, Card } from "@/components/ui";
import { parseWeek, WeekNav } from "@/components/WeekNav";
import { weekStart } from "@/domain/time";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek, liveWeek } from "@/server/services/menu";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function BatchPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  if (!(await currentRole())) redirect("/login");
  const week = parseWeek((await searchParams).w, defaultMenuWeek(localNow().date), weekStart);
  const plan = liveWeek(getDb(), week, localNow())?.batch;

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Batch-cooking</h1>
      <WeekNav base="/batch" week={week} />
      {!plan ? (
        <Card>
          <p>Pas encore de menu pour cette semaine.</p>
          <Link href={`/menu?w=${week}`} className="mt-2 inline-block text-sky-600 underline">Générer le menu</Link>
        </Card>
      ) : (
        <>
          <p className="text-sm text-zinc-500">
            Durée totale ≈ {Math.floor(plan.totalMin / 60)} h {String(plan.totalMin % 60).padStart(2, "0")} · temps actif ≈ {plan.activeMin} min
          </p>
          {plan.dishes && plan.dishes.length > 0 && (
            <Card>
              <h2 className="font-semibold">Quantités à cuire</h2>
              <p className="text-xs text-zinc-500">Ajustées aux présents de la semaine (mêmes quantités que la liste de courses).</p>
              <ul className="mt-2 flex flex-col gap-3">
                {plan.dishes.map((d) => (
                  <li key={d.slug}>
                    <p className="font-medium">{d.title}</p>
                    <ul className="text-sm tabular-nums">
                      {d.ingredients.map((i) => (
                        <li key={`${i.name}-${i.scope}`}>
                          {i.quantity} {i.unit === "piece" ? "pièce(s)" : i.unit} · {i.name}
                          {i.scope === "athlete" && <span className="text-zinc-500"> (supplément athlète)</span>}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {plan.phases.map((ph) => (
            <Card key={ph.phase}>
              <h2 className="font-semibold">Phase {ph.phase} — {formatT(ph.offsetMin)} · {ph.title}</h2>
              <p className="text-xs text-zinc-500">{ph.detail}</p>
              {ph.tasks.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-400">Rien cette semaine.</p>
              ) : (
                <ol className="mt-2 flex flex-col gap-2">
                  {ph.tasks.map((t) => (
                    <li key={t.id} className="flex gap-3">
                      <span className="w-14 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{formatT(t.start)}</span>
                      <div className="min-w-0">
                        <p className="font-medium">{t.label}</p>
                        <p className="text-xs text-zinc-500">
                          {APPLIANCE_LABEL[t.appliance]}{t.ovenTempC && !APPLIANCE_LABEL[t.appliance].includes("°C") ? ` ${t.ovenTempC} °C` : ""} · actif {t.activeMin} min
                          {t.autonomousMin > 0 && ` · autonome ${t.autonomousMin} min`} · fin {formatT(t.end)}
                        </p>
                        {t.kidsTask && <Badge tone="ok">👧 Atelier enfants : {t.kidsTask}</Badge>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          ))}
        </>
      )}
      <BottomNav active="/batch" />
    </div>
  );
}
