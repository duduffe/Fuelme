/** Démarrage du serveur Node : migrations + seed, puis tâches planifiées (synchro intervals.icu ; bot au jalon 4). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { bootstrap } = await import("./server/runtime");
  bootstrap();
  const { startScheduler } = await import("./server/scheduler");
  startScheduler();
}
