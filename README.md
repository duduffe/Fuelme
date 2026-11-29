# Fuelme

Nutrition & logistique triathlon — Next.js + SQLite, 100 % déterministe (aucun appel LLM).

- Règles d'ingénierie : [`CLAUDE.md`](CLAUDE.md) · Cahier des charges : [`SPEC_V1.md`](SPEC_V1.md) · Contexte : [`DOMAIN_CONTEXT.md`](DOMAIN_CONTEXT.md)
- **Arbitrages validés : [`docs/DECISIONS.md`](docs/DECISIONS.md)**

## Développement
```bash
npm install
npm run dev                      # aucun fichier .env : ouvrir http://localhost:3000 → page d'installation
npm run typecheck && npm test   # à la fin de chaque étape
```

## Production (Docker, derrière le Cloudflare Tunnel)
```bash
docker compose up -d --build     # écoute sur 127.0.0.1:3000 → cible du tunnel
./scripts/backup-db.sh           # sauvegarde à chaud (VACUUM INTO) dans ./data/backups
```
**Aucun fichier de configuration à écrire** : tout se règle sur le site.
1. Ouvrir le site **dès la mise en ligne** : la page d'installation demande les PIN Athlète / Conjoint (enregistrés hachés). Elle se ferme dès que le PIN Athlète existe.
2. Réglages → **Connexions** : intervals.icu, agendas (liens secrets iCal), Telegram, Todoist (chiffrés, jamais réaffichés).
3. Recettes → **Importer** un fichier JSON, ou saisie dans le formulaire.

- Tout l'état vit dans `./data` (dossier monté) : `fuelme.db` (+ `-wal`, `-shm`) et `fuelme.key`, la clé secrète générée au premier démarrage. **Sauvegarder les deux** : sans `fuelme.key`, les connexions sont à ressaisir et les PIN à recréer.
- `fuelme.key` perdu (base restaurée seule) : le site l'indique sur la page de connexion ; restaurer le fichier, ou vider la table `auth_pins` pour rouvrir la page d'installation.
- `docker-compose.yml` lit un éventuel `.env` de façon facultative : syntaxe Docker Compose ≥ 2.24 (`docker compose version`).
- Installation existante avec un `.env` : ses valeurs (clé secrète, PIN, connexions) sont reprises dans l'application au démarrage ; le fichier peut ensuite être supprimé.
- Au premier démarrage : migrations puis chargement de `seed_recipes.json` si la table `recipes` est vide.
- Santé : `GET /api/health`.
- Variables d'environnement, toutes facultatives (cas avancés) : voir `.env.example` (ex. `AUTH_MODE=cloudflare`).

## Arborescence
```
src/domain/      moteur métier pur (aucune E/S) + tests Vitest
src/server/      env, SQLite/Drizzle, auth, chargement du plan
src/app/         pages Next.js (App Router)
drizzle/         migrations SQL générées (npm run db:generate)
seed_recipes.json  catalogue initial (validé par Zod au chargement)
```
