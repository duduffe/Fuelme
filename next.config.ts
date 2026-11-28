import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "node-cron", "grammy"],
  // Fichiers lus à l'exécution (migrations + seed) : inclus explicitement dans la sortie standalone.
  outputFileTracingIncludes: {
    "/*": ["./drizzle/**/*", "./seed_recipes.json"],
  },
  poweredByHeader: false,
};

export default nextConfig;
