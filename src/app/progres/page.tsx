import Link from "next/link";
import { redirect } from "next/navigation";
import { BodyTracking } from "@/components/BodyTracking";
import { BottomNav } from "@/components/BottomNav";
import { EaCard } from "@/components/EaCard";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, formatDay } from "@/components/ui";
import { FreeMealsLine, WeekGoalList } from "@/components/WeekGoals";
import { WeightChart } from "@/components/WeightChart";
import { TAPES } from "@/domain/bodyTrend";
import { GARMENT_FIT_LABEL, GARMENT_FITS } from "@/domain/progress";
import { FEELING_LABEL } from "@/domain/feeling";
import { loadFeeling } from "@/server/services/feeling";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { weekReview } from "@/domain/weeklySummary";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { loadDayPlan, retentionLikely } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { loadTapeReminder, recentMeasures } from "@/server/services/body";
import { loadCheckpoint } from "@/server/services/checkpoint";
import { loadEaTrend } from "@/server/services/ea";
import { loadMotivation } from "@/server/services/motivation";
import { loadProgress } from "@/server/services/progress";
import { loadWeeklySummary, summaryRange } from "@/server/services/weekly";
import { currentRole, currentView } from "@/server/session";
import { garmentAction } from "./actions";

export const dynamic = "force-dynamic";

