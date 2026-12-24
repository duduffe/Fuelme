import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { PROTEIN } from "@/domain/constants";
import { cruditeFor } from "@/domain/crudites";
import { PROCESSED_MEAT_WEEK_MAX_G, processedMeatG } from "@/domain/menu";
import { mealLeucineG } from "@/domain/recipe.lint";
import { officeBag } from "@/domain/daySummary";
import { fatText } from "@/domain/fatBudget";
import { setSetting } from "../db/settings";
import { loadContext } from "../telegram/context";
import { esc } from "../telegram/format";
import { eveningBrief, morningBrief, dayDetails } from "../telegram/messages";
import { getWeek, athleteRecipesForDate } from "../services/menu";
import { addWorkouts, auditWeek, dayName, freshDb } from "./harness.test-utils";

/**
 * « Simule une semaine […] afin que ma première semaine ne soit pas un échec, à partir de la liste de courses »
 * (Athlète, 12 décembre 2026). Semaine type : Bureau lundi, mardi, jeudi ; télétravail mercredi et vendredi ;
 * musculation et Home-Trainer à midi, footing le mercredi, HIIT et natation le jeudi, deux sorties le week-end.
 * `SIM_OUT=fichier` écrit le détail (batch, courses, repas, messages Telegram de chaque jour).
 */
it("semaine réelle simulée : courses, batch, sac, repas et messages tiennent", () => {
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
    out.push(`  --- BRIEF MATIN\n${morningBrief(mc.plan, mc.recipes, false, { allergy: mc.card.allergyAlerts, thawMorning: mc.card.thisMorning }).text.replace(/^/gm, "    ")}`);
    out.push(`  --- SAC (appli)\n${officeBag(mc.plan, mc.recipes).map((x) => "    " + x).join("\n")}`);
    const ec = loadContext(db, d.date, { date: d.date, time: "18:00" });
    out.push(`  --- BRIEF SOIR\n${eveningBrief(ec.plan, ec.tomorrowPlan, ec.card, ec.tomorrowRecipes, [], ec.tonight).text.replace(/^/gm, "    ")}`);
  }
  if (process.env.SIM_OUT) writeFileSync(process.env.SIM_OUT, out.join("\n"));
  // Rien ne manque : boîtes, restes, allergie, fraîcheur, bases, décongélation, appareils, soirs, courses.
  expect(a.issues.map((i) => `${i.code} ${i.date ?? ""} ${i.detail}`)).toEqual([]);
  // Batch : au plus 2 h 15 de travail, tout est lancé dans ce temps.
  expect(b.activeMin).toBeLessThanOrEqual(135);
  expect(b.launchedMin ?? b.activeMin).toBeLessThanOrEqual(135);
  // Soirs de semaine : 15 min au plus pour le dîner.
  for (const d of a.days.slice(0, 5)) expect(d.tasks.find((t) => t.kind === "diner")?.min ?? 0, d.date).toBeLessThanOrEqual(15);
  let charcuterie = 0;
  for (const d of a.days) {
    const rs = athleteRecipesForDate(db, d.date);
    for (const s of ["petit_dejeuner", "dejeuner", "collation", "diner"] as const) {
      const r = rs[s]!;
      expect(r, `${d.date} ${s}`).toBeTruthy();
      expect(mealLeucineG(r)!, `${d.date} ${s} ${r.title}`).toBeGreaterThanOrEqual(PROTEIN.leucineMinG);
      charcuterie += processedMeatG(r);
    }
  }
  // Repère OMS / PNNS : 150 g de viande transformée par semaine au plus, petits-déjeuners et collations compris.
  expect(charcuterie).toBeLessThanOrEqual(PROCESSED_MEAT_WEEK_MAX_G);
  const names = st.shopping.groups.flatMap((g) => g.items.map((i) => i.name)).join(" | ");
  // Crudités : nommées d'avance (une pour les midis, une pour les soirs), plus de ligne « crudités pour les entrées ».
  for (const needed of [cruditeFor(w, "dejeuner").buy, cruditeFor(w, "diner").buy, "huile de colza", "cerneaux de noix", "Clear Whey", "skyr 0 % ou yaourt"]) expect(names).toContain(needed);
  expect(names).not.toContain("crudités");
  // Suivre les messages suffit : chaque cuillère d'huile et chaque poignée de noix que le bilan du jour compte est
  // écrite dans la ligne de son repas le matin, et de nouveau le soir pour le dîner.
  for (const d of a.days) {
    const c = loadContext(db, d.date, { date: d.date, time: "06:30" });
    const lines = morningBrief(c.plan, c.recipes, false).text.split("\n");
    expect(c.oil?.parts.length, d.date).toBeGreaterThan(0);
    for (const p of c.oil!.parts) {
      const wanted = [{ oilTbsp: p.oilTbsp, nutsG: 0 }, { oilTbsp: 0, nutsG: p.nutsG }].map(fatText).filter((x) => x !== "");
      const meal = lines.find((l) => l.includes(esc(c.recipes[p.slot]!.title)));
      for (const w1 of wanted) expect(meal, `${d.date} ${p.slot}`).toContain(w1);
      const evening = eveningBrief(c.plan, c.tomorrowPlan, c.card, c.tomorrowRecipes, [], c.tonight).text;
      if (p.slot === "diner") for (const w1 of wanted) expect(evening.split("<b>Demain</b>")[0], `${d.date} soir`).toContain(w1);
      if (c.plan.isOfficeDay && p.slot !== "diner") for (const w1 of wanted) expect(officeBag(c.plan, c.recipes).join("\n"), `${d.date} sac`).toContain(w1);
    }
  }
  // Sac du jeudi (Bureau, HIIT le matin, natation le soir) : le détail du matin porte tout ce qui se mange hors de la maison.
  const thu = loadContext(db, addDays(w, 3), { date: addDays(w, 3), time: "06:30" });
  const brief = dayDetails(thu.plan, thu.recipes).text;
  const bag = brief.slice(brief.indexOf("Sac bureau"));
  for (const line of officeBag(thu.plan, thu.recipes)) expect(bag, line).toContain(line.replace(/&/g, "&amp;"));
  for (const needed of ["Petit-déjeuner", "Boîte du déjeuner", "Collation", "Shaker vide", "Électrolytes"]) expect(bag).toContain(needed);
}, 120_000);
