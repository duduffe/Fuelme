import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import type { DayPlan } from "@/domain/dayPlan";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { IntakeRow } from "@/components/Intakes";
import { MovementCard } from "@/components/Movement";
import { SessionRow } from "@/components/Sessions";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, COLOR_BG, COLOR_LABEL, formatDay } from "@/components/ui";
import { WeekStrip, type WeekDay } from "@/components/WeekStrip";
import { dayOverrides } from "@/server/db/schema";
import { getSetting } from "@/server/db/settings";
import { getEnv } from "@/server/env";
import { localNow } from "@/server/guard";
import { intervalsClientFromEnv } from "@/server/intervals/fromEnv";
import { loadDayPlan } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { mealLogsFor } from "@/server/services/day";
import { readFlash } from "@/server/flash";
import { currentRole, currentView } from "@/server/session";
import { FlashBanner } from "@/components/FlashBanner";
import { setViewAction } from "./actions";
import { syncAction } from "./day-actions";

export const dynamic = "force-dynamic";

function syncLabel(at: string, tz: string): string {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(at));
}

function ConjointDinner({ plan }: { plan: DayPlan }) {
  const d = plan.intakes.find((i) => i.kind === "diner");
  return (
    <Card>
      <h2 className="text-lg font-semibold">Dîner de ce soir</h2>
      <p className="mt-2 text-sm text-zinc-500">Le plat sera affiché ici dès le menu hebdomadaire (jalon 3).</p>
      {d?.starch && (
        <p className="mt-2">
          Assiette Athlète : <strong>{d.protein.value} g</strong> de protéines, <strong>{d.starch.value} g</strong> de féculents cuits
          {d.cookedVegInsteadOfRaw ? ", légumes cuits (pas de crudités)" : ""}
          {d.lowFat ? ", pauvre en graisses" : ""}.
        </p>
      )}
    </Card>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const view = await currentView(role);
  const env = getEnv();
  const db = getDb();
  const now = localNow();
  const { d } = await searchParams;
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : now.date;
  const tomorrow = addDays(date, 1);

  const plan = loadDayPlan(db, date, now);
  const tomorrowPlan = loadDayPlan(db, tomorrow, now);
  const monday = weekStart(date);
  const week: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    const p = day === date ? plan : day === tomorrow ? tomorrowPlan : loadDayPlan(db, day, now);
    return { date: day, weekday: isoWeekday(day), color: p.classification.color, isOffice: p.isOfficeDay };
  });
  const logs = mealLogsFor(db, date);
  const stiffness = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get()?.tendonStiffness ?? false;
  const sync = getSetting(db, "intervals_sync_status");
  const syncConfigured = intervalsClientFromEnv(env) !== null;
  const canEdit = role === "athlete";
  const zappable = (day: string) => day === now.date || day === addDays(now.date, 1);
  const c = plan.classification;
  const flash = await readFlash();

  return (
    <div className="flex flex-col gap-4 pb-8">
      {flash && <FlashBanner message={flash} />}
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Fuelme</h1>
        <div className="flex items-center gap-1">
          <form action={setViewAction} className="flex rounded-full bg-zinc-200 p-1 text-sm dark:bg-zinc-800">
            {(["athlete", "conjoint"] as const).map((v) => (
              <button key={v} name="view" value={v} className={`min-h-9 rounded-full px-3 ${view === v ? "bg-white font-semibold shadow dark:bg-zinc-950" : ""}`}>
                {v === "athlete" ? "Athlète" : "Conjoint"}
              </button>
            ))}
          </form>
          <Link href="/reglages" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Réglages">⚙︎</Link>
        </div>
      </header>

      <nav className="flex items-center justify-between">
        <Link href={`/?d=${addDays(date, -1)}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Jour précédent">‹</Link>
        <div className="text-center">
          <p className="font-semibold">{formatDay(date, isoWeekday(date))}</p>
          {date !== now.date && <Link href="/" className="text-sm text-sky-600">Revenir à aujourd'hui</Link>}
        </div>
        <Link href={`/?d=${tomorrow}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Jour suivant">›</Link>
      </nav>

      <WeekStrip days={week} selected={date} today={now.date} canEdit={canEdit} />

      <section className={`rounded-3xl p-5 ${COLOR_BG[c.color]}`}>
        <p className="text-sm opacity-80">{plan.isOfficeDay ? "Bureau" : "Télétravail"}</p>
        <p className="text-3xl font-bold">{COLOR_LABEL[c.color]}</p>
        <p className="mt-1 text-sm">
          TSS cardio {Math.round(c.cardioTss)}
          {c.anyTssEstimated && <span className="ml-2 rounded-full bg-black/15 px-2 py-0.5 text-xs">TSS estimé</span>}
        </p>
        {plan.j1.active && <p className="mt-2 text-sm font-medium">Dîner anticipé J-1 : {COLOR_LABEL[plan.dinnerColor]}</p>}
        {plan.intraFueling.map((f) => (
          <p key={f.workoutId} className="mt-2 text-sm">
            Fueling « {f.title} » : {f.carbsPerHour.join("–")} g/h glucides ({f.totalCarbsG.join("–")} g) + {f.sodiumMgPerL.join("–")} mg/L sodium
          </p>
        ))}
      </section>

      {view === "conjoint" ? (
        <ConjointDinner plan={plan} />
      ) : (
        <>
          <Link href="/sos" className="flex min-h-12 items-center justify-center rounded-2xl bg-amber-400 font-semibold text-zinc-900 active:scale-[0.98]">
            🆘 SOS Imprévu
          </Link>

          <Card>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="font-semibold">Séances</h2>
              {canEdit && syncConfigured && (
                <form action={syncAction}>
                  <TapButton className="bg-zinc-100 dark:bg-zinc-800">↻ Synchro</TapButton>
                </form>
              )}
            </div>
            {plan.sessions.length === 0 ? (
              <p className="text-sm text-zinc-500">Aucune séance ce jour.</p>
            ) : (
              <ul>
                {plan.sessions.map((e) => (
                  <SessionRow key={e.workout.id} e={e} canEdit={canEdit} canZap={zappable(date)} />
                ))}
              </ul>
            )}
            {tomorrowPlan.sessions.length > 0 && (
              <>
                <h3 className="mt-4 mb-2 text-sm font-semibold text-zinc-500">Demain</h3>
                <ul>
                  {tomorrowPlan.sessions.map((e) => (
                    <SessionRow key={e.workout.id} e={e} canEdit={canEdit} canZap={zappable(tomorrow)} />
                  ))}
                </ul>
              </>
            )}
            <p className="mt-3 text-xs text-zinc-500">
              {!syncConfigured
                ? "intervals.icu non configuré (.env)"
                : sync
                  ? <>{sync.ok ? "Synchro" : <Badge tone="warn">Échec synchro</Badge>} {syncLabel(sync.at, env.APP_TIMEZONE)} — {sync.message}</>
                  : "Première synchro en cours…"}
            </p>
          </Card>

          <ul className="flex flex-col gap-3">
            {plan.intakes.map((i) => (
              <IntakeRow key={`${i.kind}-${i.time}`} i={i} date={date} log={logs.get(i.kind)} canEdit={canEdit} />
            ))}
          </ul>

          <MovementCard plan={plan} tendonStiffness={stiffness} canEdit={canEdit} />

          <p className="text-center text-xs text-zinc-500">
            Cibles : {plan.targets.proteinG.join("–")} g prot. · {plan.targets.plateCarbsG.join("–")} g gluc./j (hors effort) · {plan.targets.fatG.join("–")} g lip.
            {plan.targets.effortCarbsG[1] > 0 && <> · + {plan.targets.effortCarbsG.join("–")} g gluc. d'effort</>}
          </p>
        </>
      )}
    </div>
  );
}
