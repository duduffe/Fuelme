import type { NextConfig } from "next";
import { normalizeBasePath } from "./src/basePath";

// Hébergement sous un sous-chemin (facultatif) : FUELME_BASE_PATH=/chemin à la construction. Absente : racine.
const basePath = normalizeBasePath(process.env.FUELME_BASE_PATH);

const nextConfig: NextConfig = {
  output: "standalone",
  basePath: basePath || undefined,
  // Valeur figée dans le code construit (serveur et navigateur) : `withBase` ne dépend pas de l'environnement au démarrage.
  env: { FUELME_BASE_PATH: basePath },
  serverExternalPackages: ["better-sqlite3", "node-cron", "grammy"],
  // Fichiers lus à l'exécution (migrations + seed) : inclus explicitement dans la sortie standalone.
  outputFileTracingIncludes: {
    "/*": ["./drizzle/**/*", "./seed_recipes.json"],
  },
  poweredByHeader: false,
  // Import de recettes : fichier JSON jusqu'à 2 Mo (la limite par défaut des Server Actions est 1 Mo).
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
};

export default nextConfig;
