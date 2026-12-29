"use server";

import { validateSeason } from "@/domain/season";
import { parseCustomMantras, parseRewards } from "@/domain/motivation";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { MEAL_SLOTS } from "@/domain/types";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { setSetting } from "@/server/db/settings";
import { localNow, requireRole } from "@/server/guard";
import { lutealFor } from "@/server/plan";
import { getSetting } from "@/server/db/settings";
import { getDb } from "@/server/runtime";
import { CONNECTION_KEYS, getConfig, saveConnections } from "@/server/connections";
import { restartScheduler } from "@/server/scheduler";
import { clearGarminCycle } from "@/server/garmin/sync";
import { forgetWithingsAccess } from "@/server/withings/sync";

/**
 * Connexions (jetons, liens iCal, chat_id) : chiffrées en base, jamais réaffichées. Ouvert aux deux
 * profils (décision de la product owner) ; les tâches concernées sont redémarrées aussitôt.
 */
export async function saveConnectionsAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  // L'autorisation Withings ne se saisit jamais à la main : elle vient du retour de Withings.
  const input = Object.fromEntries(CONNECTION_KEYS.filter((k) => k !== "WITHINGS_REFRESH_TOKEN").map((k) => [k, String(fd.get(k) ?? "").slice(0, 2100)]));
  const clear = CONNECTION_KEYS.filter((k) => k !== "WITHINGS_REFRESH_TOKEN").filter((k) => fd.get(`clear_${k}`) === "on");
  const res = saveConnections(getDb(), input, clear);
  if (!res.ok) redirect(`/reglages?error=${encodeURIComponent(res.error)}#connexions`);
  // Nouvelle clé Garmin : on oublie la lecture précédente pour relire tout de suite.
  if (res.changed.includes("GARMIN_PERSONAL_API_KEY")) clearGarminCycle(getDb());
  // Application Withings changée ou retirée : l'autorisation précédente ne vaut plus.
  if (res.changed.includes("WITHINGS_CLIENT_ID") || res.changed.includes("WITHINGS_CLIENT_SECRET")) {
    saveConnections(getDb(), {}, ["WITHINGS_REFRESH_TOKEN"]);
    setSetting(getDb(), "withings_sync_status", null);
    forgetWithingsAccess(getDb());
  }
  if (res.changed.length > 0) await restartScheduler();
  revalidatePath("/", "layout");
  redirect(`/reglages?connexions=${res.changed.length}#connexions`);
}

