import { eq } from "drizzle-orm";
import { isoWeekday, type IsoDate } from "@/domain/time";
import { workModeFromAgenda, type WorkMode } from "@/domain/workMode";
import { athleteAgendaIsFresh, athleteEventsOn } from "./athleteCalendar";
import type { Db } from "./db/client";
import { dayOverrides } from "./db/schema";
import { getSetting } from "./db/settings";
import { isVacation } from "./vacations";

export interface OfficeDayInfo {
  mode: WorkMode;
  office: boolean;
  travel: boolean;
  /** Congés (agenda ou choix du jour) : un jour à la maison qui commence plus tard (`domain/leave.ts`). */
  leave?: true;
  source: "manuel" | "agenda" | "defaut" | "vacances";
  reason: string | null;
  /**
   * Agenda Athlète configuré mais en échec / périmé : le mode par défaut sert au plan, mais la présence
   * du conjoint n'applique PAS « Bureau → déjeuner sans conjoint » (dans le doute, verrou allergie actif).
   */
  uncertain: boolean;
}

/** Vacances (jamais au Bureau), puis bascule manuelle > agenda Athlète à jour (< 6 h) > jours par défaut. */
export function officeDayInfo(db: Db, date: IsoDate): OfficeDayInfo {
  const o = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  const vacation = isVacation(db, date);
  const info = (mode: WorkMode, source: OfficeDayInfo["source"], reason: string | null, uncertain = false): OfficeDayInfo => ({
    mode, office: mode === "office", travel: mode === "travel", source, reason, uncertain,
  });
  if (vacation) return info("remote", "vacances", null);
  const manual = o?.workMode ?? (o?.isOfficeDay === null || o?.isOfficeDay === undefined ? null : o.isOfficeDay ? "office" : "remote");
  if (manual === "leave") return { ...info("remote", "manuel", null), leave: true };
  if (manual) return info(manual, "manuel", null);
  const fresh = athleteAgendaIsFresh(db);
  if (fresh) {
    const s = workModeFromAgenda(
      date,
      athleteEventsOn(db, date),
      getSetting(db, "athlete_remote_keywords"),
      getSetting(db, "athlete_office_keywords"),
      getSetting(db, "athlete_travel_keywords"),
    );
    if (s) return { ...info(s.mode, "agenda", s.reason), ...(s.leave ? { leave: true } : {}) };
  }
  // Statut présent = ATHLETE_ICAL_URL configuré (effacé quand le lien est retiré).
  const configured = getSetting(db, "athlete_sync_status") !== null;
  const office = getSetting(db, "office_default_weekdays").includes(isoWeekday(date));
  return info(office ? "office" : "remote", "defaut", null, configured && !fresh && office);
}
