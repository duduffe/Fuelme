# Décisions techniques et arbitrages métier validés (V1)

Ce document complète `SPEC_V1.md`. En cas de conflit, **ce document fait foi** (arbitrages validés par la product owner).

## Architecture
- Le plan du jour est une **fonction pure** `computeDayPlan(séances, choix locaux, now, fuseau)`, recalculée à chaque requête. Aucun cache, aucune table `daily_plans` : seuls les **choix utilisateur** sont stockés (`workout_overrides`, `day_overrides`, `meal_logs`).
- La synchro intervals.icu peut réécrire `workouts` ; elle ne touche jamais aux choix locaux. Une activité réalisée annule un « zappé ».
- Aucun fichier `.env` requis : installation et configuration sur le site (voir « Installation sans fichier (PR #6) »). Les variables d'environnement restent un repli facultatif. La table `settings` ne contient que des réglages modifiables, jamais de secret.
- Bot Telegram en **long-polling** (pas de webhook → pas d'exception Cloudflare Access). `node-cron` avec `timezone: Europe/Paris`, idempotence via `notifications_sent`.
- Auth : `AUTH_MODE=pin` (PIN Athlète / Conjoint de 6 à 12 chiffres + cookie JWT HS256 ; changer un PIN révoque les sessions de ce rôle ; 5 échecs / 15 min par IP et 20 au total) ou `AUTH_MODE=cloudflare` (JWT `Cf-Access-Jwt-Assertion` vérifié via JWKS + AUD + émetteur, puis e-mail → rôle).
- Ordre des jalons : 1 Socle + moteur · 2 intervals.icu + dashboard · **3 Recettes / Menu / Courses / Batch + EA** · **4 Telegram**.

## Classification Vert / Jaune / Rouge (`src/domain/color.ts`)
| Couleur | Règle (TSS cardio, hors vélotaf / musculation / mouvement quotidien / zappé) |
|---|---|
| Vert | TSS < 50 et aucune intensité |
| Jaune | 50 ≤ TSS ≤ 115, ou mot-clé d'intensité |
| Rouge | TSS > 115, ou cardio cumulé > 120 min |

- Seuils appliqués sur le TSS exact (49,6 → Vert ; 115,4 → Rouge), arrondi seulement à l'affichage.
- Intensité : `VO2(max)`, `Seuil(s)`, `VMA`, `PMA`, `Tempo`, `Sweet spot` / `Sweet-Spot`, `Z4`, `Z5` — titre + description, sans casse ni accents, mots entiers ; négations neutralisées (« sans Z4 », « pas de VMA »).
- TSS absent ou à 0 → estimé **50 TSS/h** (endurance) ou **65 TSS/h** (intensité), badge « TSS estimé ».
- Vélotaf : vélo avec flag `commute`, ou titre `vélotaf|commute`, ou jour de Bureau + ≤ 35 min + départ entre **06h15–08h15** ou **17h00–20h30** (retour après une séance du soir) **sans mot-clé d'intensité** (un Home-Trainer VO2 de 30 min à 6h20 reste une séance).
- Mouvement quotidien (exclu du TSS) : marche ≤ 45 min, ou course ≤ 25 min sans intensité.
- Séance sans heure : présumée **matin (06h00)**, basculable en **Midi (12h15)** ou **Soir (18h00)** depuis le tableau de bord.
- **Brick en deux séances** : vélo puis course démarrant ≤ **30 min** après la fin **réelle** du vélo (le temps de se changer) (durée écoulée, arrêts compris) = un seul bloc d'effort. Séances planifiées sans heure : reliées si même moment (Matin/Midi/Soir) et l'une est intitulée « Brick » / « Enchaînement » (la course est placée juste après le vélo). La course d'un Brick n'est jamais du « mouvement » ; le bloc compte pour le J-1 (> 90 min cumulées), le fueling (> 60 min), une seule fenêtre post-effort (après la course), le mouvement « couvert » et la marche rapide du lendemain. Un titre « Brick » / « Enchaînement » garde la discipline vélo / course (pour pouvoir relier les deux parties) mais compte comme CAP/Brick pour le mouvement.
- **Compétitions** (events RACE_A/B/C) : synchronisées et toujours traitées comme intenses (J-1 la veille). Un repas qui tombe pendant la transition d'un Brick est décalé après la course.

## Féculents Lego (déjeuner + dîner uniquement)
| Couleur | Par repas (affiché) | Fourchette | Glucides d'assiette / jour |
|---|---|---|---|
| Vert | **90 g** cuits | 80–100 g | 120–145 g |
| Jaune | **160 g** cuits | 150–180 g | 175–215 g |
| Rouge | **220 g** cuits | 200–250 g | 250–280 g + effort (40–60 g/h, comptés à part) |

Avec l'anticipation J-1, la fourchette journalière est décalée de l'écart de féculents du dîner × 0,28 (part de glucides des féculents cuits) : Vert + dîner Jaune → 140–165 g.

## Protéines
Repas principaux **40 g** (35–40), collation **30 g** (25–35) → 150 g/j (cible 145–160, **plats seulement**). Tampon **15 g**, shaker post-effort **réglable de 30 à 40 g, 40 g par défaut** (≥ 3 g de leucine). Tampon et shaker sont des **« protéines d'effort », affichées en plus de la cible** (« 145–160 g + 55 g d'effort ») : la collation n'est jamais réduite (leucine, énergie avant le vélotaf retour).

## Règle J-1
- Déclencheurs indépendants : séance intense de J+1 **avant 10h00** (sans heure = matin), ou cardio de J+1 **> 90 min**.
- Effet : **dîner uniquement**, +1 cran (plafond Rouge), légumes cuits à la place des crudités.
- Zap de la séance de J+1 **avant 19h00** → anticipation annulée ; à partir de 19h00 → dîner inchangé.

## Lipides
- Normal : 65–75 g/j.
- Jour Rouge : les **repas principaux du jour dans les 6 h précédant la grosse séance** (séance cardio au TSS max) sont pauvres en graisses (≤ 12 g chacun). Grosse séance d'un **Jour Rouge** avant 10h00 → le **dîner de la veille** aussi. Le dîner d'anticipation J-1 d'un **Jour Jaune** (intensité matinale, sortie > 90 min sans Rouge) n'est **pas** allégé : seule la règle des féculents s'applique. Ex. séance à 17h00 → déjeuner ; à 13h00 → petit-déjeuner + déjeuner.
- La cible journalière reste 65–75 g : l'allègement est porté par les repas concernés et on revient aux lipides normaux après la séance.

## Tampon, post-effort, fueling
- Tampon anti-cortisol 15 min avant toute séance précédant le petit-déjeuner (vélotaf compris : 07h00 les jours de Bureau ; mouvement quotidien au créneau « matin » compris), **différencié** (protocole périménopause) :
  - musculation, vélotaf ou mouvement du matin → **15 g de protéines seules** (Clear Whey, sans banane) ;
  - séance cardio (vélo / Home-Trainer, course, natation, Brick) ou intense → **15 g de protéines + 30 g de glucides** (½ banane + compote, ou boisson) ;
  - plusieurs séances avant le petit-déjeuner : la plus exigeante décide (cardio / intensité l'emporte).
- Un repas principal qui tombe **pendant** une séance (cardio ou musculation) est décalé à la fin de la séance (et devient le repas post-effort) ; une **collation** est avancée 30 min avant la séance si elle reste ≥ 1 h après le déjeuner, sinon décalée à la fin. Répété tant qu'une prise retombe dans une autre séance.
- Séances rapprochées (la suivante démarre ≤ 45 min après la fin de la précédente) : **une seule fenêtre post-effort**, après la dernière.
- **Séance du soir un jour de Bureau** (une des séances de la plage démarre entre 17h00 et 19h30) : le vélotaf retour (25 min avec côte) se fait après → **shaker dès la fin de séance (vestiaires)** et **dîner au plus tôt fin de séance + 45 min** ; la collation devient le goûter pré-séance.
- **Vélo / HT → natation rapprochés** (≤ 45 min entre la fin du vélo et le début de la natation) : aucun repas solide entre les deux (décalés après), prise « **Pont énergétique liquide** — glucides fluides / gel, zéro gras ni fibres » à la fin du vélo, **shaker juste après la natation**, sauf si un repas principal suit dans les 30 min (une seule fenêtre post-effort).
- Fenêtre post-effort (cardio + musculation) : si un **repas principal apportant au moins la dose du shaker (40 g par défaut) tombe dans les 30 min** après la fin de la séance (ou de la natation d'un enchaînement), il couvre la fenêtre → **pas de shaker**. Sinon shaker à la dose réglée (fin + 15 min ; dès la fin pour la séance du soir au Bureau et après une natation enchaînée). Une collation ne couvre pas la fenêtre.
- Fueling intra-effort (affiché dans le plan **et** estimé dans l'EA, mêmes règles) : uniquement **cardio > 60 min**, **cardio intense ≥ 45 min**, ou **vélo / HT d'un enchaînement vélo → natation**. Rien pour une séance facile ≤ 60 min, même un Jour Rouge.
- **Mini-tampon pré-séance** (entre deux repas) : séance cardio, de musculation ou de mouvement démarrant **≥ 3 h après la dernière prise** du jour (repas, collation, shaker ou pont, après décalages ; jamais pendant une séance précédente) → prise **40 min avant** (fenêtre 30–45 min) : musculation ou mouvement en **course / marche (`run_walk`, ou séance de course courte)** → **15 g de protéines seules** (Clear Whey / Skyr) ; **jamais avant une simple marche rapide (`fast_walk`, ou séance de marche)** ; cardio ou séance intense → **15 g de protéines + 1 compote sans sucre ajouté (≈ 15 g de glucides, +10 g en phase lutéale)**. Rien si la séance a lieu moins de 3 h après une prise (ex. mouvement après le déjeuner, séance de 18h00 après la collation), ni avant le petit-déjeuner (tampon anti-cortisol), ni pour le vélotaf. Un seul mini-tampon par jour (la première séance concernée). Protéines d'effort, compté dans l'EA une fois validé.

## Horaires des prises (modifiables dans Réglages)
| | Petit-déj | Déjeuner | Collation | Dîner |
|---|---|---|---|---|
| Bureau | 08h30 | 12h30 | 17h00 (pré-côte) | 19h30 |
| Télétravail | 07h30 | 12h30 | 16h30 | 19h30 |

Jour de Bureau : petit-déjeuner, déjeuner et collation en mode « boîte bureau ». Jours de Bureau par défaut : lundi → vendredi (Réglages), basculables jour par jour en 1 tap.

### Transport des jours de Bureau : Vélotaf / Voiture
- Indépendant du mode Bureau : transport par défaut pour chaque jour (Réglages ; défaut Vélotaf), basculable en 1 tap 🚲 / 🚗 (bande semaine et carte couleur du tableau de bord, bouton du brief Telegram de 06h15), seulement les jours de Bureau.
- **Vélotaf** : toutes les règles vélotaf (tampon 07h00 avant le vélotaf aller, goûter pré-côte, séance du soir → shaker aux vestiaires puis vélotaf retour et dîner à fin + 45 min).
- **Voiture** : aucun vélo n'est classé « vélotaf » ce jour-là (un HT court reste une séance) ; boîte bureau et déjeuner sans conjoint conservés ; pas de tampon lié au vélotaf aller (une vraie séance matinale garde le sien), pas de vélotaf retour ; après une séance du soir, règle standard de la fenêtre post-effort (dîner dans les 30 min → il couvre la fenêtre, sinon shaker 15 min après), sans décalage forcé du dîner.
- Brief de 06h15 et message de 18h00 (la veille) affichent le transport du jour (« Bureau 🏢 · 🚲 Vélotaf »).

### Collation avant une séance de fin de journée
- Jour de Bureau avec une séance démarrant entre **17h30 et 19h00** (ex. natation 18h00 le jeudi, départ du bureau 16h30) : collation avancée à **début − 2 h, au plus tard 16h00**, jamais avant **déjeuner + 2 h 30** (prise au bureau avant le départ, digérée avant l'eau). Ex. séance 18h00 → 16h00 ; 17h30 → 15h30. Si l'heure visée tombe dans une autre séance : 30 min avant celle-ci (toujours ≥ déjeuner + 2 h 30), sinon collation inchangée. La séance ainsi préparée ne reçoit pas de mini-tampon en plus. Le message de 18h00 la veille l'annonce.

### Bureau / Télétravail depuis l'agenda de l'Athlète (`ATHLETE_ICAL_URL`, facultatif)
- Flux iCal privé lu avec le même moteur que l'agenda du conjoint (récurrences, fuseaux), toutes les 30 min + au démarrage + bouton Synchro ; le lien secret n'apparaît jamais dans les messages ni les logs.
- En semaine, **Bureau est le mode par défaut** (Réglages) : l'Athlète n'écrit que ses jours de Télétravail / Congés et ses Déplacements.
- Mots-clés (Réglages, sans casse ni accents, mot entier) :
  - **Télétravail / Maison** (défaut : télétravail, teletravail, tt, wfh, congé, congés, conges, rtt, vacances) → journée en **Télétravail** (pas de vélotaf, pas de boîte bureau) ;
  - **Déplacement** (défaut : déplacement, déplacements, voyage) → journée en **Déplacement** (voir ci-dessous) ;
  - **Bureau** (défaut : bureau, présentiel, presentiel, site ; titre entier) → force la journée en **Bureau**.
- Reconnaissance : **Télétravail / Maison** = événement **journée entière** (y compris sur plusieurs jours, ex. vacances) dont le titre contient le mot-clé, ou événement minuté dont le **titre entier** est le mot-clé (« Télétravail » de 9h à 17h). **Bureau** = **titre entier uniquement**, même en journée entière (fail-safe allergie : « Bureau de vote », « Pas de bureau », « Fermeture du site », « Visite site client » ne retirent jamais le conjoint du déjeuner). « Point TT équipe » (minuté) est ignoré.
- Événements conservés sur 14 jours passés (EA et bilan du dimanche recalculent les jours clos avec le bon mode).
- Plusieurs types le même jour : **Télétravail l'emporte** (ex. « Bureau » + « Congé » → Télétravail : dans le doute, l'Athlète est à la maison, le verrou allergie du déjeuner reste actif), puis Déplacement, puis Bureau.

### Mode Déplacement
- Détecté dans l'agenda ou choisi à la main : la bascule 1 tap de la semaine passe **Bureau → Télétravail → Déplacement → Bureau**.
- Plan : pas de vélotaf ni de boîte bureau ; les prises restent affichées (cibles inchangées) mais sont **hors maison**. Encart « Mode Déplacement » sur le tableau de bord et dans le brief de 06h15 : kit nomade (Clear Whey + compotes) et règle des **3 Ancreurs** au restaurant (protéines d'abord, puis légumes, puis glucides).
- Menu : petit-déjeuner et collation **non planifiés** (Athlète hors maison) ; **déjeuner familial planifié les jours où les enfants déjeunent à la maison** (Réglages, ex. mercredi), sans part Athlète, verrou allergie selon la présence du conjoint (conflit sur ce déjeuner → **Conjoint prévenu tout de suite**, l'Athlète étant absente) ; sinon déjeuner non planifié (un plat déjà choisi avant la bascule est ignoré partout : tableau de bord, Telegram, alertes, courses, batch) ; le **dîner familial reste planifié** à la maison, **verrou allergie actif** (le conjoint dîne avec les enfants, sauf absence dans son agenda).
- Courses et batch : la part Athlète (supplément athlète, féculents Lego, repas Athlète pour le rendement) des repas hors maison est retirée ; la part famille du dîner suit les présents (conjoint + enfants).
- Notification de 18h00 la veille d'un déplacement : « préparer le kit nomade » à la place de la boîte bureau.
- Bascule Déplacement après la carte de 17h30 : le Conjoint reçoit la carte à jour (« pas d'assiette Athlète »).
- **Priorité stricte** : bascule manuelle 1 tap > agenda (dernière synchro réussie depuis moins de 6 h) > jours par défaut des Réglages. Sans `ATHLETE_ICAL_URL`, on retombe sur les jours par défaut + la bascule manuelle ; le lien retiré efface les événements enregistrés. **Agenda configuré mais en échec / périmé** : le jour par défaut sert au plan (vélotaf, boîte bureau), mais un Bureau ainsi présumé **n'applique pas** « déjeuner sans conjoint » (dans le doute, verrou allergie actif).
- La présence des **enfants** au déjeuner ne dépend pas du statut Bureau / Télétravail (voir « Foyer »).

## Synchro intervals.icu
- Toutes les 30 min (`node-cron`, Europe/Paris) + au démarrage + bouton « Synchro » (1 / min max). Fenêtre J-8 → J+14 ; activités et wellness jusqu'à aujourd'hui.
- Déduplication : `paired_event_id` d'intervals.icu d'abord, sinon appariement 1-1 même jour + discipline compatible, à l'heure la plus proche (event sans heure : à la durée la plus proche). Un vélotaf (flag `commute` ou titre) n'est jamais apparié à une séance planifiée. Events lus dès J-9 pour garder l'appariement d'une activité passée minuit. L'activité écrase les mesures (heure, durée, TSS réel) ; le titre planifié est conservé (mots-clés d'intensité). Un event Brick peut être réalisé en vélo ou en course.
- Les choix locaux (zap, moment Matin/Midi/Soir) restent attachés à la ligne ; une activité réalisée annule un zap ; une séance déplacée à un autre jour perd son zap (le moment est conservé) ; un event supprimé dans intervals.icu supprime la ligne et ses choix.
- `INTERVALS_BASE_URL` (tests locaux uniquement) : https obligatoire hors localhost, la clé API y étant envoyée.
- Activités importées de Strava : non exposées par l'API intervals.icu → ignorées (privilégier la synchro Garmin directe).

## Profils
- Athlète : toutes les actions (zap, moment, Bureau/Télétravail, validation repas, mouvement, réglages).
- Conjoint : lecture seule (aucun bouton d'action ; les Server Actions vérifient le rôle côté serveur).

## Mouvement quotidien
- Séance CAP/Brick le jour même → **couvert**.
- Sinon Marche rapide GLUT4 si : CAP/Brick **réalisée** la veille (ou prévue, si la veille est encore dans le futur), VFC < moyenne 7 j − 1 écart-type (ignorée si absente ou < 4 points), ou raideur signalée.
- Sinon Course/Marche ≤ 140 bpm. Validation auto : activité Run/Walk/Brick réalisée ≥ 12 min (une séance « couvrante » seulement planifiée reste en attente).

## Recettes (`src/domain/recipe.schema.ts`)
- Bloquant : allergie œufs — voir « Présence du conjoint et allergie œufs » (deux statuts seulement, aucune exception de cuisson). Exclusions alimentaires (liste étendue : tous poissons, gigot, falafels, coco…), dîner avec crudités ⇒ remplacement cuit (jamais épinards / endives), `office_friendly` ⇒ petit-déjeuner, déjeuner ou collation.
- Avertissements (`lintRecipe`) : protéines hors cible, leucine < 3 g, épinards / endives avec cuisson, dîner batch sans conservation.
- Phase de batch-cooking déduite de l'appareil. Four Samsung **Dual Cook** (2 cavités simultanées) ; 1 exemplaire de chaque autre appareil. Féculents Lego de la semaine batch-cookés en phase 2.

## Recettes, menu, courses, batch-cooking (jalon 3)
- **CRUD + import JSON** : même schéma Zod que `seed_recipes.json` (alias français acceptés, messages en français). Écran d'import : **choisir le fichier** (iPhone : app Fichiers / iCloud ; Mac : glisser-déposer) ou coller son contenu → **aperçu vérifié sur le serveur, sans rien écrire** : statut de chaque recette (nouvelle / déjà présente / remplacée / erreur), erreurs rattachées au **titre** de la recette avec des chemins lisibles (« macros › protéines (g) »), identifiants dupliqués signalés, catalogue par repas après import comparé au minimum conseillé (4 petits-déjeuners, 7 déjeuners, 3 collations, 7 dîners). Import en une transaction, l'aperçu étant recalculé côté serveur ; si des recettes sont en erreur, l'import n'a lieu que sur choix explicite « Importer les N valides (ignorer X en erreur) ». Slug existant ignoré, ou remplacé avec l'option dédiée. BOM et virgule finale tolérés ; JSON invalide → message avec numéro de ligne approximatif. Réservé au profil Athlète ; 2 Mo max. Export JSON réimportable à l'identique.
- **Menu** (bouton chaque vendredi → S+1 ; semaine en cours du lundi au jeudi) : pour chaque créneau, contraintes dures = créneau, couleur du créneau (dîner = couleur anticipée J-1), boîte bureau un jour de Bureau (petit-déj, déjeuner, collation), jamais de fiche SOS. Préférences dans l'ordre : pas servi à moins de 14 j (avant comme après dans le planning), alternance des familles de protéines avec les repas principaux voisins, moins récemment servi, puis départage par hash (déterministe). **Répétitions (contraintes dures, jamais relâchées)** : une recette sert au plus **une préparation par semaine** (lundi → dimanche), soit `yield_athlete_meals` repas au maximum (ex. muffins, rendement 4 : 4 collations), et **jamais deux fois le même jour**. Au déjeuner / dîner, **une seule cuisson** : un dîner au plus, les autres repas étant des **déjeuners de restes** dans les `rendement − 1` jours qui suivent (filet mignon, rendement 2 : dîner J + boîte du déjeuner J+1) ; sans dîner, une série de déjeuners (boîtes). Le reste du dîner de la veille est proposé en priorité pour le déjeuner, sans badge de répétition ni d'alternance. Les créneaux les plus contraints (boîte bureau, repas partagés) sont remplis en premier, les dîners avant les déjeuners. Un menu enregistré avant ces règles est signalé (« Trop répété », invitation à régénérer) ; « Changer » sans alternative le dit. Si le catalogue ne suffit pas, on relâche seulement l'anti-répétition 14 j (entre semaines) puis l'alternance (badge visible) ; au-delà, le créneau **reste vide** et un bandeau « Catalogue trop petit » indique le nombre de repas sans recette et de recettes par type de prise, avec les liens « Importer (JSON) » et « Ajouter une recette ». Jamais la couleur, le bureau ni l'allergie ne sont relâchés. « Changer » = candidat suivant du classement, circulaire ; les badges de toute la semaine sont recalculés. Un plat devenu incompatible (séances / Bureau modifiés) est signalé. Régénérer la semaine en cours garde les jours passés. Supprimer une recette la retire des menus.
- **Courses et batch recalculés à chaque affichage** depuis le menu et les plans du jour actuels (une synchro qui fait passer un jour en Rouge met à jour les féculents) ; seules les cases cochées sont mémorisées.
- **Courses** : quantités d'une recette = pour une préparation (part famille et supplément athlète) ; une préparation couvre `yield_athlete_meals` repas athlète (préparations = ⌈repas / yield⌉) ; quantités famille + athlète additionnées par nom normalisé + unité ; féculents Lego athlète ajoutés en cru (pesées cuites de la semaine ÷ rendement : riz 2,5, pâtes 2,3, quinoa 2,7, lentilles 2,5, semoule 2,5, pommes de terre / patate douce 1) ; arrondi au-dessus par 10 g / 10 ml / pièce ; groupes dans l'ordre Ferme de Collonges → Grand Frais → Picard → GMS ; fonds de placard masqués par défaut ; cases cochées conservées après « Changer ».
- **Batch-cooking** (ordonnancement revu : voir « Batch-cooking tenu en 2 h » plus bas, qui prime) : phases T+0 / T+20 / T+50 / T+75 déduites de l'appareil, tri par cuisson autonome décroissante ; four Samsung Dual Cook = 2 cavités, 1 exemplaire des autres appareils (Monsieur Cuisine : bol et Varoma séparés) ; féculents de la semaine en phase 2 ; assemblage + pesée + sous vide de chaque plat après la fin de ses cuissons (décalé pour les cuissons longues) ; ateliers enfants mis en avant.
- **EA** : (apport des prises validées − dépense des activités réalisées, vélotaf compris) ÷ masse maigre (50,4 kg, réglable). Apport = macros de la recette **figées au moment de la validation** (4/4/9) + féculents Lego (kcal/100 g cuits), ±20 % pour Portion +/− ; « Hors-plan » = forfait du créneau ; prise sans recette = forfait + féculents pesés. Tampon et shaker validés = leurs protéines + glucides figés (4 kcal/g).
- **Fueling intra-effort estimé dans l'EA** (automatique, marqué « estimé », sans confirmation) : **40 g/h** (bas de la fourchette, hypothèse prudente) × durée, uniquement pour les séances cardio **réalisées** où un fueling est prévu : cardio > 60 min, cardio intense ≥ 45 min, ou vélo / HT d'un enchaînement vélo → natation. **0 g/h** sur la musculation, le vélotaf, le mouvement quotidien et les séances faciles ≤ 60 min, ainsi que sur une séance zappée ou seulement planifiée. Enchaînement vélo → natation dont le **pont liquide est validé** : le pont est compté, pas le fueling estimé (pas de double comptage). Jour pris en compte si ≥ 3 prises validées ; moyenne 7 jours clos (< 30 basse, 30–45 modérée, ≥ 45 optimale), comparée aux 7 jours précédents ; « pas assez de jours validés » sous 3 jours.
- **Carte Conjoint** (tableau de bord, puis Telegram ; profil Conjoint 100 % en lecture seule) : 1. plat + réchauffage, 2. assiette Athlète (protéines, féculent de la recette en grammes cuits, légumes cuits de la recette si J-1, pauvre en graisses), 3. demain matin (plats congelés à sortir ce soir).

## Bot Telegram (jalon 4)
- **grammY en long-polling** (aucune URL publique, pas d'exception Cloudflare Access), démarré avec le serveur et **relancé automatiquement** toutes les 60 s en cas d'erreur (409 : autre processus sur le même token → utiliser un autre bot en développement ; 401 : token invalide). Messages en HTML échappé, **découpés au-delà de 4000 caractères**, envoi limité à 10 s. Les boutons tapés pendant une coupure du serveur sont ignorés (un zap rejoué des heures plus tard fausserait la règle des 19h00).
- **Sécurité** : seules les conversations privées `TELEGRAM_ATHLETE_CHAT_ID` et `TELEGRAM_CONJOINT_CHAT_ID` sont servies (identifiants positifs ; groupes refusés) ; tout autre chat est ignoré silencieusement (identifiant écrit dans les logs au plus une fois par heure). Les boutons d'action sont réservés à l'Athlète et portent la date du message : un **bouton d'un jour précédent est refusé** (« Bouton périmé »).
- **Rappel mouvement** : 30 min avant le créneau ; créneau **Matin un jour de Bureau : rappel à 06h30**, mouvement 06h40 avant le départ en vélotaf (tampon 06h25) ; créneau **Avant déjeuner** : rappel 45 min avant le déjeuner (course vers 12h15).
- **Notifications** (heures réglables dans Réglages) : Athlète 06h15 (brief : couleur, séances, prises avec plats, fueling, sac bureau, mouvement + boutons « Passer en Télétravail » / « Zapper une séance »), rappel mouvement 30 min avant le créneau choisi s'il n'est ni fait ni couvert (boutons Fait / Zappé), Conjoint 17h30 (carte en 3 blocs), Athlète 18h00 (demain, dîner de ce soir, à préparer : décongélation, boîte bureau, tampon).
- **Envoi unique et rattrapage** : vérification chaque minute (un seul passage à la fois) ; chaque notification est envoyée une fois par jour (`notifications_sent`), réessayée si l'envoi échoue, et **rattrapée après une coupure seulement si elle a moins de 2 h de retard**. Le rappel mouvement n'est jamais envoyé après le début du créneau, et il est renvoyé si le créneau change.
- **Zapper** : séances prévues aujourd'hui ou demain matin (avant 10h00) ; une seule → zappée directement ; plusieurs → sous-menu avec le titre de chaque séance (+ Annuler). Une séance déjà zappée ne peut pas l'être une seconde fois (l'heure du zap ne bouge jamais). Après un zap **ou son annulation** (web ou Telegram) : récapitulatif Athlète (aujourd'hui / demain : couleur, féculents, tampon / shaker / fueling, J-1, dîner de ce soir) ; **alerte Conjoint quand le dîner de ce soir diffère de la dernière version qui lui a été envoyée** (rien avant la carte de 17h30).
- **Commandes** : `/today` (brief Athlète), `/conjoint` (carte du dîner, deux rôles), `/sos` (3 fiches secours), `/aide`.

## Budget lipidique — « Marge Huile Crue » (jalon 5)
- **Menu** : créneau « lipides allégés » (avant grosse séance en Jour Rouge, dîner J-1) → uniquement des recettes ≤ 12 g de lipides (contrainte dure). Au plus **un repas dense (> 14 g) par jour** et **75 g maximum** pour les plats du jour : contrainte prioritaire (avant l'anti-répétition et l'alternance), badge « ⚠ Surplus lipides » si inévitable ou si un « Changer » la dépasse.
- **Marge** (seulement si déjeuner ET dîner sont planifiés) = 70 g − lipides des plats planifiés du jour (part athlète) : ≥ 10 g → « Marge bons lipides : +X g → ajouter ~N c. à s. d'huile crue (colza/olive) » (1 c. à s. = 10 g, arrondi à la demi-cuillère inférieure), répartie sur les déjeuner/dîner **non allégés** (les deux allégés → « Repas allégés aujourd'hui → pas d'huile ajoutée ») ; 0–9 g (ou 70–75 g) → « Quota lipides atteint via les plats → pas d'huile ajoutée » ; > 75 g → alerte « Surplus lipides (+X g) ». Affichée sur le tableau de bord, le brief Telegram de 06h15 et la carte Conjoint.

## Présence du conjoint et allergie œufs (jalon 5)
- **Présence par créneau** : petit-déjeuner et collation → seule ; déjeuner → seule un jour de Bureau, sinon agenda puis réglage (**télétravail semaine : ensemble** — fail-safe, un conjoint en postes est souvent à la maison le midi ; week-end : ensemble) ; dîner → ensemble, sauf absence dans l'agenda.
- **Horaires postés du conjoint** (agenda) : un libellé de poste n'est reconnu que s'il forme **tout le titre** (préfixe facultatif « poste », « équipe », « shift » ; suffixe facultatif d'horaires seulement : « Équipe après-midi 13h-21h », « Nuit 21h-05h ») et ne vaut que pour **le jour où il commence**. « Dentiste ce matin », « Après-midi piscine », « Réunion atelier » ne sont pas des postes. Un poste n'émet un signal que là où il change quelque chose :

| Libellé | Déjeuner | Dîner |
|---|---|---|
| après-midi / apres-midi | absent | absent |
| matin, atelier | présent si l'Athlète est en Télétravail ou en week-end (au Bureau : la règle Bureau s'applique) | — (défaut / mots-clés) |
| nuit | présent si Télétravail ou week-end | absent |
| formation | absent | — |

- **Ordre de priorité par créneau** : bascule manuelle > Athlète au Bureau (déjeuner) > signaux de l'agenda à jour (postes + mots-clés d'absence ; **dès qu'un signal dit « présent », le conjoint est présent** ; absent seulement si un signal dit absent et aucun présent) > valeurs par défaut. Ex. « Nuit » + « Resto » le midi en télétravail → présent ; « Matin » + « Soirée foot » → absent au dîner. **Bascule manuelle 1 tap** (tableau de bord + menu), prioritaire, avec retour « Auto ».
- **Agenda** : flux iCal privé `PARTNER_ICAL_URL` (Google Agenda, sans OAuth), toutes les 30 min + bouton Synchro ; récurrences DAILY/WEEKLY (BYDAY, INTERVAL, COUNT, UNTIL, EXDATE, occurrences modifiées / annulées), fuseaux convertis en heure de Paris. Un événement (journée entière, ou chevauchant 11h30–14h30 / 18h30–22h00) dont le titre contient un **mot-clé d'absence** (Réglages ; défaut : bureau, déplacement, voyage, absent, soirée, resto, extérieur ; sans casse ni accents, mot entier) rend le conjoint absent à ce repas. Le lien secret n'apparaît jamais dans les messages. **Dans le doute, il est présent** (verrou allergie actif) : « bureau » ne vaut qu'au déjeuner ; un titre « à la maison » / « chez nous » / « annulé » n'est jamais une absence ; un événement de moins de 30 min (rappel) est ignoré ; un agenda dont la dernière synchro a échoué ou date de plus de 6 h n'est plus pris en compte (et il est effacé si `PARTNER_ICAL_URL` est retiré). Les rappels (VALARM) sont ignorés ; récurrences quotidiennes avec BYDAY (jours ouvrés) prises en compte.
- **Allergie du conjoint : aucun plat contenant des œufs, quelle que soit la cuisson, sauf des exceptions médicalement tolérées** (œuf dilué dans une pâte ou coagulé à haute température) : **crêpes, pancakes, œufs durs et tous types de gâteaux** (gâteau, cake, génoise, madeleines, financiers, brownies, quatre-quarts, moelleux / fondant au chocolat, cannelés). Plus d'exception « cuit à cœur au four » : quiches, clafoutis, muffins aux œufs ne sont pas partageables. `egg_status` n'a que deux valeurs : `"aucun"` = « **Partageable (sans œuf ou crêpes / pancakes / œufs durs / gâteaux)** », autorisé sur tous les repas, et `"athlete_seule"` = « **Sans conjoint (autres plats avec œufs)** », interdit sur tout repas où le conjoint est présent. Validateur : une recette dont les œufs n'apparaissent QUE dans un contexte crêpe(s), pancake(s), œuf(s) dur(s) ou gâteau(x) peut être « Partageable » ; le moindre autre terme (quiche, clafoutis, muffins, omelette, mollet, mayo, crème anglaise / pâtissière…) ou des œufs hors de ce contexte imposent « Sans conjoint ». Les œufs sont autorisés dans toutes les parts (famille / enfants) d'une recette « Sans conjoint ». Un ancien statut `cuit_a_coeur_four` (import d'un vieux JSON, base existante — migration 0003) est converti en `athlete_seule`.
- **Détection des œufs** (bloquante) dans le titre, les étapes, les instructions Lego, le remplacement J-1, le réchauffage, l'atelier enfants, les tâches secondaires et les ingrédients — texte normalisé (accents, ligatures, caractères invisibles, « _ » / « - »), détecté même collé à un chiffre (« 2oeufs ») : œufs (sauf contexte crêpes / pancakes / œufs durs / gâteaux), œufs mollets / pochés / brouillés / au plat / cocotte / coque, blancs en neige, mimosa, albumine, ovoproduits ; mayo, aïoli, carbonara, rémoulade, gribiche, César, sabayon, lemon curd ; pâte(s) fraîche(s), tagliatelles fraîches, raviolis, gnocchis, spaetzle, lasagnes, nouilles ; panure, escalope panée / milanaise, cordon bleu, nuggets, tempura, beignets, nems, wontons, pad thaï, quenelles, croque-madame, farce, dorure ; quiche, clafoutis, flan, gaufres, pain perdu, brioche, viennoiseries, muffins, cookies, sablés, pâte sablée / à tarte, galette des rois / complète / de sarrasin, biscuits cuillère, boudoirs, crème brûlée, île flottante, choux, éclairs, macarons, cannelés… → statut « Sans conjoint » obligatoire. Dans le doute, le plat est considéré comme contenant des œufs. Volontairement non détectés (sans œuf en général) : « tortilla » de blé seule, « galettes de riz », « choux de Bruxelles », « poireaux fondants ».
- **Présence inconnue = présent** : si le générateur ne reçoit pas l'information de présence, le conjoint est supposé présent au déjeuner et au dîner (verrou actif).
- **Verrou du menu et de « Changer »** : repas partagé → jamais de recette « contient des œufs » (contrainte dure, même si c'est la seule recette compatible : le créneau reste vide). Si l'agenda ou une bascule rend partagé un repas déjà planifié avec un plat « contient des œufs » : **bandeau rouge** (tableau de bord, menu, carte Conjoint) avec bouton « Changer le plat », **alerte Telegram à l'Athlète dès que le conflit apparaît** (à toute heure, bouton « Changer le plat ») et **au Conjoint si la carte de 17h30 est déjà partie** (avant, la carte porte le bandeau) — une fois par conflit et par destinataire, à nouveau s'il réapparaît après avoir été résolu.
- **Profil Conjoint 100 % en lecture seule** : si son dîner est un plat « contient des œufs » parce qu'il est noté absent, sa carte (web et Telegram) l'indique seulement (« ne pas en manger »), sans bouton ; les bascules de présence sont faites par l'Athlète.
- Plats « contient des œufs » signalés 🥚 aussi sur les fiches SOS (web, `/sos`) et dans le plan de batch-cooking.

## Protocole périménopause et récupération (Lot 1)

### Garde-fou récupération — « Vert entretien »
- Signaux du jour (wellness intervals.icu, issu de Garmin) ; un signal absent ne compte pas :
  - **sommeil** dégradé : durée < 6 h, ou score de sommeil < 60 quand il existe ;
  - **VFC** dégradée : VFC du jour < moyenne 7 j − 1 écart-type (≥ 4 points) ;
  - **FC au repos** dégradée : ≥ moyenne des 7 jours précédents + 5 bpm (≥ 4 points).
- **2 signaux dégradés sur 3** → un **Jour Vert** devient « Vert entretien » : la couleur reste Vert (menu, J-1 et courses inchangés), badge sur la carte couleur, et le **dîner encore au niveau Vert passe à 140 g de féculents cuits** (130–150 g, au lieu de 90 g ; jamais un dîner déjà monté en Jaune par le J-1). La fourchette de glucides d'assiette du jour est décalée d'autant (+14 g). Note : caféine avant 14h, coucher tôt.
- Calculé **le jour même** seulement (wellness du matin). Jamais sur un Jour Jaune ou Rouge.
- Le bonus n'entre **pas dans la liste de courses** ni dans l'empreinte du dîner (pas d'alerte Conjoint dédiée), mais la **carte Conjoint** (tableau de bord, Telegram 17h30) affiche bien les **140 g** quand la garde s'est déclenchée.

### Phase lutéale
- Source : `menstrualPhase` (réelle) puis `menstrualPhasePredicted` du wellness intervals.icu (toute valeur contenant « LUTEAL »). Avec un stérilet hormonal, la donnée manque en général : champ absent, vide ou invalide → **Auto = inactif**, sans erreur.
- Bascule **Auto / Forcer actif / Forcer inactif** dans Réglages (section Cycle), persistante et prioritaire sur intervals.icu ; « Forcer actif » revient seul à **Auto après 14 jours**. Le tableau de bord n'affiche qu'un badge « Phase lutéale ».
- Effet, uniquement les jours avec une séance cardio ou de musculation (hors vélotaf et mouvement) :
  - tampon : **+10 g de glucides** (15 g de protéines + 10 g, ou 15 g + 40 g avant le cardio) ;
  - shaker : **+5 g de protéines seulement si la dose réglée est < 40 g, plafond 40 g** ;
  - fueling : sodium **700–1 000 mg/L** (au lieu de 500–750) ;
  - rappel « +500 ml d'eau et électrolytes ».
- **Non-cumul** avec le garde-fou : le garde-fou ne touche que le dîner, la phase lutéale que les prises autour de l'effort. Plafonds : dîner Vert ≤ 140 g, shaker ≤ 40 g, tampon ≤ 15 g de protéines et 40 g de glucides ; la couleur du jour ne change jamais.

## Foyer, bilan du jour, choix d'un plat, bilan du dimanche (Lot 1)
- **Quantités selon les présents** : Réglages « Foyer » — 2 adultes, 2 enfants, **part enfant 0,8**, jours où les enfants déjeunent à la maison (défaut mercredi, samedi, dimanche ; **indépendants** du statut Bureau / Télétravail de l'Athlète). Poids d'une occurrence : Athlète 1 (toujours) + conjoint 1 s'il est présent + enfants n × 0,8 (dîner, et déjeuner les jours réglés) ; petit-déjeuner et collation = Athlète seule. Part famille d'une recette sur la semaine = quantité de base × Σ (poids des occurrences) ÷ (foyer complet + `yield_athlete_meals` − 1), foyer complet = 2 + 2 × 0,8 = 3,6 : une préparation nourrit le foyer complet une fois **et** couvre les autres repas Athlète prévus par son rendement (ex. dîner en famille + boîte bureau du lendemain = 1 préparation, comme avant). Petit-déjeuner et collation (Athlète seule) : chaque occurrence compte 1 ÷ `yield` (ex. muffins : 4 collations = 1 fournée). Avec tout le monde présent, les quantités sont donc identiques à l'historique ; elles baissent quand le conjoint ou les enfants sont absents (ex. dîner sans conjoint + boîte bureau : 3,6 ÷ 4,6 ≈ 0,78). Supplément athlète et féculents Lego inchangés (pas de double comptage) ; arrondi d'achat conservé.
- **Bilan du jour** (fusionné avec la carte Marge Huile Crue) : protéines des plats face à 145–160 g + protéines d'effort à part ; glucides des recettes + féculents Lego (× 0,28) face à la cible d'assiette ; lipides = marge huile. Affiché seulement si les 4 prises principales sont planifiées (sinon « menu incomplet (n/4) »).
- **Batch-cooking** : chaque plat affiche les **quantités d'ingrédients à cuire** = celles de la liste de courses (part famille × facteur foyer + supplément athlète × préparations Athlète).
- **Notification de 18h00 — « À préparer pour demain »** : boîte bureau (plat + grammage de féculents Lego selon la couleur de demain, à peser et mettre en boîte), plats congelés à sortir ce soir, tampon anti-cortisol (contenu exact) si séance avant le petit-déjeuner, mini-tampon pré-séance, shaker et fueling à mettre dans le sac, ou kit nomade en cas de déplacement.
- **Choisir un plat précis** : toucher le nom du plat (Menu) ouvre la liste des candidats compatibles (mêmes contraintes dures que le générateur, classés comme pour « Changer »). Le choix est revalidé côté serveur et marqué manuel ; la régénération revalide chaque choix manuel et **abandonne** celui devenu incompatible (le verrou allergie ne s'ouvre jamais). Réservé à l'Athlète.
- **Bilan du dimanche** (Telegram, défaut dimanche 14h30, réglable, rattrapage ≤ 2 h, envoi unique) sur les jours clos lundi → samedi : jours où les protéines des plats validés atteignent 145 g, jours avec fenêtre post-effort tenue, mouvement fait (n/6), EA (statut, tendance), séances zappées, rappel « menu S+1 généré ? ».

## Confort quotidien (PR #4)

### Plats complets hors-Lego (`starch_included`)
- Champ recette `starch_included` (booléen, défaut `false`), réservé aux recettes de déjeuner / dîner ; le plafond ne compte que ces créneaux. À `true`, un déjeuner / dîner peut n'avoir **aucun féculent Lego** (`lego.starch_options: []`) : pizza familiale au Skyr, burritos, galettes de sarrasin, wraps… Ses glucides sont dans les macros de la recette.
- Affichage (tableau de bord, brief 06h15, carte Conjoint, boîte bureau de 18h00) : « **Plat complet (féculent inclus)** » + `lego.instructions`, jamais de pesée « Féculents cuits : 90 / 160 / 220 g » (ni le bonus « Vert entretien »).
- Courses / batch : aucun féculent Lego cru pour ce créneau ; EA et bilan du jour : aucun glucide Lego ajouté (la validation fige `starch: null`).
- Menu : **au plus 2 créneaux « plat complet » par semaine** (contrainte dure, jamais relâchée) — génération, « Changer », « Choisir » (liste et revalidation serveur) et régénération (un choix manuel au-delà du plafond est abandonné).

### Équivalence pain
- Sous la pesée de féculents cuits (plat non complet), une ligne discrète « pour saucer » (tableau de bord et carte Conjoint) :
  - Vert 90 g : « ou 50 g féculents + 25 g pain (ou 50 g pain seul) » ;
  - Jaune 160 g : « ou 100 g féculents + 35 g pain (ou 90 g pain seul) » ;
  - Rouge 220 g : « ou 140 g féculents + 45 g pain (ou 120 g pain seul) ».
- Autres grammages (ex. dîner « Vert entretien » 140 g) : même base glucidique (féculents cuits 0,28 g/g, pain 0,5 g/g) → pain seul = grammage × 0,56, mélange = ~60 % de féculents + pain pour le reste, arrondis à 5 / 10 g.

### Liste de courses : « Déjà à la maison » et export
- Chaque article a deux états indépendants : **🏠 Déjà à la maison** (frigo / placard, grisé et rangé en bas de son enseigne) et **☐ Dans le chariot**. Mémorisés avec la semaine (JSON, sans migration), conservés après « Changer ».
- Export des **seuls articles restant à acheter** : hors fonds de placard (masqués), hors « Déjà à la maison », hors « Dans le chariot ». Une ligne par article, préfixée par l'enseigne : `[Grand Frais] haricots verts — 600 g` (directement utilisable par un Raccourci Apple « Rappels », une ligne = un rappel).
  - **Copier la liste** (presse-papiers, profils Athlète et Conjoint).
  - **Envoyer sur Telegram** (Athlète, ou au Conjoint au choix ; Athlète seulement).
  - **Envoyer vers Todoist** (facultatif, `TODOIST_API_TOKEN` + `TODOIST_PROJECT_ID` dans `.env`, bouton visible seulement si configuré ; une tâche par article, avec un identifiant de requête stable par semaine et par article pour qu'un renvoi ne crée pas de doublons ; Athlète seulement ; le jeton n'apparaît jamais dans les messages ni les logs).

## Connexions (PR #5)
- **Réglages → Connexions** : intervals.icu (clé API, identifiant athlète), liens secrets iCal (Athlète, conjoint), Telegram (jeton du bot, `chat_id` Athlète et Conjoint), Todoist (jeton, projet). On colle la valeur ; **champ vide = inchangé** ; « Effacer » rend la main à `.env` (ou désactive la connexion).
- **Priorité** : valeur saisie dans l'interface > `.env`. Une installation configurée par `.env` continue de fonctionner sans rien toucher.
- **Stockage** : table `connections`, valeur chiffrée en **AES-256-GCM** (clé dérivée de `SESSION_SECRET` par scrypt, nom de la connexion authentifié). Jamais réaffichée, jamais dans les messages ni les logs : l'interface ne montre qu'un état (« Configuré ici / dans .env / Non configuré ») et un aperçu non sensible (4 derniers caractères, ou nom d'hôte pour un lien iCal). Si `SESSION_SECRET` change, les valeurs deviennent illisibles : elles sont ignorées (retour à `.env`) et signalées « à ressaisir ».
- **Validation** avant écriture (tout ou rien) : jeton Telegram au format BotFather, `chat_id` positif (conversation privée), lien iCal en https (webcal converti) et jamais une adresse locale ou privée (à la saisie, puis à chaque téléchargement : nom résolu, chaque adresse vérifiée, redirections suivies à la main et revérifiées, 3 au plus), formats intervals.icu / Todoist. Le message d'erreur ne répète jamais la valeur.
- **Accès** : section ouverte aux **deux profils** (Athlète et Conjoint) — décision de la product owner. Le reste de l'application garde le profil Conjoint en lecture seule.
- **Redémarrage à chaud** : après un enregistrement, synchro intervals.icu, agendas et bot Telegram redémarrent seuls (pas de `docker compose up`). Les redémarrages sont mis en file (jamais deux bots sur le même jeton) et l'arrêt du bot est borné à 5 s. Un lien iCal effacé efface aussi ses événements.
- **Trouver son `chat_id`** : le bot démarre dès que le jeton est saisi (y compris un jeton de `.env` sans `chat_id`) ; il **ignore toujours en silence** toute conversation non autorisée, mais retient la dernière conversation privée vue (identifiant, prénom / pseudo, heure) et la propose dans Réglages **pendant 15 minutes**, avec l'avertissement de ne la coller que si c'est bien la sienne ; elle est oubliée à chaque redémarrage des tâches. Les notifications ne partent qu'une fois le `chat_id` Athlète enregistré.

## Installation sans fichier (PR #6)
- **Aucun `.env` à écrire.** Toutes les variables d'environnement sont facultatives ; `docker compose up -d` suffit.
- **Clé secrète** : générée au premier démarrage (48 octets aléatoires) dans `data/fuelme.key` (lisible par le seul propriétaire), à côté de la base mais **hors de la base**. Elle signe les sessions, chiffre les connexions et sert de poivre aux PIN. À sauvegarder avec `fuelme.db`. `SESSION_SECRET` dans l'environnement reste prioritaire s'il existe.
- **PIN** : choisis sur la **page d'installation** (première visite), puis modifiables dans Réglages → Sécurité (profil Athlète, PIN Athlète actuel exigé, limite d'essais). Stockés **hachés** (scrypt, sel par PIN, clé secrète en poivre) dans `auth_pins`, jamais en clair ; 6 à 12 chiffres ; deux profils n'ont jamais le même PIN. Changer un PIN déconnecte les sessions de ce profil. Le PIN Conjoint est facultatif.
- **Page d'installation** : ouverte uniquement tant qu'aucun PIN Athlète n'existe (ni sur le site, ni dans l'environnement) ; pendant ce temps toute autre page y redirige et l'API répond 503. Ensuite elle est fermée définitivement. **Premier arrivé, premier servi** : à faire dès la mise en ligne (limite d'essais appliquée).
- **Reprise d'un ancien `.env`** : au démarrage, clé secrète (→ `fuelme.key`), PIN (→ hachés) et connexions (→ chiffrées) sont repris une fois dans l'application ; rien de ce qui a été saisi sur le site n'est écrasé. Le fichier peut ensuite être supprimé.
- **Réglages → Général** : fuseau horaire (nom IANA validé, défaut Europe/Paris), prioritaire sur `APP_TIMEZONE` ; les tâches planifiées redémarrent si on le change.
- **Cookie « Secure »** : toujours en production (les navigateurs l'acceptent aussi sur `http://localhost`) ; en développement, selon `X-Forwarded-Proto` ; `COOKIE_SECURE` force la valeur.
- **Clé secrète perdue ou abîmée** : un `fuelme.key` vide ou trop court arrête le démarrage avec un message clair (jamais de signature avec une clé faible). Si le fichier manque alors que la base contient déjà des PIN ou des connexions (base restaurée seule), une nouvelle clé est créée, rien n'est rouvert automatiquement, l'erreur est écrite dans les logs et affichée sur la page de connexion. Remède : restaurer `fuelme.key`, ou vider la table `auth_pins` pour rouvrir la page d'installation (les connexions sont alors à ressaisir).
- **Mise à jour d'une installation `.env`** : la reprise des PIN déconnecte une fois tous les appareils (reconnexion avec le même PIN).
- **Accueil après installation** : Réglages affiche les 3 étapes — brancher les connexions, importer les recettes (JSON validé par Zod), vérifier les réglages.
- Restent des variables d'environnement (cas avancés) : `AUTH_MODE=cloudflare` et ses paramètres, `DATABASE_PATH`, URL d'API de test.

## Menu varié, catalogue de départ, import (PR #7)
- **Une préparation par plat et par semaine** : un plat de déjeuner / dîner est cuisiné une fois (dîner, puis boîte(s) du lendemain selon `yield_athlete_meals`), jamais deux fois le même jour. Créneaux les plus contraints remplis d'abord, dîners avant déjeuners. Un créneau sans candidat reste **vide et signalé** (bandeau « N repas sans recette », compte par repas) plutôt que rempli par une répétition. Menus antérieurs trop répétés : badge « Trop répété ».
- **Petits-déjeuners et collations** : maximum hebdomadaire par recette = `weekly_max` (champ facultatif, 1–7, alias `max_par_semaine`), sinon max(`yield_athlete_meals`, 3).
- **Cible de glucides du jour** : la cible d'assiette est répartie par créneau (petit-déjeuner 45 %, collation 25 %, déjeuner et dîner 15 % chacun, hors féculents Lego déjà comptés) ; à critères égaux, le générateur préfère la recette dont les glucides approchent le mieux la part du créneau (paliers de 15 g). Critère de classement, jamais une contrainte dure.
- **Catalogue de départ** (`seed_recipes.json`, 40 recettes depuis « Batch-cooking tenu en 2 h » : 24 plats dont 3 plats complets, 7 petits-déjeuners, 6 collations, 3 fiches SOS ; moules et crevettes **conservées**, décision de l'Athlète) : macros **calculées** depuis une table de composition (`scripts/generate-seed-catalog.py`), plats à 38–40 g de protéines et ≤ 12 g de lipides, aucun poisson (deux recettes aux fruits de mer — moules, crevettes — à supprimer si non souhaitées). Chargé si la table est vide ; sinon carte « Catalogue de départ » dans Recettes → Importer (ajoute seulement les recettes manquantes). Les tests utilisent `src/test-fixtures/seed-minimal.json`.
- **Écran d'import** : fichier (ou collage) → aperçu vérifié côté serveur, recette par recette (nouvelle / remplacée / déjà présente / erreur), sans rien écrire → import de **ce qui a été vérifié** ; « recettes valides seulement » sur choix explicite. 2 Mo max.

## Retours de la revue « application réelle » (PR #7)
- **Deux prises du même type le même jour** (ex. deux shakers post-effort) : une ligne de journal par prise — clé = type, puis `type#2`… (`intakeLogKeys`). Avant : valider l'une validait l'autre et l'EA n'en comptait qu'une.
- **Huile crue conseillée comptée dans l'EA** : à la validation d'un déjeuner / dîner, la part d'huile de la consigne « Marge Huile Crue » de ce repas est figée (consigne ÷ repas non allégés) et comptée à 9 kcal/g (±20 % en Portion +/−, rien en Hors-plan). Affichée à part (« dont … kcal d'huile crue conseillée »). Hypothèse : « Validé » = plan suivi, huile comprise.
- **EA sous 3 jours complets** : pas de moyenne mise en avant — « n jour(s) complet(s) sur 7 », valeur provisoire en gris.
- **Tableau de bord** : cibles du jour (protéines, glucides, lipides, + effort) dans le bandeau coloré ; la prochaine prise à venir est encadrée ; une prise passée non validée reste lisible (plus d'estompage).
- **Batch-cooking** : deux durées affichées — du début à la fin (appareils en parallèle) et travail cumulé ; si le cumul dépasse la durée, mention explicite qu'il faut de l'aide. Quantités repliées par plat.
- **Réglages** : barre de rubriques (Connexions en premier) ; plus aucune mention de `.env` dans l'interface.

## Cadre nutritionnel de référence (rappel de l'Athlète, décembre 2026)
- Profil : **athlète d'endurance, femme, 42 ans, périménopause**. Besoins en leucine élevés : **4 prises par jour à 40 g de protéines** (cadre Stacy Sims), plus les protéines d'effort (tampon, shaker). Ce total élevé est **voulu** : ne pas le signaler comme un excès, ne pas le réduire.
- Ordre des priorités : **1. disponibilité énergétique**, 2. protéines, 3. lipides, 4. glucides **en briques** autour des séances (féculents Lego selon la couleur du jour + fueling intra-effort), pas une cible glucidique élevée tous les jours.
- Micronutrition : référence Denis Riché — voir « Micronutrition — cadre Denis Riché » plus bas (en attente du cadre complet).

## Motivation : séries, plaisirs, rappels, mantras (`src/domain/motivation.ts`)
- **Séries de réussites** (affichées sur le tableau de bord du jour et dans les messages) :
  - « **Journées complètes** » : les 4 prises principales validées en suivant le plan + toutes les séances prévues faites + mouvement du jour (un jour sans séance compte). **C'est la série qui fait gagner les plaisirs.**
  - « 4 prises à 40 g » : jours où les 4 prises principales sont validées en suivant le plan (« Hors-plan » ne compte pas) ;
  - « Séances faites » : comptée en séances ; un jour où une séance prévue n'est pas réalisée (zappée ou manquée) remet à zéro ; un jour sans séance est neutre ;
  - « Mouvement du jour » : fait ou couvert par une séance.
  - Aujourd'hui ne casse jamais une série tant que la journée n'est pas finie. Calcul par tranches de 30 jours, étendu jusqu'à 120 jours tant qu'une série court.
- **Plaisirs à gagner** : un plaisir par palier de la série « Journées complètes » — par défaut 3, 7, 14, 21 et 30 jours, puis tous les 30 jours ; modifiables dans Réglages → Motivation (une ligne « jours : plaisir », 12 paliers au plus). Plaisirs proposés **non alimentaires** (on ne récompense pas l'alimentation par de la nourriture).
- **Félicitations : une fois la série complétée, jamais avant.** Message Telegram dédié à la minute où la réussite du jour fait franchir le palier (une fois par série et par palier) : série, plaisir gagné, prochain plaisir. Le plaisir gagné reste affiché 14 jours sur le tableau de bord. Paliers des autres séries (3, 5, 7, 10, 14, 21, 30…) félicités de la même façon, sans plaisir.
- **Enjeu du jour** (brief du matin, `/today`, rappel de préparation de séance, brief du soir si la journée n'est pas finie) : « Journée complète aujourd'hui (ce qu'il reste à faire) = série de N jours complétée → plaisir », ou à défaut le prochain plaisir et le nombre de journées complètes restantes.
- **Rappels Telegram (Athlète)**, chacun réglable, 0 = aucun, une seule fois :
  - **prise liée à une séance : 15 min avant** — tampon, mini-tampon, shaker, pont, repas post-effort ou allégé, repas déplacé à cause d'une séance : ce qu'il faut prendre (plat, dose, féculents, consigne). Pas de rappel si la prise est déjà validée ;
  - **séance : 1 h avant** (préparation : heure, fueling prévu, prise qui précède, enjeu du jour, mantra) ;
  - **séance : 5 min avant** (« c'est l'heure, on se met en route », mantra). En cas de retard du serveur, seul ce dernier part.
  - Séances cardio ou musculation encore à faire uniquement (ni vélotaf, ni mouvement, ni séance zappée ou réalisée) ; séance sans heure : créneau Matin / Midi / Soir estimé, signalé comme tel.
- **Mantras** : liste écrite à la main (boulot, séance, poids de forme, nutrition, récupération, Ironman) + mantras personnels saisis dans Réglages → Motivation (un par ligne, 40 max). Choix **déterministe par la date** : jour de Bureau → boulot / Ironman le matin ; avant une séance → séance / poids de forme / boulot ; le soir → nutrition / récupération. Mantras personnels un jour sur deux le matin et avant les séances. Jamais deux jours de suite le même. Désactivables.
- Les mantras « poids de forme » parlent de **régularité et d'entraînement bien nourri, jamais de restriction** (cohérent avec la priorité à la disponibilité énergétique) ; un test le vérifie.

## Batch-cooking tenu en 2 h (demande de l'Athlète, décembre 2026)
Demande : « le batch ne doit pas me solliciter plus de 2 h, les cuissons peuvent perdurer après ». Avant : 10 plats, près de 5 h de travail cumulé.
- **Objectif de travail** : réglage `batch_work_max_min` (Réglages → Batch, 120 min par défaut). Le **menu choisit ses plats pour tenir dedans** (`BatchBudget`), avec le même calcul que la page Batch (`batchLoad` = ordonnanceur sans les quantités). Deux conditions (`batchFits`) : travail cumulé ≤ objectif **et** dernière cuisson lancée avant l'objectif (deux plats sur l'unique Doufeu : le second ne se lance qu'après le premier → refusé).
- **Ordonnanceur : une seule cuisinière.** Les temps actifs s'enchaînent sans jamais se chevaucher ; les cuissons autonomes tournent en parallèle sur les appareils libres (four Dual Cook = 2 cavités, 1 exemplaire des autres). Priorité : phase (1 cuissons longues → 2 simultanées → 3 saisies → 4 mises en boîte) puis cuisson autonome décroissante ; à chaque pas, la tâche qui peut démarrer le plus tôt. Les **décalages fixes T+20 / T+50 / T+75 disparaissent** (ils créaient des temps morts) : l'en-tête d'une phase affiche le début réel de sa première tâche. Mise en boîte : 5 min par plat, après la fin de ses cuissons. Affiché : « Ton travail » (objectif rappelé), « Tout est lancé » (fin du dernier lancement), « Fin des cuissons ».
- **Plat du batch** (`batch_cooking: true`) : une préparation = **un dîner + des boîtes n'importe quel autre jour de la semaine** dans la limite du rendement (`yield_athlete_meals`, 3 pour les plats « gros batch »), jamais deux fois le même jour, un seul dîner. Ces repas ne comptent pas comme une répétition (même préparation).
- **Cuisson du jour** (`batch_cooking: false`) : cuisinée le jour même, hors batch ; son reste peut servir la boîte du lendemain (règle historique dîner J → déjeuner J+1). Les **sautés minute (wok, poêle) du catalogue deviennent des cuissons du jour** : meilleurs frais, et 15–20 min de travail chacun dans le batch.
- **Fraîcheur (contrainte dure)** : le batch a lieu la veille du lundi ; un plat du batch n'est servi que dans sa durée de conservation (`storage.keeps_days` : frigo 3 j → jusqu'au mercredi, sous vide 5 j → vendredi, congélateur → toute la semaine). Conservation non renseignée : pas de contrôle. Un plat enregistré trop tard dans la semaine est signalé « Se garde N j : trop tard dans la semaine ».
- **Classement** (après surplus lipides et « reste ») : 0 = plat déjà dans le batch de la semaine ou nouveau plat qui tient dans l'objectif (en semaine) / cuisson du jour (le week-end) ; 1 = cuisson du jour en semaine / nouveau plat du batch le week-end ; 2 = cuisson du jour pour une boîte bureau ; 3 = ce qui ferait dépasser l'objectif (dernier recours, jamais un créneau vide). Puis, à critères égaux, **le moins de travail ajouté au batch** (paliers de 10 min : plat rapide à lancer, féculent Lego déjà prévu → moins de féculents différents à cuire).
- **Ordre de remplissage** avec objectif : dîners (ils décident des plats à cuire), puis déjeuners dans l'ordre de la semaine (ils reprennent les restes), puis petits-déjeuners et collations avec le temps qui reste (muffins, pancakes : seulement si le batch a de la place).
- **Résultat sur le catalogue de départ** (testé sur 3 semaines × 3 profils) : 4 à 5 plats du batch, ≤ 2 h de travail, dîners du lundi au vendredi presque tous réchauffés, week-end en cuisson du jour, aucun plat servi hors conservation.
- **Catalogue** : 6 plats « gros batch » ajoutés (≤ 15 min de travail, cuisson autonome, 1 dîner + 2 boîtes, légumes surgelés déjà émincés) — effiloché de poulet Doufeu, rôti de dinde basse température, poulet et légumes sur une plaque, bœuf-carottes Doufeu, mijoté de dinde et émincé de porc au Monsieur Cuisine ; rendement 3 pour bolognaise, chili, basquaise, boulettes, bowl dinde ; un petit-déjeuner vert de plus (fromage blanc, pomme, avoine). Base existante : Recettes → Importer → « Catalogue de départ » ajoute les nouvelles ; réimporter `seed_recipes.json` met à jour les anciennes (sautés en cuisson du jour, rendements).
- Menu : chaque plat porte « Batch », « Cuisson du jour · N min » ou « Reste d'hier soir » ; bandeau « Batch : N plats · durée (objectif) ».

## Longue séance du matin et petit-déjeuner (décision de l'Athlète, décembre 2026)
- Avant : un petit-déjeuner tombant pendant une séance était repoussé à la fin (ex. 12h05, à 25 min du déjeuner).
- **Règle** (`BREAKFAST_BEFORE_SESSION`) : s'il tombait ainsi à moins de 2 h du déjeuner, il est **avancé 1 h 30 avant le départ** (jamais avant 05h30) : séance faite nourrie, pas de tampon, repas allégé si grosse séance, le déjeuner couvre la fenêtre post-effort. Départ trop matinal pour manger avant : tampon, petit-déjeuner après la séance, et **déjeuner reculé** pour garder 2 h d'écart. Séance qui commence après l'heure du petit-déjeuner, ou séance courte : rien ne change.
- Interprétation de « faut décaler le petit-déjeuner » (réponse à « fusionner ou décaler le déjeuner ? ») : c'est le petit-déjeuner qui bouge, vers l'avant.

## Conjoint : seulement le plat et le retour tardif (décision de l'Athlète, décembre 2026)
- Le Conjoint ne reçoit **ni rappels de séance ou de prise, ni mantras, ni séries, ni félicitations** (tous envoyés au seul profil Athlète ; test de bout en bout). Il reçoit la carte du dîner (17h30), « Dîner modifié » et les alertes allergie.
- **Retour tardif** (`plan.lateDinner`) : quand une séance repousse le dîner de l'Athlète, la carte l'annonce (« … jusqu'à 20:00 → son dîner à 20:00 au lieu de 19:30 »). L'empreinte de la carte (`conjointSignature`) inclut ce retard : séance du soir ajoutée ou zappée après 17h30 → carte « Dîner modifié ».
- **Cuisson du jour** au dîner : la carte dit « À cuisiner ce soir (≈ N min) » avec les étapes, au lieu du réchauffage.
- Vue Conjoint du tableau de bord : plus de TSS, de phase lutéale, de « Vert entretien » ni de fueling.
- Accès web : inchangé (Connexions ouvertes aux deux profils, le reste en lecture seule pour le Conjoint) — « peu importe », les deux passent par l'IA locale.

## Micronutrition — cadre Denis Riché (EN ATTENTE du cadre complet de l'Athlète)
- Déjà indiqué par l'Athlète : **volaille Bleu-Blanc-Cœur** ; **attention aux légumes avant les séances** (points de côté, inconfort gastrique : certains sont à proscrire avant), alors qu'ils sont très bien **après** les séances.
- Rien n'est codé tant que le cadre complet n'est pas fourni (liste des légumes à éviter avant l'effort, délais, autres repères). **Le lui redemander.**
