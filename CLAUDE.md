# Règles d'Ingénierie du Projet Fuelme

## Stack & Contraintes d'Architecture
- Mono-repo et mono-conteneur Docker Compose : Next.js (App Router, TypeScript strict), Tailwind CSS, SQLite (mode WAL via Drizzle ORM), `node-cron`, Bot Telegram (`grammY`).
- Exposition HTTPS gérée en amont par un Cloudflare Tunnel existant (ne pas configurer de serveur TLS/Certbot dans le conteneur).
- Mobile-first absolu : toutes les vues principales doivent être utilisables à une main sur iPhone et lisibles sur iPad.

## Règle d'Or : 100 % Logique Déterministe TypeScript (Zéro Appel LLM en V1)
- L'application ne doit dépendre d'aucune clé API LLM (pas d'Anthropic, pas d'OpenAI) en V1.
- Tout le moteur métier DOIT être écrit en TypeScript pur et couvert par des tests unitaires (Vitest) :
  - Classification Vert / Jaune / Rouge (exclusion du TSS musculation et du vélotaf de base)
  - Règle d'anticipation J-1
  - Recalcul instantané lors d'une séance marquée "Zappée"
  - Déduplication /events vs /activities de intervals.icu
  - Sélection automatique du menu hebdomadaire (respect couleur, mode bureau, alternance protéines, anti-répétition 14 jours)
  - Ordonnanceur de batch-cooking triant les recettes par `appliance` et `temps_cuisson_autonome_min` en 4 phases chronologiques
  - Agrégation mathématique et tri par enseigne de la liste de courses
- Prévoir le chargement automatique d'un fichier `seed_recipes.json` au démarrage si la table `recipes` est vide, ainsi qu'un formulaire CRUD complet et un import JSON validé par Zod.

## Sécurité & Fiabilité
- **Aucun fichier `.env` requis** : l'application se configure entièrement sur le site. Première visite → page d'installation (choix des PIN, stockés hachés par scrypt). Les connexions (`INTERVALS_API_KEY`, `INTERVALS_ATHLETE_ID`, liens iCal, `TELEGRAM_BOT_TOKEN`, `chat_id` Telegram, Todoist) se saisissent dans **Réglages → Connexions** (chiffrées en base, jamais réaffichées ni journalisées). La clé secrète est générée au premier démarrage dans `data/fuelme.key`. Les variables d'environnement restent acceptées en repli (installation existante, `AUTH_MODE=cloudflare`) et sont documentées dans `.env.example`.
- Le bot Telegram doit ignorer silencieusement tout message provenant d'un `chat_id` non autorisé.
- Prévoir une authentification simple par cookie signé (ou compatibilité directe Cloudflare Access) + sélecteur de vue Athlète / Conjoint.

## Méthode de Travail
- Ne jamais tout coder d'un bloc : valider le plan technique, construire par étape incrémentale et exécuter les tests + build TypeScript (`npm run typecheck && npm test`) à la fin de chaque étape.

## Décisions validées
- Les arbitrages métier et techniques validés (seuils, J-1, lipides, horaires, schéma recette, ordre des jalons) sont dans `docs/DECISIONS.md` : ce fichier prime sur `SPEC_V1.md` en cas de conflit.
- Le moteur métier vit dans `src/domain/` (fonctions pures, sans E/S, heure injectée) ; toute nouvelle règle y est ajoutée avec ses tests.
