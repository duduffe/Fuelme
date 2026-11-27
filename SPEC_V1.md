Claude fuelin

Cahier des charges V1 ajusté — Application Nutrition & Logistique Triathlon
1. Architecture technique et hébergement
* Stack unique (mono-conteneur Docker Compose) : Next.js (App Router, TypeScript) + Tailwind CSS + SQLite (mode WAL via Drizzle ORM) + planificateur interne (node-cron). Un seul langage et un seul fichier de base de données facile à sauvegarder.
* Accès iPhone / iPad : interface web mobile-first installable en PWA, exposée en HTTPS via ton Cloudflare Tunnel existant (protégée par authentification simple ou Cloudflare Access pour deux profils : athlete et conjoint).
* Canal unique de notifications et commandes rapides : Bot Telegram (librairie grammY en webhook via Cloudflare Tunnel ou long-polling). Deux chat_id autorisés : Athlète et Conjoint. Zéro Web Push iOS, zéro SMS.
* Séparation stricte Code déterministe vs API Claude :
    * 100 % en code TypeScript (zéro LLM) : synchro intervals.icu, calcul des couleurs Vert/Jaune/Rouge, règle J-1, recalcul sur séance zappée, agrégation mathématique de la liste de courses par enseigne, calculs de macros.
    * API Anthropic Claude (sortie JSON structurée uniquement) : génération rédactionnelle du rétroplanning chronologique de batch-cooking et assistant de sélection de menu hebdomadaire à partir du catalogue de recettes.
2. Moteur physiologique corrigé (invariants métier)
2.1. Cibles journalières et timing
* Profil : femme, 42 ans, périménopause, 80\text{ kg} (50{,}4\text{ kg} masse maigre).
* Protéines : 145\text{ à }160\text{ g/jour} (7 j/7), découpées en 3 repas principaux à 35\text{--}40\text{ g} + 1 collation à 25\text{--}35\text{ g} (seuil leucine \ge 3\text{ g} par prise, digestion allégée au goûter).
* Lipides : 65\text{--}75\text{ g/jour} en Jours Verts et Jaunes ; abaissés à 45\text{--}55\text{ g/jour} sur les repas précédant une grosse séance en Jour Rouge pour faciliter la vidange gastrique.
* Interdiction du jeûne matinal : toute séance avant le petit-déjeuner (y compris vélotaf ou course/marche) déclenche un tampon anti-cortisol 10–15 min avant départ (1/2 banane ou compote + 10–12 g Clear Whey ou 1/3 HiPRO).
* Fenêtre post-effort féminine : prise protéique obligatoire dans les 30 à 45 minutes après l'effort (shaker liquide rapide si le repas solide est plus éloigné).
* Disponibilité énergétique (EA) : calculée uniquement comme indicateur de tendance sur 7 jours (et non alerte binaire quotidienne), pour éviter les faux positifs sur les Jours Verts de micro-déficit.
2.2. Classification quotidienne (TSS cardio hors vélotaf)
La musculation (TSS exclu de la couleur glucidique) et le vélotaf habituel (traité comme bruit de fond des jours de bureau) ne font pas basculer la journée en Jaune, afin de préserver les Jours Verts dédiés à la perte de masse grasse. Les glucides d'effort sont comptabilisés séparément des glucides d'assiette.
Statut	TSS cardio (hors vélotaf)	Féculents cuits / repas
Vert	< 50, sans intensité	80–100 g (120–145 g/j)
Jaune	50\text{–}115 ou intensité	150–180 g (175–215 g/j)
Rouge	> 115 ou > 2\text{ h}	200–250 g (+ effort)
Note : les mots-clés d'intensité détectés par Regex dans intervals.icu sont VO2, Seuil, VMA, PMA, Tempo, Sweetspot, Z4, Z5. En Jour Rouge ou séance > 60\text{ min}, l'app affiche la consigne de fueling intra-effort dédiée (40\text{--}60\text{ g/h} glucides + 500\text{--}750\text{ mg/L} sodium).
2.3. Règle d'anticipation J-1
Si J+1 contient une séance haute intensité avant 10h00 ou une sortie cardio > 1\text{ h }30, le dîner du jour J monte automatiquement d'un cran glucidique (Vert \to Jaune ou Jaune \to Rouge) et remplace les crudités par des légumes cuits digestes.
3. Modules fonctionnels de la V1
Module 1 — Synchronisation intervals.icu, Mode Bureau et « Séance zappée »
* Connecteur intervals.icu : polling toutes les 30 minutes + bouton de synchro manuelle (/events, /activities, /wellness).
    * Règle de déduplication : toute activité réalisée (/activities) fusionne/écrase la séance planifiée (/events) correspondante du même jour et même discipline.
* Toggle Bureau / Télétravail : calendrier de la semaine avec bascule en 1 clic (jours par défaut configurables). Un jour marqué Bureau active automatiquement :
    * Les créneaux horaires vélotaf (07h15 aller, 18h30 retour côte D+ 57 m) \to tampon matinal et goûter 17h00 pré-côte.
    * La contrainte « déjeuner transportable et micro-ondable ».
* Gestion dynamique « Séance zappée » (Web + Telegram) :
    * Bouton « Zapper une séance » accessible en 1 tap dans l'app et directement sous les notifications Telegram.
    * Permet de marquer une séance prévue du jour (ou de demain matin) comme Zappée.
    * Recalcul instantané :
        1. Recalcule le TSS cardio effectif du jour et rétrograde la couleur si le seuil n'est plus atteint (ex. : Jaune \to Vert).
        2. Supprime le tampon pré-effort, le fueling ou le shaker post-effort liés à cette séance.
        3. Recalcule immédiatement le grammage de féculents cuits des repas restants.
        4. Si une grosse séance de demain matin est zappée avant 19h00, annule automatiquement l'anticipation J-1 du dîner de ce soir.
        5. Envoie une alerte Telegram mise à jour à l'Athlète, et au Conjoint uniquement si le dîner du soir change.
