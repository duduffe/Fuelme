/** Démarrage du serveur Node : migrations + seed (le bot et node-cron s'y grefferont au jalon 4). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { bootstrap } = await import("./server/runtime");
  bootstrap();
}
