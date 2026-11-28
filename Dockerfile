# syntax=docker/dockerfile:1
# Debian slim (pas Alpine) : module natif better-sqlite3 compilé pour glibc.

FROM node:22-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run typecheck && npm test && npm run build

FROM node:22-bookworm-slim AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Europe/Paris \
    APP_TIMEZONE=Europe/Paris \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/data/fuelme.db \
    MIGRATIONS_DIR=/app/drizzle \
    SEED_PATH=/app/seed_recipes.json
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Fichiers lus à l'exécution, copiés explicitement (le traçage standalone ne suffit pas toujours).
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/seed_recipes.json ./seed_recipes.json
COPY --from=build --chown=node:node /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3
RUN mkdir -p /data && chown node:node /data
USER node
# Monter un DOSSIER (pas un fichier) : SQLite WAL crée fuelme.db-wal et fuelme.db-shm à côté.
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
