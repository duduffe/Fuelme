# Fuelme

Nutrition & logistique triathlon — Next.js + SQLite, 100 % déterministe (aucun appel LLM).

- Règles d'ingénierie : [`CLAUDE.md`](CLAUDE.md) · Cahier des charges : [`SPEC_V1.md`](SPEC_V1.md) · Contexte : [`DOMAIN_CONTEXT.md`](DOMAIN_CONTEXT.md)
- **Arbitrages validés : [`docs/DECISIONS.md`](docs/DECISIONS.md)**

## Développement
```bash
npm install
cp .env.example .env   # renseigner SESSION_SECRET, ATHLETE_PIN, CONJOINT_PIN (+ COOKIE_SECURE=false en http local)
npm run dev
npm run typecheck && npm test   # à la fin de chaque étape
```

## Production (Docker, derrière le Cloudflare Tunnel)
```bash
cp .env.example .env && vi .env
docker compose up -d --build     # écoute sur 127.0.0.1:3000 → cible du tunnel
./scripts/backup-db.sh           # sauvegarde à chaud (VACUUM INTO) dans ./data/backups
```
- La base vit dans `./data` (dossier monté : `fuelme.db`, `-wal`, `-shm`).
- Au premier démarrage : migrations puis chargement de `seed_recipes.json` si la table `recipes` est vide.
- Santé : `GET /api/health`.
- Telegram : créer le bot avec @BotFather, renseigner `TELEGRAM_BOT_TOKEN`, écrire `/start` au bot depuis chaque téléphone, relever le `chat_id` dans `docker compose logs fuelme` (« message ignoré (chat_id …) »), le reporter dans `.env` puis `docker compose up -d`. Tester avec `/today`, `/conjoint`, `/sos`.

## Arborescence
```
src/domain/      moteur métier pur (aucune E/S) + tests Vitest
src/server/      env, SQLite/Drizzle, auth, chargement du plan
src/app/         pages Next.js (App Router)
drizzle/         migrations SQL générées (npm run db:generate)
seed_recipes.json  catalogue initial (validé par Zod au chargement)
```
