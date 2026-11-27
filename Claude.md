# Règles d'Ingénierie du Projet

## Stack & Contraintes d'Architecture
- Mono-repo et mono-conteneur Docker Compose : Next.js (App Router, TypeScript strict), Tailwind CSS, SQLite (mode WAL via Drizzle ORM), `node-cron`, Bot Telegram (`grammY`).
- Exposition HTTPS gérée en amont par un Cloudflare Tunnel existant (ne pas configurer de serveur TLS/Certbot dans le conteneur).
- Mobile-first absolu : toutes les vues principales doivent être utilisables à une main sur iPhone et lisibles sur iPad.

## Règle d'Or : Code Déterministe vs API Claude
- Tout calcul métier DOIT être écrit en TypeScript pur et couvert par des tests unitaires (Vitest) :
  - Classification Vert / Jaune / Rouge (exclusion du TSS musculation et du vélotaf de base)
  - Règle d'anticipation J-1
  - Recalcul instantané lors d'une séance marquée "Zappée"
  - Déduplication /events vs /activities de intervals.icu
  - Agrégation mathématique et tri par enseigne de la liste de courses
- Zéro dépendance à une API LLM en V1 : le générateur de menu hebdomadaire et l'ordonnanceur de batch-cooking doivent être codés en TypeScript pur et couverts par des tests Vitest. 

## Sécurité & Fiabilité
- Toutes les clés API, secrets et `chat_id` Telegram passent par `.env` (fournir un `.env.example` complet).
- Le bot Telegram doit ignorer silencieusement tout message provenant d'un `chat_id` non autorisé.
- Aucune authentification lourde inutile : prévoir une authentification simple par cookie signé ou compatibilité directe avec Cloudflare Access + sélecteur de vue Athlète / Conjoint.

## Méthode de Travail
- Ne jamais tout coder d'un bloc : valider le plan technique, construire par étape incrémentale et exécuter les tests + build TypeScript (`npm run typecheck && npm test`) à la fin de chaque étape.
