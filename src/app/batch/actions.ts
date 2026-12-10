"use server";

import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { fireDueCookTimers, startCookTimer, stopCookTimer } from "@/server/services/cookTimers";
import { liveWeek } from "@/server/services/menu";
import { getNotifier } from "@/server/telegram/notifier";

const keyOf = (week: string, taskId: string) => `batch:${week}:${taskId}`.slice(0, 80);

/**
 * Minuteur d'une cuisson du batch (durée et libellé pris sur le plan, jamais du navigateur) : message
 * Telegram à la fin. `false` : Telegram non configuré ou tâche inconnue.
 */
export async function startBatchTimerAction(week: string, taskId: string): Promise<boolean> {
  await requireRole();
  const task = liveWeek(getDb(), week, localNow())?.batch.phases.flatMap((p) => p.tasks).find((t) => t.id === taskId);
  if (!task || task.autonomousMin <= 0) return false;
  startCookTimer(getDb(), { key: keyOf(week, taskId), label: `Batch — ${task.label} (${task.autonomousMin} min)`.slice(0, 300), endsAt: Date.now() + task.autonomousMin * 60_000 });
  setTimeout(() => void fireDueCookTimers(getDb(), getNotifier(), Date.now()).catch(() => undefined), task.autonomousMin * 60_000 + 500).unref?.();
  return !!getNotifier()?.chatIds.athlete;
}

export async function stopBatchTimerAction(week: string, taskId: string): Promise<void> {
  await requireRole();
  stopCookTimer(getDb(), keyOf(week, taskId));
}
