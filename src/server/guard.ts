import { redirect } from "next/navigation";
import type { Role } from "./auth/core";
import { toLocalNow } from "./clock";
import { getEnv } from "./env";
import { currentRole } from "./session";
import { addDays, weekStart, type LocalNow } from "@/domain/time";

/** Server Actions joignables depuis n'importe quelle page : chaque action vérifie le rôle elle-même. */
export async function requireRole(allowed: readonly Role[] = ["athlete"]): Promise<Role> {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (!allowed.includes(role)) throw new Error("Action réservée au profil Athlète");
  return role;
}

export function localNow(): LocalNow {
  return toLocalNow(new Date(), getEnv().APP_TIMEZONE);
}

/** Semaines dont le menu dépend du catalogue : semaine en cours et suivante. */
export function defaultMenuWeekFor(today: string): string[] {
  const monday = weekStart(today);
  return [monday, addDays(monday, 7)];
}
