import { getDbHandle, runMigrations, type Db } from "./db/client";
import { applyCatalogRemovals, applyCatalogSeasons } from "./services/recipes";
import { addNewCatalogRecipes, applyCatalogFixes, migrateBatchGoal, migrateBreakfastTimes, migrateSummaryTime, loadSeedIfEmpty } from "./db/seed";
import { pinSources, setPins } from "./auth/pins";
import { CONNECTION_KEYS, connectionStatus, saveConnections } from "./connections";
import { authPins, connections } from "./db/schema";
import { getEnv, persistSecret, secretWasJustCreated } from "./env";

const g = globalThis as unknown as { __fuelmeBooted?: boolean; __fuelmeKeyLost?: boolean };

/** La clé secrète d'origine a-t-elle été perdue (base restaurée sans `fuelme.key`) ? Affiché sur /login. */
export const secretKeyLost = () => g.__fuelmeKeyLost === true;

/** Migrations + seed, une seule fois par processus. Idempotent. */
export function bootstrap(): void {
  if (g.__fuelmeBooted) return;
  const env = getEnv();
  const handle = getDbHandle(env.DATABASE_PATH);
  runMigrations(handle, env.MIGRATIONS_DIR);
  const seed = loadSeedIfEmpty(handle.db, env.SEED_PATH);
  console.info(
    `[fuelme] base prête (${env.DATABASE_PATH}) — seed : ${seed.status === "inserted" ? `${seed.count} recette(s) chargée(s)` : seed.reason}`,
  );
  // Base existante : les recettes ajoutées au catalogue depuis la dernière version arrivent toutes seules.
  const catalog = addNewCatalogRecipes(handle.db, env.SEED_PATH);
  if (catalog.status === "added") console.info(`[fuelme] catalogue de départ : ${catalog.slugs.length} nouvelle(s) recette(s) ajoutée(s)`);
  // Corrections du catalogue : reportées sur les fiches que l'Athlète n'a jamais modifiées.
  const fixed = applyCatalogFixes(handle.db, env.SEED_PATH);
  if (fixed.updated.length + fixed.kept.length > 0)
    console.info(`[fuelme] catalogue de départ : ${fixed.updated.length} fiche(s) corrigée(s), ${fixed.kept.length} laissée(s) telle(s) quelle(s) (modifiées à la main)`);
  const removed = applyCatalogRemovals(handle.db);
  if (removed.length > 0) console.info(`[fuelme] catalogue de départ : ${removed.length} fiche(s) retirée(s) à la demande de l'Athlète`);
  const seasonal = applyCatalogSeasons(handle.db);
  if (seasonal.length > 0) console.info(`[fuelme] catalogue de départ : ${seasonal.length} plat(s) classé(s) par saison`);
  if (migrateBatchGoal(handle.db)) console.info("[fuelme] objectif du batch : 120 → 135 min");
  if (migrateSummaryTime(handle.db)) console.info("[fuelme] bilan du dimanche : 14 h 30 → 18 h");
  if (migrateBreakfastTimes(handle.db)) console.info("[fuelme] petit-déjeuner : heures par défaut mises à jour (7 h 50 à la maison, 8 h 20 au Bureau)");
  // Clé secrète neuve à côté d'une base qui contient déjà des PIN ou des connexions : la clé d'origine
  // a été perdue (base restaurée seule). Rien n'est rouvert tout seul ; on le dit clairement.
  if (secretWasJustCreated(env.DATABASE_PATH) && !process.env.SESSION_SECRET?.trim()) {
    const pins = handle.db.select().from(authPins).all().length;
    const conns = handle.db.select().from(connections).all().length;
    if (pins + conns > 0) {
      g.__fuelmeKeyLost = true;
      console.error(
        `[fuelme] ATTENTION : clé secrète (fuelme.key) absente alors que la base contient ${pins} PIN et ${conns} connexion(s). ` +
          "Une nouvelle clé a été créée : les PIN ne sont plus reconnus et les connexions sont illisibles. " +
          "Restaurer fuelme.key depuis une sauvegarde, ou vider la table auth_pins pour rouvrir la page d'installation.",
      );
    }
  }
  adoptEnv(handle.db, env);
  g.__fuelmeBooted = true;
}

/**
 * Installation existante configurée par `.env` : ses valeurs sont reprises UNE fois dans l'application
 * (clé secrète → `fuelme.key`, PIN → hachés en base, connexions → chiffrées en base). Le fichier `.env`
 * peut ensuite être supprimé ; ce qui a été saisi sur le site n'est jamais écrasé.
 */
export function adoptEnv(db: Db, env: ReturnType<typeof getEnv>, rawSecret = process.env.SESSION_SECRET?.trim()): string[] {
  const adopted: string[] = [];
  if (rawSecret && rawSecret === env.SESSION_SECRET && persistSecret(env.DATABASE_PATH, rawSecret)) adopted.push("clé secrète");
  const sources = pinSources(db, env);
  const pins = {
    ...(sources.athlete === "env" && env.ATHLETE_PIN ? { athlete: env.ATHLETE_PIN } : {}),
    ...(sources.conjoint === "env" && env.CONJOINT_PIN ? { conjoint: env.CONJOINT_PIN } : {}),
  };
  if (Object.keys(pins).length > 0 && setPins(db, env, pins).ok) adopted.push("PIN");
  const status = new Map(connectionStatus(db, env).map((s) => [s.key, s.source]));
  let n = 0;
  for (const key of CONNECTION_KEYS) {
    const value = env[key];
    // Une valeur refusée par les règles de saisie (ex. lien local de test) reste simplement lue dans l'environnement.
    if (value && status.get(key) === "env" && saveConnections(db, { [key]: value }, [], env).ok) n += 1;
  }
  if (n > 0) adopted.push(`${n} connexion(s)`);
  if (adopted.length > 0) console.info(`[fuelme] configuration .env reprise dans l'application (${adopted.join(", ")}) : le fichier .env n'est plus nécessaire`);
  return adopted;
}

export function getDb(): Db {
  bootstrap();
  return getDbHandle(getEnv().DATABASE_PATH).db;
}
