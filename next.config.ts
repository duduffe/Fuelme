import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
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
