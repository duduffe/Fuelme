import type { DayPlan } from "@/domain/dayPlan";
import { athleteEveningBusy, eveningKitchen, EVENING_RULES, type EveningKitchen, type EveningRules } from "@/domain/evening";
import type { IsoDate } from "@/domain/time";
import { athleteAgendaIsFresh, athleteEventsOn } from "./athleteCalendar";
import type { Db } from "./db/client";
import { getSetting } from "./db/settings";
import { loadPresence } from "./partner";

export function eveningRules(db: Db): EveningRules {
  return { ...EVENING_RULES, ...getSetting(db, "evening_kitchen") };
}

/**
 * Temps de cuisine du soir d'un jour : agenda Athlète (« avec Florence ») s'il est à jour, séances et
 * mode du jour (plan), présence du conjoint au dîner. Agenda absent ou périmé : aucun trajet connu.
 */
export function eveningKitchenFor(db: Db, date: IsoDate, plan: DayPlan): EveningKitchen & { agendaKnown: boolean } {
  const rules = eveningRules(db);
  const agendaKnown = athleteAgendaIsFresh(db);
  const dinner = plan.intakes.find((i) => i.kind === "diner")?.time ?? getSetting(db, plan.isOfficeDay ? "meal_schedule_office" : "meal_schedule_remote").diner;
  const res = eveningKitchen({
    date,
    dinnerTime: dinner,
    events: agendaKnown ? athleteEventsOn(db, date) : [],
    athleteBusy: athleteEveningBusy({ isOffice: plan.isOfficeDay, isTravel: plan.isTravelDay, sessions: plan.sessions }, rules),
    partnerHome: loadPresence(db, date).diner.present,
    workKeywords: [
      ...getSetting(db, "athlete_office_keywords"),
      ...getSetting(db, "athlete_remote_keywords"),
      ...getSetting(db, "athlete_travel_keywords"),
    ],
    travelKeywords: getSetting(db, "athlete_travel_keywords"),
    rules,
  });
  return { ...res, agendaKnown };
}