Module 2 — Mouvement Quotidien & Fréquence Course (méthode Matt Dixon sécurisée)
* Objectif quotidien affiché sur le tableau de bord : 15 à 20 min de mouvement dédié (avant ou après un repas).
* Proposition intelligente du mode du jour :
    * Course/Marche \le 140\text{ bpm} (objectif 4 à 5 fois/semaine) : activé par défaut les jours sans séance CAP/Brick la veille ni le jour même.
    * Marche rapide GLUT4 (2 à 3 fois/semaine — protection tendineuse) : proposé automatiquement le lendemain d'une sortie longue CAP/Brick, si la VFC est en baisse, ou si une raideur tendineuse est signalée en 1 clic.
* Adaptation repas : si le créneau choisi est juste après le déjeuner, l'app rappelle d'alléger les graisses et crudités sur ce repas (reportées au dîner).
* Validation : détection automatique via intervals.icu (activité Run/Walk \ge 12\text{ min}) ou boutons rapides Telegram (Fait Run/Walk / Fait Marche / Zappé).
Module 3 — Import Recettes Gemini, Menu Hebdo, Batch-cooking et Courses (sans garde-manger)
* Import simplifié des recettes : page d'import acceptant le collage d'un bloc JSON structuré généré par Gemini (validé par schéma Zod), contenant : titre, créneau, couleurs compatibles, compatibilité micro-onde/bureau, équipements (Monsieur Cuisine Connect, Cocotte Doufeu, Four vapeur/Air Fry, FoodSaver, Wok, KitchenAid, Papillote), base famille + part athlète (35\text{--}40\text{ g} protéines), instructions de pesée Lego des féculents, et ingrédients normalisés avec enseigne par défaut.
* Générateur hebdomadaire (1 clic chaque vendredi/samedi pour S+1) :
    1. Lit les séances intervals.icu de la semaine suivante + les jours de Bureau déclarés \to affiche les couleurs et anticipations J-1 jour par jour.
    2. Propose un menu complet de la semaine (ajustable en 1 clic par permutation de recette) respectant les boîtes bureau et les couleurs.
    3. Liste de courses déterministe : agrège mathématiquement les ingrédients (part athlète + famille), les classe par enseigne (Grand Frais, Picard, Boucherie / Ferme, Leclerc / Carrefour) sous forme de check-list interactive sur iPhone/iPad pour barrer en 2 minutes ce qui est déjà dans ton frigo avant de partir faire les courses.
    4. Rétroplanning batch-cooking (Claude API) : génère le plan d'attaque chronologique du dimanche en parallélisant tes appareils, en séparant temps actif, cuisson autonome et étapes ludiques pour les enfants.
Module 4 — Validation repas 1-tap et Protocoles « SOS Imprévu »
* Journal simplifié (zéro friction) : sur chaque prise prévue du jour, validation en 1 tap (Validé, Portion +/-, Hors-plan).
* Boutons SOS Imprévu : accès immédiat depuis le dashboard ou Telegram (/sos) aux fiches de secours pré-enregistrées :
    * Kit placard 5 min (frigo vide).
    * Batch express 35 min (dimanche sauté).
    * Secours bureau (boîte oubliée le matin).
Module 5 — Bot Telegram (Notifications & Vue Conjoint)
* Athlète — 06h15 : couleur du jour, séances prévues, timing des 4 prises + tampon pré-effort, check-list sac bureau, proposition Run/Walk ou Marche + boutons inline (Passer en Télétravail, Zapper une séance).
* Athlète — Rappel mouvement : 30 min avant le créneau choisi si rien n'est encore synchronisé dans intervals.icu.
* Athlète — 18h00 : rappel anticipation J+1, ajustement du dîner de ce soir si nécessaire, et alerte décongélation/préparation pour demain.
* Conjoint — 17h30 (+ alerte si séance zappée modifiant le dîner) : message synthétique en 3 blocs fixes :
    1. Socle commun famille : nom du plat + étapes rapides de cuisson/réchauffage.
    2. Assiette Athlète (Lego) : grammage exact de protéines et de féculents cuits à peser séparément (et crudités vs légumes cuits si J-1).
    3. Demain matin : ce qu'il faut sortir du congélateur ce soir.
4. Schéma SQLite simplifié (V1)
* settings : profil biométrique, clés API (intervals_icu, anthropic, telegram_bot), chat_id Athlète et Conjoint, jours de bureau par défaut, heures des notifications.
* workouts : id, intervals_id, date, start_time, title, discipline, duration_min, tss_planned, tss_actual, kcal_active, status (planned | completed | skipped).
* daily_plans : date, is_office_day, day_color, j_plus_1_upgrade, movement_mode (run_walk | fast_walk), movement_slot, movement_done, target_pro_g, target_carb_plate_g, target_fat_g, intra_fueling_note.
* recipes : id, title, slot, allowed_colors_json, office_friendly, is_sos, appliances_json, prep_active_min, cook_passive_min, ingredients_json (nom, quantité, unité, enseigne), lego_instructions, macros_athlete_json, steps_md.
* weekly_menus : week_start_date, meals_json (mapping date + créneau \to recipe_id + statut validation), batch_plan_md, shopping_list_json (items agrégés + état coché).

