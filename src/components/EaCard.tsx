import type { EaTrend } from "@/domain/ea";
import { Badge, Card } from "./ui";

const EA_LABEL = {
  basse: { text: "Basse (< 30 kcal/kg MM)", tone: "warn" },
  moderee: { text: "Modérée (30–45)", tone: "neutral" },
  optimale: { text: "Optimale (≥ 45)", tone: "ok" },
  insuffisant: { text: "Pas assez de jours validés", tone: "muted" },
} as const;

/** Disponibilité énergétique sur 7 jours (écran « Mes progrès »). */
export function EaCard({ trend }: { trend: EaTrend }) {
  const s = EA_LABEL[trend.status];
  const counted = trend.days.filter((d) => d.ea !== null);
  const fueling = counted.reduce((s, d) => s + d.fuelingKcal, 0);
  const oil = counted.reduce((s, d) => s + d.oilKcal, 0);
  const enough = trend.status !== "insuffisant";
  const delta = trend.average !== null && trend.previousAverage !== null ? trend.average - trend.previousAverage : null;
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Disponibilité énergétique · 7 j</h2>
        <Badge tone={s.tone === "muted" ? "neutral" : s.tone}>{s.text}</Badge>
      </div>
      <p className="mt-1 text-sm">
        {enough && trend.average !== null ? (
          <>Moyenne <strong>{trend.average}</strong> kcal/kg de masse maigre</>
        ) : (
          <>
            {trend.completeDays} jour{trend.completeDays > 1 ? "s" : ""} complet{trend.completeDays > 1 ? "s" : ""} sur 7 — il en faut 3 pour une tendance.
            {trend.average !== null && <span className="text-zinc-500"> Provisoire : {trend.average} kcal/kg.</span>}
          </>
        )}
        {enough && delta !== null && <span className="text-zinc-500"> ({delta >= 0 ? "+" : ""}{delta.toFixed(1)} vs semaine précédente)</span>}
      </p>
      <div className="mt-2 flex items-end gap-1" aria-label="EA par jour">
        {trend.days.map((d) => (
          <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
            <div className={`w-full rounded-sm ${d.ea === null ? "bg-zinc-200 dark:bg-zinc-800" : d.ea < 30 ? "bg-amber-400" : d.ea < 45 ? "bg-sky-500" : "bg-vert"}`}
              style={{ height: `${d.ea === null ? 4 : Math.max(4, Math.min(48, d.ea))}px` }} title={d.ea === null ? "incomplet" : `${d.ea}`} />
            <span className="text-[10px] text-zinc-500">{Number(d.date.slice(8))}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-500">
        Indicateur de tendance (jours avec ≥ 3 prises validées), jamais une alerte sur une journée isolée.
        {fueling > 0 && <> Dont {fueling} kcal de fueling intra-effort estimé (40 g/h).</>}
        {oil > 0 && <> Dont {oil} kcal d&apos;huile crue conseillée (comptée avec le déjeuner / dîner validé).</>}
      </p>
    </Card>
  );
}
