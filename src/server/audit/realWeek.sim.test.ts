import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { addDays } from "@/domain/time";
import { mealLeucineG } from "@/domain/recipe.lint";
import { officeBag } from "@/domain/daySummary";
import { setSetting } from "../db/settings";
import { loadContext } from "../telegram/context";
import { eveningBrief, morningBrief } from "../telegram/messages";
import { getWeek, athleteRecipesForDate } from "../services/menu";
import { addWorkouts, auditWeek, dayName, freshDb } from "./harness.test-utils";

it("semaine réelle simulée", () => {
  const out: string[] = [];
  const db = freshDb();
  const w = process.env.SIM_WEEK ?? "2026-12-14";
  setSetting(db, "office_default_weekdays", [1, 2, 4]);
  addWorkouts(db, [
    { date: w, start: "12:30", title: "Musculation", discipline: "strength", durationMin: 45, tss: 30 },
    { date: addDays(w, 1), start: "12:30", title: "Home-Trainer tempo", discipline: "ride", durationMin: 60, tss: 65 },
    { date: addDays(w, 2), start: "12:00", title: "Footing", discipline: "run", durationMin: 45, tss: 40 },
    { date: addDays(w, 3), start: "07:45", title: "HIIT", discipline: "strength", durationMin: 20, tss: 20 },
    { date: addDays(w, 3), start: "18:00", title: "Natation", discipline: "swim", durationMin: 60, tss: 50 },
    { date: addDays(w, 5), start: "09:00", title: "Sortie longue vélo", discipline: "ride", durationMin: 180, tss: 160 },
    { date: addDays(w, 6), start: "09:30", title: "Sortie longue course", discipline: "run", durationMin: 75, tss: 85 },
  ]);
  const a = auditWeek(db, w);
  const st = getWeek(db, w)!;
  out.push(`PROBLEMES: ${a.issues.map((i) => `${i.code} ${i.date ?? ""} ${i.detail}`).join(" | ") || "aucun"}`);
  const b = st.batch;
  out.push(`\n=== BATCH travail ${b.activeMin} min, lancé ${b.launchedMin}, fin ${b.totalMin}, retours tardifs ${b.lateMin}`);
  for (const p of b.phases) { out.push(`-- ${p.title} (T+${p.offsetMin}) ${p.detail}`); for (const t of p.tasks) out.push(`   T+${t.start}→${t.end} actif ${t.activeMin} [${t.resource ?? ""}] ${t.label}`); }
  for (const d of b.dishes ?? []) out.push(`   plat ${d.batch === false ? "(jour)" : d.assembly ? "(assemblage)" : d.base ? "(base)" : "(batch)"} ${d.title} ×${d.preparations}${d.base ? ` cuit ${d.base.cookedG} g frigo ${d.base.fridgeG} congél ${d.base.freezerG} ${JSON.stringify(d.base.frozenByDate ?? {})} mini ${d.base.midweekG ?? 0}` : ""}${d.cookMin ? ` cuisson du jour ${d.cookMin} min` : ""}`);
  if (b.midweek) out.push(`-- MINI-BATCH ${b.midweek.date} travail ${b.midweek.activeMin}: ${b.midweek.items.map((i) => `${i.title} ${i.cookedG} g (actif ${i.activeMin}, auto ${i.autonomousMin}, ${i.appliance})`).join(" ; ")}`);
  out.push(`\n=== COURSES`);
  for (const g of st.shopping.groups) { out.push(`-- ${g.label}`); for (const i of g.items) out.push(`   ${i.quantity} ${i.unit} ${i.name}${i.pantry ? " (placard)" : ""}  <- ${i.sources.join(", ").slice(0, 110)}`); }
  for (const d of a.days) {
    out.push(`\n=== ${dayName(d.date)} ${d.date} ${d.mode} | soir ${d.eveningMin} min (libre ${d.freeMin}) tâches ${d.tasksMin} : ${d.tasks.map((t) => `${t.kind} ${t.min}′ ${t.text}`).join(" || ")}`);
    const rs = athleteRecipesForDate(db, d.date);
    let P = 0, C = 0, F = 0, K = 0;
    for (const s of ["petit_dejeuner", "dejeuner", "collation", "diner"] as const) {
      const r = rs[s];
      if (!r) { out.push(`  ${s}: —`); continue; }
      const m = r.macros_athlete; P += m.protein_g; C += m.carbs_g; F += m.fat_g; K += m.kcal ?? 0;
      out.push(`  ${s}: ${r.title} [P${m.protein_g} G${m.carbs_g} L${m.fat_g} leu ${(mealLeucineG(r) ?? 0).toFixed(1)}] batch=${r.batch_cooking} œuf=${r.egg_status} conserv=${r.storage?.mode ?? "?"} prep ${r.prep_active_min}+${r.temps_cuisson_autonome_min} féculent=${r.starch_included ? "inclus" : r.lego?.starch_options?.[0] ?? "-"}`);
      out.push(`      ingr: ${r.ingredients.map((i) => `${i.quantity}${i.unit === "piece" ? "×" : i.unit} ${i.name}${i.scope === "athlete" ? "*" : ""}`).join("; ")}`);
    }
    out.push(`  plats: P${P} G${C} L${F}`);
    const mc = loadContext(db, d.date, { date: d.date, time: "06:30" });
    out.push(`  --- BRIEF MATIN\n${morningBrief(mc.plan, mc.recipes, false, { oil: mc.oil, allergy: mc.card.allergyAlerts, thawMorning: mc.card.thisMorning }).text.replace(/^/gm, "    ")}`);
    out.push(`  --- SAC (appli)\n${officeBag(mc.plan, mc.recipes).map((x) => "    " + x).join("\n")}`);
    const ec = loadContext(db, d.date, { date: d.date, time: "18:00" });
    out.push(`  --- BRIEF SOIR\n${eveningBrief(ec.plan, ec.tomorrowPlan, ec.card, ec.tomorrowRecipes, [], ec.tonight).text.replace(/^/gm, "    ")}`);
  }
  if (process.env.SIM_OUT) writeFileSync(process.env.SIM_OUT, out.join("\n"));
}, 120_000);