const day = (d: string) => formatDay(d, isoWeekday(d));
const fr = (n: number) => String(n).replace(".", ",");
const cm = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${String(Math.abs(n)).replace(".", ",")} cm`;

/** « Mes progrès » : silhouette, bilan de la semaine, séries et victoires. Ouvert depuis « Ma semaine » sur l'accueil. */
export default async function ProgressPage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  // Données corporelles de l'Athlète : rien à montrer dans la vue Conjoint.
  if ((await currentView(role)) !== "athlete") redirect("/");
  const db = getDb();
  const now = localNow();
  const canEdit = role === "athlete";
  const plan = loadDayPlan(db, now.date, now);
  const goal = plan.targets.energy.goal;
  const checkpoint = loadCheckpoint(db, now.date);
  const p = loadProgress(db, now.date, goal, checkpoint);
  const { meals, sport, freeMeals } = loadMotivation(db, now);
  const { summary } = loadWeeklySummary(db, now);
  const review = weekReview(summary);
  const range = summaryRange(now.date);
  const feeling = loadFeeling(db, now.date);
  const flash = await readFlash();
  const measured = p.series.some((x) => x.weightKg !== null);
  // Équivalent tableau de la courbe : poids moyen à la fin de chaque semaine.
  const weekly = p.series.filter((x, i) => (p.series.length - 1 - i) % 7 === 0 && x.averageKg !== null).reverse();

  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Mes progrès</h1>
        <Link href="/" className="flex min-h-11 items-center rounded-full bg-zinc-200 px-4 text-sm dark:bg-zinc-800">‹ Aujourd&apos;hui</Link>
      </header>
      {flash && <FlashBanner key={Date.now()} message={flash} />}

      <Card>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Silhouette</h2>
          <span className="shrink-0 whitespace-nowrap"><Badge tone={p.pace.tone}>{p.pace.label}</Badge></span>
        </div>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{p.pace.detail}</p>
        {measured ? (
          <div className="mt-2">
            <WeightChart points={p.series.map((x) => ({ label: day(x.date), weightKg: x.weightKg, averageKg: x.averageKg }))} />
            {weekly.length > 0 && (
              <details className="text-xs text-zinc-600 dark:text-zinc-400">
                <summary className="flex min-h-11 cursor-pointer items-center">Voir les valeurs par semaine</summary>
                <ul className="tabular-nums">
                  {weekly.map((x) => <li key={x.date} className="flex justify-between py-0.5"><span>{day(x.date)}</span><span>{x.averageKg!.toFixed(1).replace(".", ",")} kg</span></li>)}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <p className="mt-2 rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">Ta courbe apparaîtra après ta première pesée, à noter plus bas.</p>
        )}
        {p.tapes.length > 0 && (
          <>
          <p className="mt-2 text-sm font-medium">Mensurations</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm" aria-label="Mensurations">
            {p.tapes.map(({ label, trend }) => (
              <li key={label} className="flex justify-between gap-3">
                <span>{label}</span>
                <span className="shrink-0 tabular-nums">
                  <strong>{fr(trend.lastCm)} cm</strong>
                  {trend.sinceStartCm !== null && <span className="text-zinc-600 dark:text-zinc-400"> ({cm(trend.sinceStartCm)} depuis le début)</span>}
                </span>
              </li>
            ))}
          </ul>
          </>
        )}
        {p.tapes.length > 1 && <p className="mt-1 text-xs text-zinc-500">Avec la musculation, la cuisse et le bras peuvent prendre un peu : regarde surtout la taille.</p>}
        {p.tapeHistory.length > 1 && (
          <details className="text-xs text-zinc-600 dark:text-zinc-400">
            <summary className="flex min-h-11 cursor-pointer items-center">Voir mes mensurations par date</summary>
            <table className="w-full text-right tabular-nums">
              <thead><tr><th className="py-0.5 text-left font-medium">cm</th>{TAPES.map((t) => <th key={t.field} className="py-0.5 font-medium">{t.short}</th>)}</tr></thead>
              <tbody>
                {p.tapeHistory.map((h) => (
                  <tr key={h.date}>
                    <th className="py-0.5 text-left font-normal">{day(h.date)}{h.retention && <span title="Rétention d'eau"> 💧</span>}</th>
                    {TAPES.map((t) => <td key={t.field} className="py-0.5">{h.values[t.field] === null ? "·" : fr(h.values[t.field]!)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {p.tapeHistory.some((h) => h.retention) && <p className="mt-1">💧 Rétention d&apos;eau : pas comptée dans l&apos;évolution.</p>}
          </details>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold">Bilan de la semaine</h2>
        <p className="text-xs text-zinc-500">{day(range.from)} au {day(range.to)}{range.from === weekStart(now.date) ? ", jours terminés" : ""}</p>
        <WeekGoalList goals={summary.goals} />
        <p className="mt-3 text-sm font-semibold">👏 Réussi</p>
        <ul className="mt-1 list-disc pl-5 text-sm">{review.wins.map((l) => <li key={l}>{l}</li>)}</ul>
        {review.adjust && (
          <div className="mt-3 rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
            <p className="font-semibold">🎯 Une seule chose à ajuster</p>
            <p>{review.adjust}</p>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold">Faim et énergie</h2>
        <p className="text-xs text-zinc-500">7 derniers jours</p>
        <ul className="mt-2 grid grid-cols-7 gap-1 text-center text-xs">
          {Array.from({ length: 7 }, (_, i) => addDays(now.date, i - 6)).map((d) => {
            const f = feeling.answers.find((x) => x.date === d)?.feeling;
            return (
              <li key={d} className="rounded-lg bg-zinc-50 py-1 dark:bg-zinc-800" aria-label={`${day(d)} : ${f ? FEELING_LABEL[f] : "pas de réponse"}`}>
                <span className="block text-zinc-500">{Number(d.slice(8))}</span>
                <span className="block text-lg leading-6">{f ? FEELING_LABEL[f].split(" ")[0] : "·"}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {goal.reasons.includes("faim_energie")
            ? "Ton déficit est en pause : tu as signalé de la faim ou de la fatigue 3 jours sur 7."
            : "3 jours difficiles sur 7 mettent ton déficit en pause une semaine."}
        </p>
      </Card>

      <Card>
        <h2 className="font-semibold">Victoires</h2>
        {p.victories.length === 0 ? (
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">La première arrive à 2 cm de tour de taille en moins, 3 jours à 4 prises ou quand ton vêtement repère ferme.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {p.victories.slice(0, 8).map((v) => (
              <li key={`${v.date}-${v.text}`} className="flex justify-between gap-3">
                <span><span aria-hidden>{v.icon}</span> {v.text}</span>
                <span className="shrink-0 text-zinc-500">{day(v.date)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
          <p className="font-medium">👖 {p.garment.label}</p>
          {canEdit && p.garment.next.due ? (
            <>
              <p className="text-zinc-600 dark:text-zinc-400">Essai du mois : comment te va-t-il ?</p>
              <form action={garmentAction} className="mt-2 grid grid-cols-3 gap-1" aria-label="Essai du vêtement repère">
                {GARMENT_FITS.map((f) => <TapButton key={f} name="fit" value={f} className="bg-zinc-100 px-1 dark:bg-zinc-800">{GARMENT_FIT_LABEL[f]}</TapButton>)}
              </form>
            </>
          ) : (
            <p className="text-zinc-600 dark:text-zinc-400">
              {p.garment.checks.length > 0 && <>Dernier essai : {GARMENT_FIT_LABEL[p.garment.checks.at(-1)!.fit].toLowerCase()}. </>}
              Prochain essai : {day(p.garment.next.on)}
            </p>
          )}
        </div>
      </Card>

      <Card>
        <h2 className="font-semibold">Séries en cours</h2>
        <ul className="mt-1 flex flex-col gap-1 text-sm">
          {([["Repas", "4 prises validées", "jour", meals], ["Sport", "objectif de la semaine atteint", "semaine", sport]] as const).map(([label, what, unit, s]) => (
            <li key={label} className="flex justify-between gap-3">
              <span>{s.current > 0 ? "🔥 " : ""}{label} <span className="text-zinc-500">· {what}</span></span>
              <span className="shrink-0 tabular-nums">{s.current} {unit}{s.current > 1 ? "s" : ""}{s.best > s.current && <span className="text-zinc-500"> · record {s.best}</span>}</span>
            </li>
          ))}
        </ul>
        {freeMeals && <FreeMealsLine f={freeMeals} />}
        <p className="mt-2 text-xs text-zinc-500">La série « Repas » fait gagner tes plaisirs. Un jour manqué par semaine est pardonné, le deuxième remet à zéro. La série « Sport » compte les semaines : un jour compte avec une séance ou 12 min de marche.</p>
      </Card>

      <div id="mesures" className="scroll-mt-4">
        <BodyTracking date={now.date} measures={recentMeasures(db, now.date)} tape={loadTapeReminder(db, now.date)} goal={goal} canEdit={canEdit} checkpoint={checkpoint} luteal={retentionLikely(db, now.date)} />
      </div>
      <EaCard trend={loadEaTrend(db, now.date)} />
      <BottomNav active="/" />
    </div>
  );
}
