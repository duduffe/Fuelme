# Décisions techniques et arbitrages métier validés (V1)

Ce document complète `SPEC_V1.md`. En cas de conflit, **ce document fait foi** (arbitrages validés par la product owner).

## Architecture
- Le plan du jour est une **fonction pure** `computeDayPlan(séances, choix locaux, now, fuseau)`, recalculée à chaque requête. Aucun cache, aucune table `daily_plans` : seuls les **choix utilisateur** sont stockés (`workout_overrides`, `day_overrides`, `meal_logs`).
- La synchro intervals.icu peut réécrire `workouts` ; elle ne touche jamais aux choix locaux. Une activité réalisée annule un « zappé ».
- Secrets uniquement dans `.env`. La table `settings` ne contient que des réglages modifiables.
- Bot Telegram en **long-polling** (pas de webhook → pas d'exception Cloudflare Access). `node-cron` avec `timezone: Europe/Paris`, idempotence via `notifications_sent`.
- Auth : `AUTH_MODE=pin` (PIN Athlète / Conjoint + cookie JWT HS256) ou `AUTH_MODE=cloudflare` (JWT `Cf-Access-Jwt-Assertion` vérifié via JWKS + AUD + émetteur, puis e-mail → rôle).
- Ordre des jalons : 1 Socle + moteur · 2 intervals.icu + dashboard · **3 Recettes / Menu / Courses / Batch + EA** · **4 Telegram**.

## Classification Vert / Jaune / Rouge (`src/domain/color.ts`)
| Couleur | Règle (TSS cardio, hors vélotaf / musculation / mouvement quotidien / zappé) |
|---|---|
| Vert | TSS < 50 et aucune intensité |
| Jaune | 50 ≤ TSS ≤ 115, ou mot-clé d'intensité |
| Rouge | TSS > 115, ou cardio cumulé > 120 min |

- Intensité : `VO2(max)`, `Seuil`, `VMA`, `PMA`, `Tempo`, `Sweet spot`, `Z4`, `Z5` — titre + description, sans casse ni accents, mots entiers.
- TSS absent → estimé **50 TSS/h** (endurance) ou **65 TSS/h** (intensité), badge « TSS estimé ».
- Vélotaf : vélo avec flag `commute`, ou titre `vélotaf|commute`, ou jour de Bureau + ≤ 35 min + ±60 min autour de 07h15 / 18h30.
- Mouvement quotidien (exclu du TSS) : marche ≤ 45 min, ou course ≤ 25 min sans intensité.
- Séance sans heure : présumée **matin (06h00)**, basculable en **soir (18h00)**.

## Féculents Lego (déjeuner + dîner uniquement)
| Couleur | Par repas (affiché) | Fourchette | Glucides d'assiette / jour |
|---|---|---|---|
| Vert | **90 g** cuits | 80–100 g | 120–145 g |
| Jaune | **160 g** cuits | 150–180 g | 175–215 g |
| Rouge | **220 g** cuits | 200–250 g | 250–280 g + effort (40–60 g/h, comptés à part) |

## Protéines
Repas principaux **40 g** (35–40), collation **30 g** (25–35) → 150 g/j (cible 145–160). Tampon 10–12 g, shaker post-effort 25 g.

## Règle J-1
- Déclencheurs indépendants : séance intense de J+1 **avant 10h00** (sans heure = matin), ou cardio de J+1 **> 90 min**.
- Effet : **dîner uniquement**, +1 cran (plafond Rouge), légumes cuits à la place des crudités.
- Zap de la séance de J+1 **avant 19h00** → anticipation annulée ; à partir de 19h00 → dîner inchangé.

## Lipides
- Normal : 65–75 g/j.
- Jour Rouge : le **dernier repas principal avant la grosse séance** (séance cardio au TSS max) est pauvre en graisses (≤ 12 g). Si la séance précède le petit-déjeuner → c'est le **dîner de la veille**. La journée concernée passe à 45–55 g/j. Retour à la normale après la séance.

## Tampon, post-effort, fueling
- Tampon anti-cortisol 15 min avant toute séance précédant le petit-déjeuner (vélotaf compris : 07h00 les jours de Bureau).
- Fenêtre post-effort (cardio + musculation) : si un repas tombe dans les 45 min après la fin → repas marqué post-effort ; sinon shaker à fin + 15 min.
- Fueling intra-effort : séance cardio > 60 min, ou toute séance cardio d'un Jour Rouge.

## Horaires des prises (modifiables plus tard)
| | Petit-déj | Déjeuner | Collation | Dîner |
|---|---|---|---|---|
| Bureau | 08h30 | 12h30 | 17h00 (pré-côte) | 19h30 |
| Télétravail | 07h30 | 12h30 | 16h30 | 19h30 |

Jour de Bureau : petit-déjeuner, déjeuner et collation en mode « boîte bureau ».

## Mouvement quotidien
- Séance CAP/Brick le jour même → **couvert**.
- Sinon Marche rapide GLUT4 si : CAP/Brick la veille, VFC < moyenne 7 j − 1 écart-type (ignorée si absente ou < 4 points), ou raideur signalée.
- Sinon Course/Marche ≤ 140 bpm. Validation auto : activité Run/Walk réalisée ≥ 12 min.

## Recettes (`src/domain/recipe.schema.ts`)
- Bloquant : allergie œufs (œufs → statut obligatoire ; `cuit_a_coeur_four` ⇒ four ≥ 180 °C ≥ 35 min ; `athlete_seule` ⇒ œufs sur la part athlète), exclusions alimentaires, dîner avec crudités ⇒ remplacement cuit (jamais épinards / endives), `office_friendly` ⇒ petit-déjeuner, déjeuner ou collation.
- Avertissements (`lintRecipe`) : protéines hors cible, leucine < 3 g, épinards / endives avec cuisson, dîner batch sans conservation.
- Phase de batch-cooking déduite de l'appareil. Four Samsung **Dual Cook** (2 cavités simultanées) ; 1 exemplaire de chaque autre appareil. Féculents Lego de la semaine batch-cookés en phase 2.