export async function saveSettingsAction(fd: FormData) {
  await requireRole();
  const db = getDb();
  const schedule = (prefix: string) =>
    Object.fromEntries(MEAL_SLOTS.map((s) => [s, String(fd.get(`${prefix}_${s}`) ?? "")])) as Record<(typeof MEAL_SLOTS)[number], string>;
  const timezoneBefore = getConfig(db).APP_TIMEZONE;
  const keywords = (name: string) =>
    String(fd.get(name) ?? "")
      .split(/[,\n]/)
      .map((k) => k.trim())
      .filter(Boolean);
  try {
    db.transaction(() => {
      const tz = String(fd.get("app_timezone") ?? "").trim();
      setSetting(db, "app_timezone", tz === "" ? null : tz);
      const easing = fd.get("session_easing");
      if (easing !== null) setSetting(db, "session_easing", easing === "velocity" ? "velocity" : "fuelme");
      setSetting(db, "office_default_weekdays", fd.getAll("office").map(Number).sort());
      setSetting(db, "meal_schedule_office", schedule("office"));
      setSetting(db, "car_default_weekdays", fd.getAll("car").map(Number).sort());
      setSetting(db, "meal_schedule_remote", schedule("remote"));
      setSetting(db, "leave_breakfast", String(fd.get("leave_breakfast")));
      setSetting(db, "notify_athlete_morning", String(fd.get("notify_athlete_morning")));
      setSetting(db, "notify_conjoint", String(fd.get("notify_conjoint")));
      setSetting(db, "weekly_summary_day", Number(fd.get("weekly_summary_day") ?? 7));
      setSetting(db, "weekly_summary_time", String(fd.get("weekly_summary_time")));
      setSetting(db, "batch_work_max_min", Number(fd.get("batch_work_max_min") ?? 135));
      setSetting(db, "partner_lunch_weekday", fd.get("partner_lunch_weekday") === "on");
      setSetting(db, "partner_lunch_weekend", fd.get("partner_lunch_weekend") === "on");
      setSetting(db, "household", {
        adults: Number(fd.get("household_adults")),
        children: Number(fd.get("household_children")),
        childPortion: Number(fd.get("household_child_portion")),
        childrenLunchWeekdays: fd.getAll("children_lunch").map(Number).sort(),
        adultMeatPortion: Number(fd.get("household_adult_meat")),
        childMeatPortion: Number(fd.get("household_child_meat")),
      });
      setSetting(db, "evening_kitchen", {
        homeTown: String(fd.get("evening_home_town") ?? ""),
        travelMin: Number(fd.get("evening_travel_min")),
        baseMin: Number(fd.get("evening_base_min")),
        maxMin: Number(fd.get("evening_max_min")),
        officeHomeAt: String(fd.get("evening_office_home_at") ?? ""),
        noCookWeekdays: fd.getAll("evening_no_cook").map(Number).sort(),
      });
      setSetting(db, "midweek_batch", fd.get("midweek_batch") === "on");
      setSetting(db, "shaker_protein_g", Number(fd.get("shaker_protein_g") ?? 40));
      // « M'affiner » repris après une phase d'entretien : les 8 semaines repartent du lundi de cette semaine.
      const goalBefore = getSetting(db, "body_goal");
      const goalMode = fd.get("goal_mode") === "entretien" ? "entretien" : "affiner";
      const now = localNow().date;
      setSetting(db, "body_goal", {
        mode: goalMode,
        since: goalMode === "affiner" && goalBefore.mode === "entretien" ? addDays(now, 1 - isoWeekday(now)) : goalBefore.since,
      });
      const seasonBefore = getSetting(db, "season_plan");
      const seasonDate = (k: "start" | "launch" | "lossUntil" | "race") => String(fd.get(`season_${k}`) ?? seasonBefore[k]);
      const season = { enabled: fd.get("season_enabled") === "on", start: seasonDate("start"), launch: seasonDate("launch"), lossUntil: seasonDate("lossUntil"), race: seasonDate("race") };
      const seasonError = season.enabled ? validateSeason(season) : null;
      if (seasonError) throw { issues: [{ message: seasonError }] };
      setSetting(db, "season_plan", season);
      // N'importe quel jour de la semaine convient ; une date vide retire la semaine.
      const lightWeeks = fd.getAll("light_week").map(String);
      if (lightWeeks.length > 0) setSetting(db, "light_weeks", [...new Set(lightWeeks.filter(Boolean).map(weekStart))].sort());
      setSetting(db, "creatine_reminder", { enabled: fd.get("creatine_enabled") === "on", doseG: Number(fd.get("creatine_dose_g") ?? 3) });
      setSetting(db, "mantras_enabled", fd.get("mantras_enabled") === "on");
      setSetting(db, "session_go_min", Number(fd.get("session_go_min") ?? 5));
      setSetting(db, "iphone_timer_shortcut", String(fd.get("iphone_timer_shortcut") ?? ""));
      const target = (k: "completeDays" | "weighIns") => Number(fd.get(`week_${k}`) ?? getSetting(db, "week_targets")[k]);
      setSetting(db, "week_targets", { completeDays: target("completeDays"), weighIns: target("weighIns") });
      const garment = getSetting(db, "garment");
      setSetting(db, "garment", { ...garment, label: String(fd.get("garment_label") ?? garment.label) });
      setSetting(db, "streak_rewards", parseRewards(String(fd.get("streak_rewards") ?? "")));
      setSetting(db, "custom_mantras", parseCustomMantras(String(fd.get("custom_mantras") ?? "")));
      const today = localNow().date;
      const luteal = String(fd.get("luteal_mode") ?? "auto") as "auto" | "on" | "off";
      const wasOn = lutealFor(db, today).mode === "on";
      setSetting(db, "luteal_mode", luteal);
      // « Forcer actif » : compte à rebours de 14 jours depuis l'activation (pas à chaque enregistrement).
      setSetting(db, "luteal_forced_at", luteal === "on" ? (wasOn ? getSetting(db, "luteal_forced_at") : today) : null);
      setSetting(db, "partner_absence_keywords", keywords("partner_absence_keywords"));
      setSetting(db, "athlete_remote_keywords", keywords("athlete_remote_keywords"));
      setSetting(db, "athlete_office_keywords", keywords("athlete_office_keywords"));
      setSetting(db, "athlete_travel_keywords", keywords("athlete_travel_keywords"));
    });
  } catch (e) {
    const issues = (e as { issues?: { message: string }[] }).issues;
    redirect(`/reglages?error=${encodeURIComponent(issues?.[0]?.message ?? "Réglages invalides")}`);
  }
  // Fuseau horaire modifié : les tâches planifiées repartent avec le nouveau fuseau.
  if (getConfig(db).APP_TIMEZONE !== timezoneBefore) await restartScheduler();
  revalidatePath("/", "layout");
  redirect("/reglages?saved=1");
}
