import { redirect } from "next/navigation";
import type { DayPlan, Intake } from "@/domain/dayPlan";
import type { DayColor } from "@/domain/types";
import { toLocalNow } from "@/server/clock";
import { getEnv } from "@/server/env";
import { loadDayPlan } from "@/server/plan";
import { getDb } from "@/server/runtime";
import { currentRole, currentView } from "@/server/session";
import { logoutAction, setViewAction } from "./actions";

export const dynamic = "force-dynamic";

const COLOR_STYLE: Record<DayColor, string> = {
  vert: "bg-vert text-white",
  jaune: "bg-jaune text-zinc-900",
  rouge: "bg-rouge text-white",
};
const COLOR_LABEL: Record<DayColor, string> = { vert: "Jour Vert", jaune: "Jour Jaune", rouge: "Jour Rouge" };
const MOVEMENT_LABEL = { run_walk: "Course/Marche ≤ 140 bpm", fast_walk: "Marche rapide GLUT4", covered: "Couvert" } as const;

function IntakeRow({ i }: { i: Intake }) {
  return (
    <li className={`rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900 ${i.locked ? "opacity-50" : ""}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">
          <span className="mr-2 tabular-nums text-zinc-500">{i.time}</span>
          {i.label}
        </span>
        <span className="text-sm tabular-nums">{i.protein.value} g prot.</span>
      </div>
      {i.starch && (
        <p className="mt-1 text-sm">
          Féculents cuits : <strong className="text-base">{i.starch.value} g</strong>{" "}
          <span className="text-zinc-500">({i.starch.range[0]}–{i.starch.range[1]} g)</span>
        </p>
      )}
      {i.notes.map((n) => (
        <p key={n} className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{n}</p>
      ))}
    </li>
  );
}

function ConjointDinner({ plan }: { plan: DayPlan }) {
  const d = plan.intakes.find((i) => i.kind === "diner");
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="text-lg font-semibold">Dîner de ce soir</h2>
      <p className="mt-2 text-sm text-zinc-500">Le plat sera affiché ici dès le menu hebdomadaire (jalon 3).</p>
      {d?.starch && (
        <p className="mt-2">
          Assiette Athlète : <strong>{d.protein.value} g</strong> de protéines, <strong>{d.starch.value} g</strong> de féculents cuits
          {d.cookedVegInsteadOfRaw ? ", légumes cuits (pas de crudités)" : ""}.
        </p>
      )}
    </section>
  );
}

export default async function Home() {
  const role = await currentRole();
  if (!role) redirect("/login");
  const view = await currentView(role);
  const now = toLocalNow(new Date(), getEnv().APP_TIMEZONE);
  const plan = loadDayPlan(getDb(), now.date, now);
  const c = plan.classification;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Fuelme</h1>
        <div className="flex items-center gap-2">
          <form action={setViewAction} className="flex rounded-full bg-zinc-200 p-1 text-sm dark:bg-zinc-800">
            {(["athlete", "conjoint"] as const).map((v) => (
              <button key={v} name="view" value={v} className={`rounded-full px-3 py-1.5 ${view === v ? "bg-white font-semibold shadow dark:bg-zinc-950" : ""}`}>
                {v === "athlete" ? "Athlète" : "Conjoint"}
              </button>
            ))}
          </form>
          <form action={logoutAction}>
            <button className="px-2 py-1.5 text-sm text-zinc-500" aria-label="Se déconnecter">⎋</button>
          </form>
        </div>
      </header>

      <section className={`rounded-3xl p-5 ${COLOR_STYLE[c.color]}`}>
        <p className="text-sm opacity-80">{plan.isOfficeDay ? "Bureau" : "Télétravail"} · {plan.date}</p>
        <p className="text-3xl font-bold">{COLOR_LABEL[c.color]}</p>
        <p className="mt-1 text-sm">
          TSS cardio {c.cardioTss}
          {c.anyTssEstimated && <span className="ml-2 rounded-full bg-black/15 px-2 py-0.5 text-xs">TSS estimé</span>}
        </p>
        {plan.j1.active && <p className="mt-2 text-sm font-medium">Dîner anticipé J-1 : {COLOR_LABEL[plan.dinnerColor]}</p>}
      </section>

      {view === "conjoint" ? (
        <ConjointDinner plan={plan} />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {plan.intakes.map((i) => (
              <IntakeRow key={`${i.kind}-${i.time}`} i={i} />
            ))}
          </ul>
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="font-semibold">Mouvement du jour</h2>
            <p className="mt-1">{MOVEMENT_LABEL[plan.movement.mode]}{plan.movement.mode !== "covered" && " — 15 à 20 min"}</p>
            <p className="text-sm text-zinc-500">{plan.movement.reasons.join(" · ")}</p>
          </section>
          <p className="text-center text-xs text-zinc-500">
            Cibles : {plan.targets.proteinG.join("–")} g prot. · {plan.targets.plateCarbsG.join("–")} g gluc. assiette · {plan.targets.fatG.join("–")} g lip.
          </p>
        </>
      )}
    </div>
  );
}
