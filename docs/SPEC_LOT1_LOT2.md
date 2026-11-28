# Fuelme — Spec des évolutions post-V1 (Lot 1 et Lot 2)

> Statut : **validée le 2026-11-28** (arbitrages en fin de document ; `docs/DECISIONS.md` fait foi). Base : `main` après la fusion de la PR #2 (2026-11-28, 457 tests verts).
> Contraintes inchangées : moteur pur (`computeDayPlan`, pas de table `daily_plans`), verrou allergie *fail-safe* (dans le doute, conjoint présent), profil Conjoint 100 % en lecture seule (web et Telegram), messages et UI en français, tests Vitest pour chaque règle.

---

## Lot 1 — Finalisation V1 avant premier déploiement (PR n°3)

### 1.1 Vérification préalable : exceptions œufs (déjà fusionné)

État vérifié dans `main` :
- Modèle binaire conservé : `aucun` = « Partageable (sans œuf ou crêpes / pancakes / œufs durs / gâteaux) » et `athlete_seule` = « Sans conjoint (autres plats avec œufs) ».
- Exceptions tolérées dans le code (`TOLERATED_EGG_CONTEXT_RE`) : **crêpes, pancakes, œufs durs, plus tous les gâteaux** (gâteau, cake, génoise, madeleines, financiers, brownies, quatre-quarts, moelleux / fondant au chocolat, cannelés), d'après ton message « Tous types de gâteau c'est ok ».
- **⚠ À confirmer** : ton brief du Lot 1 ne cite que crêpes, pancakes et œufs durs. Si les gâteaux ne doivent **pas** être partageables, le Lot 1 les retire (une ligne de regex, le libellé et 11 tests à adapter). Sinon, rien à faire.

### 1.2 Agenda du conjoint : horaires postés

**Reconnaissance d'un libellé de poste**
- Titre normalisé (sans accents ni casse, « - » remplacé par un espace).
- Préfixe facultatif : « poste », « équipe » ou « shift ». Suffixe facultatif : des horaires uniquement (« 13h-21h », « 6h », « 21h00 »).
- Le libellé doit constituer **tout le titre**. « Matin », « Poste nuit », « Équipe après-midi 13h-21h » sont reconnus. « Dentiste ce matin », « Après-midi piscine 14h-16h » et « Réunion atelier » sont ignorés.
- Le poste vaut pour **le jour où il commence**. Une « Nuit 21h-05h » ne s'applique pas au lendemain. Les titres « à la maison » / « annulé » restent neutres, comme aujourd'hui.

**Signaux émis.** Un poste n'émet de signal que là où il change quelque chose. Partout ailleurs, il émet `null` et laisse les autres règles décider.

| Libellé | Déjeuner | Dîner |
|---|---|---|
| `après-midi` / `apres-midi` | **absent** | **absent** |
| `matin`, `atelier` | **présent** si l'Athlète est en Télétravail ou en week-end ; `null` si elle est au Bureau (la règle Bureau s'applique) | `null` (présent par défaut ; un mot-clé « soirée » / « resto » peut le rendre absent) |
| `nuit` | **présent** en Télétravail ou week-end ; `null` au Bureau | **absent** |
| `formation` | **absent** (comme `bureau`) | `null` |

**Ordre de priorité, par créneau :**
1. Bascule manuelle de l'Athlète (inchangé).
2. Athlète au Bureau → déjeuner sans conjoint (inchangé).
3. **Signaux de l'agenda** (postes + mots-clés), seulement si l'agenda est à jour (dernière synchro réussie depuis moins de 6 h) :
   - **Règle fail-safe en cas de conflit** : dès qu'un signal dit « présent », le conjoint est présent. Il n'est absent que si au moins un signal dit « absent » et qu'aucun ne dit « présent ».
   - Exemples :
     - « Nuit » + « Resto » le midi en Télétravail → présent au déjeuner (le poste dit présent).
     - « Matin » + « Soirée foot » → **absent au dîner** (le poste ne dit rien sur le dîner, le mot-clé décide).
     - « Formation » + « Resto » le soir → absent au dîner.
4. Valeurs par défaut :
   - déjeuner selon le réglage semaine / week-end ;
   - dîner présent.
   - **⚠ Recommandation fail-safe** : passer le défaut « déjeuner en télétravail en semaine » à **ensemble**. Un conjoint en postes est souvent à la maison le midi (repos, agenda périmé, jour sans libellé). Aujourd'hui, ce défaut vaut « seule », ce qui ouvre le verrou.

**Impacts**
- Domaine : `src/domain/partner.ts`. `absencesFor` devient `agendaSignals(...)`, qui renvoie `{ dejeuner, diner }` avec la valeur `present | absent | null` et la raison. `partnerPresence` reçoit ce signal tri-état.
- La raison affichée nomme le poste (« Agenda : poste nuit »).
- `docs/DECISIONS.md` : tableau des postes et ordre de priorité.
- Tests :
  - les 5 libellés × Bureau / Télétravail / week-end ;
  - libellé en titre entier seulement (« Dentiste ce matin » et « Après-midi piscine » ignorés) ;
  - « Nuit 21h-05h » sans effet sur le lendemain ;
  - conflits : « Nuit » + « Resto » midi → présent ; « Matin » + « Soirée » → absent au dîner ;
  - agenda périmé → postes ignorés ;
  - bascule manuelle prioritaire.

### 1.3 Vérifications et alignement du moteur

**a) Glucides d'effort dans l'EA — constat : ils ne sont pas comptés.**
`src/domain/ea.ts` n'additionne que les prises validées (repas, tampon, shaker, pont). Les 40–60 g/h de fueling ne sont jamais ajoutés, ce qui sous-estime l'EA les jours de sortie longue. Par exemple, une sortie de 3 h représente environ 600 kcal d'apport manquant, soit environ 12 kcal/kg de masse maigre.

Correctif proposé, le plus simple et sans nouvelle interface :
- Pour chaque jour de la fenêtre EA, on reprend le fueling prévu (`computeDayPlan(...).intraFueling`) des séances **réalisées**.
- On ajoute à l'apport le **bas de la fourchette** (**40 g/h** × durée × 4 kcal), marqué « estimé ». Hypothèse prudente : on ne gonfle pas l'EA les jours à risque.
- Le **pont liquide** d'un enchaînement vélo → natation est déjà compté s'il est validé ; il n'est pas ajouté une seconde fois.
- Rien n'est ajouté pour une séance zappée ou seulement planifiée.

Option ultérieure, non incluse : un bouton « Fueling pris ? Oui / Partiel / Non » après la séance.

- Les forfaits EA du tampon et du shaker (aujourd'hui 90 et 120 kcal) sont remplacés par les valeurs du plan : tampon 15 g de protéines (+30 g de glucides) ; shaker selon le réglage.
- Tests :
  - sortie réalisée de 3 h → +480 kcal ;
  - séance zappée → 0 ;
  - séance de 60 min en Jour Jaune → 0 ;
  - séance courte en Jour Rouge → fueling compté ;
  - pont validé non doublé.

**b) Lipides du dîner J-1 — constat : le code est déjà aligné.**
`dayPlan.ts:287-288` : le dîner n'est allégé que si **demain est un Jour Rouge** et que la grosse séance démarre avant 10h00. Un dîner J-1 de Jour Jaune (anticipation glucidique) n'est pas allégé. C'est la rédaction de `docs/DECISIONS.md` qui est ambiguë (« dîner J-1 »).

À faire : réécrire la phrase (« dîner de la veille d'une grosse séance matinale en Jour Rouge ») et ajouter deux tests de non-régression :
- demain Jaune avec intensité matinale → dîner non allégé, et le menu accepte une recette à 18 g ;
- demain Rouge à 7h00 → dîner allégé, et le menu refuse une recette à 13 g.

### 1.4 Protocole périménopause (Dr Stacy Sims) et cycle

**a) Tampon pré-effort différencié**

| Première séance avant le petit-déjeuner | Tampon |
|---|---|
| Musculation, vélotaf, mouvement du matin | **15 g de protéines** (Clear Whey). **⚠ La ½ banane actuelle disparaît pour ces séances, à confirmer.** |
| Cardio (vélo / HT, course, natation, Brick) ou intensité | **15 g de protéines + 30 g de glucides** (banane + compote, ou boisson) |

- Si plusieurs séances précèdent le petit-déjeuner, c'est la plus exigeante qui décide : cardio ou intensité l'emporte.
- Domaine : `Intake` reçoit un champ facultatif `carbsG`, et `PROTEIN.buffer` passe de 11 g à 15 g.
- Tests : HT 6h00 → 15 g + 30 g ; musculation 6h30 → 15 g ; vélotaf seul → 15 g ; musculation puis course → 15 g + 30 g.

**b) Shaker post-effort réglable**
- Nouveau réglage `shaker_protein_g` (entier de **30 à 40**, défaut **40**). Il est transmis à `computeDayPlan` par un paramètre d'options pur.
- Le seuil leucine ≥ 3 g est inchangé.
- La règle « repas principal dans les 30 min = pas de shaker » est alignée sur le réglage : le repas couvre la fenêtre s'il apporte **au moins autant de protéines que le shaker** (40 g par défaut). Les repas principaux du plan sont à 40 g, donc rien ne change avec la valeur par défaut.
- **⚠ Conflit de cible journalière** : 3 × 40 + 30 (collation) = 150 g aujourd'hui. Avec un tampon de 15 g et un shaker de 40 g, un jour d'entraînement atteint 205 g, au-dessus de la cible de 145–160 g. Proposition : comme pour les glucides, les **protéines autour de l'effort** (tampon, shaker) sont affichées **en plus** de la cible de base (« 145–160 g + 55 g d'effort »), sans réduire les repas. Alternative : réduire la collation les jours de shaker. **À arbitrer.**

**c) Garde-fou récupération** (n'affecte que les Jours Verts)
- Signaux du jour, lus dans le wellness d'intervals.icu (issu de Garmin) :
  - **Sommeil** dégradé si `sleepSecs < 6 h`, ou si `sleepScore < 60` quand ce score existe ;
  - **VFC** dégradée selon la règle existante (VFC du jour < moyenne des 7 jours − 1 écart-type) ;
  - **FC au repos** dégradée si elle dépasse la moyenne des 7 jours de 5 bpm ou plus.
- Un signal absent ne compte pas. Il faut **2 signaux dégradés sur 3** (donc au moins 2 signaux disponibles).
- Effet :
  - la couleur reste **Vert** (le menu et le J-1 ne changent pas), avec un badge « Vert entretien » ;
  - seuls les **repas encore au niveau Vert** sont concernés (jamais un dîner déjà monté en Jaune par le J-1) ;
  - seul le **dîner** passe de 90 g à **110 g** de féculents. Les féculents sont batch-cookés et la boîte bureau est préparée la veille, donc un bonus au déjeuner ne serait pas réaliste ;
  - le bonus est calculé **le jour même** seulement (il dépend des données wellness du matin) ;
  - il est **exclu de la liste de courses** et de l'empreinte du dîner pour la carte Conjoint, donc pas d'alerte Conjoint ;
  - une note conseille la caféine avant 14h et le coucher tôt.
- La FC au repos exige au moins 4 points sur 7 jours, comme la VFC.
- Ce bonus ne s'applique jamais à un Jour Jaune ou Rouge.
- **⚠ Seuils à valider** : 6 h de sommeil et +5 bpm de FC au repos.

**d) Phase lutéale**
- Source : les champs `menstrualPhase` / `menstrualPhasePredicted` du wellness d'intervals.icu. La valeur réelle prime sur la prédiction.
  - **⚠ Non vérifiable d'ici** : le réseau de cette session n'atteint pas intervals.icu. Le parseur sera tolérant (toute valeur contenant « LUTEAL » compte) et la première synchro réelle confirmera la forme exacte du champ.
  - Avec un stérilet hormonal, ces données peuvent être absentes ou peu fiables.
- **Bascule « Phase lutéale : Auto / Forcer actif / Forcer inactif »** (1 tap) :
  - placée **dans les Réglages** (section Cycle) ; le tableau de bord n'affiche qu'un badge, pour ne pas le charger ;
  - **persistante** tant qu'on ne la change pas ;
  - « Forcer actif » revient seul à Auto après **14 jours** (durée d'une phase lutéale).
  - Elle est prioritaire sur la donnée d'intervals.icu.
- Effet, uniquement les jours avec une séance cardio ou musculation :
  - tampon : **+10 g de glucides**, y compris sur le tampon « protéines seules » (qui devient 15 g de protéines + 10 g de glucides) ;
  - shaker : **+5 g de protéines** (plafond 45 g) ;
  - sodium du fueling : **700–1 000 mg/L** au lieu de 500–750 ;
  - rappel « +500 ml d'eau et électrolytes » ;
  - badge « Phase lutéale » sur la carte couleur.
- **⚠ Valeurs à valider** (+10 g / +5 g / sodium).

**Règle de non-cumul et plafonds (garde-fou + phase lutéale le même jour) :**
- Les deux règles touchent des prises différentes : le garde-fou modifie les **repas** (féculents d'un Jour Vert), la phase lutéale modifie les **prises autour de l'effort** (tampon, shaker, fueling). Elles se cumulent donc sans s'additionner sur une même prise.
- Plafonds :
  - féculents d'un repas ≤ 120 g en Jour Vert (jamais au niveau Jaune) ;
  - shaker ≤ 45 g ;
  - tampon ≤ 15 g de protéines et 40 g de glucides ;
  - la couleur du jour ne change jamais.

**Impacts techniques du 1.4**
- Base de données, migration 0004 : la table `wellness` reçoit `sleep_secs`, `sleep_score`, `menstrual_phase` et `menstrual_phase_predicted`.
- `RawWellness` lit `sleepSecs`, `sleepScore`, `menstrualPhase` et `menstrualPhasePredicted` (champs facultatifs).
- Réglages :
  - `shaker_protein_g` ;
  - `luteal_mode` (`auto | on | off`) et `luteal_forced_at` ;
  - seuils du garde-fou en constantes (non réglables).
- Domaine : `computeDayPlan` reçoit `options` (`shakerProteinG`, `recovery: { sleepSecs, sleepScore, hrvSeries, rhrSeries }`, `luteal: boolean`). Nouveaux modules purs `recovery.ts` et `luteal.ts`.

### 1.5 UX et courses (issus de l'audit)

**a) Quantités selon les présents au repas**
- Réglages « Foyer » :
  - adultes : 2 ;
  - enfants : 2 ;
  - part enfant : 0,6 (une part adulte vaut 1) ;
  - jours où les enfants déjeunent à la maison : par défaut mercredi, samedi et dimanche.
- Poids de chaque occurrence d'un repas planifié :
  - Athlète : toujours présente, 1 ;
  - conjoint : 1 si présent (présence calculée), sinon 0 ;
  - enfants : n × 0,6 au dîner, et au déjeuner seulement les jours réglés ;
  - petit-déjeuner et collation : Athlète seule.
- **Quantité famille d'une recette sur la semaine** = quantité de base × Σ (poids de l'occurrence ÷ poids du foyer complet). Le **foyer complet** compte 2 adultes + n enfants × 0,6 ; c'est lui que nourrit la quantité de base de la recette.
- Ne changent pas : le supplément athlète (`scope: athlete`) et les **féculents Lego athlète** (calculés à part), donc **pas de double comptage**. Le multiplicateur de préparations du batch reste celui d'aujourd'hui.
- Exemples, avec un foyer complet de 3,2 (2 adultes + 2 enfants × 0,6) :
  - dîner en famille complète : 3,2 / 3,2 = 1, quantités inchangées ;
  - dîner sans le conjoint (poids 2,2) + boîte bureau le lendemain (poids 1) : (2,2 + 1) / 3,2 = 1, donc 900 g de filet mignon. Les restes servent la boîte ;
  - boîte bureau seule : 1 / 3,2 ≈ 0,31.
- Pas de migration : réglages en JSON. `weekPreparations` et `buildShoppingList` reçoivent les poids par occurrence.
- Tests :
  - famille complète → facteur 1 ;
  - conjoint absent → baisse ;
  - boîte bureau seule → environ 0,31 ;
  - supplément athlète et Lego inchangés ;
  - enfants au déjeuner selon les jours réglés ;
  - arrondi d'achat conservé.

**b) Bilan du jour planifié** (fusionné avec la Marge Huile Crue en **une seule carte**, pour ne pas surcharger)
- Contenu :
  - **protéines** : plats du jour + tampon + shaker, face à 145–160 g (et aux protéines d'effort, selon l'arbitrage 1.4b) ;
  - **glucides** : glucides des recettes + féculents Lego (grammes cuits × 0,28), face à la cible d'assiette. Ceux du tampon sont comptés à part, avec les glucides d'effort ;
  - **lipides** : la marge huile actuelle.
- Affichée seulement si **les 4 prises principales** sont planifiées. Sinon, la carte indique « menu incomplet (3/4) », pour éviter un faux déficit de protéines.
- Domaine : `dayTotals(plan, recipes)` (pure). Tests : sommes, carte absente si le menu est incomplet.

**c) Choisir un plat précis**
- **Pas de nouveau bouton.** « Changer » reste en 1 tap (plat suivant). Toucher le **nom du plat** dans le Menu ouvre la page `/menu/choisir?w&d&slot`, qui liste les candidats issus **directement de `hardCandidates`** : créneau, couleur, bureau, hors fiches SOS, allergie / présence du conjoint, créneau allégé.
- Les candidats sont classés comme pour « Changer », avec leurs badges (surplus lipides, répétition, alternance), leurs macros et leur statut œufs.
- Action serveur `setMealAction` : **revalide les contraintes dures côté serveur** (aucune recette « Sans conjoint » ne peut être forcée sur un repas partagé), puis marque le choix `manual: true` dans le menu enregistré (JSON, sans migration).
- La régénération de la semaine **revalide chaque choix manuel** avec `hardCandidates`. Un choix encore compatible est conservé ; un choix devenu incompatible (ex. conjoint désormais présent sur une recette « Sans conjoint ») est **abandonné** et le créneau est regénéré. Le verrou ne s'ouvre donc jamais.
- Tests :
  - la liste exclut les recettes « Sans conjoint » sur un repas partagé ;
  - l'action refuse une recette incompatible envoyée à la main ;
  - la régénération garde le choix manuel ;
  - réservé au profil Athlète.

**d) Bilan du dimanche sur Telegram**
- Nouvelle notification `weekly_summary` : réglages « Jour / heure » (défaut **dimanche 14h30**, « avant le batch »), avec le rattrapage plafonné à 2 h.
- Contenu, sur les **jours clos** du lundi au samedi (le dimanche est encore en cours à 14h30) :
  - jours avec protéines atteintes (seuil selon l'arbitrage 1.4b, d'après les prises validées et leur snapshot) ;
  - **jours** avec fenêtre post-effort tenue : le plan du jour (recalculé) prévoyait un shaker ou un repas post-effort, et cette prise est validée. On compte par jour, car `meal_logs` n'a qu'une ligne par créneau ;
  - mouvement fait (n / 7) ;
  - statut et tendance de l'EA ;
  - séances zappées ;
  - rappel « menu S+1 généré ? » avec un lien vers l'app.
- Domaine : `weeklySummary(...)` (pure). Tests : comptages, semaine sans données, envoi unique.

### Résumé des impacts du Lot 1

- **Base de données** : migration 0004 (colonnes wellness). Le reste passe par les réglages JSON et le JSON des menus, sans migration.
- **Réglages** (nouveaux) :
  - `shaker_protein_g` ;
  - `luteal_mode` et `luteal_forced_at` ;
  - `household` (adultes, enfants, part enfant, jours de déjeuner des enfants) ;
  - `weekly_summary_day` et `weekly_summary_time`.
- **Interface**, sans nouvelle carte sur le tableau de bord en dehors du bilan fusionné :
  - badges « Vert entretien » et « Phase lutéale » dans la carte couleur ; bascule lutéale dans les Réglages ;
  - « Choisir » en touchant le nom du plat (pas de bouton supplémentaire) ;
  - section « Foyer » et section « Cycle » dans les Réglages.
- **`docs/DECISIONS.md`** : postes de l'agenda, EA et fueling, phrase sur le dîner J-1, tampon différencié, shaker réglable, garde-fou, phase lutéale et non-cumul, quantités selon les présents, bilan du jour, choix manuel, bilan du dimanche.
- **Découpage interne de la PR n°3**, en commits testables :
  1. 1.3 (EA et dîner J-1) ;
  2. 1.2 (postes) ;
  3. 1.4a-b (tampon et shaker) ;
  4. 1.4c-d (garde-fou et phase lutéale, migration 0004) ;
  5. 1.5a-b (foyer et bilan du jour) ;
  6. 1.5c (choisir un plat) ;
  7. 1.5d (bilan du dimanche) ;
  8. relecture Fable et corrections.

---

## Lot 2 — V1.1 (PR n°4, à coder après 2 semaines d'usage réel)

**2.1 Mode « semaine de course »**
- Déclencheur : un event `RACE_A` / `RACE_B` d'intervals.icu (`RACE_C` exclu, ou en option), avec sa durée prévue.
- Gabarit J-3 → J+1 :
  - **J-3 à J-1** : féculents au niveau Rouge si l'effort prévu dépasse 90 min (charge glucidique), sinon Jaune ; fibres réduites et pas de crudités dès J-2 ; lipides allégés à J-1 ;
  - **J0** : petit-déjeuner 3 h avant le départ (glucides faciles, protéines modérées, aucun produit nouveau) ; plan gels / sodium par heure, repris du palier atteint en 2.2 ;
  - **J+1** : repas de récupération (protéines + glucides) ;
  - check-list du sac sur Telegram la veille à 18h00.
- Interactions : prioritaire sur le J-1 classique et sur le garde-fou récupération ; le verrou allergie reste inchangé.
- Tests : course de plus de 90 min contre sprint, course un dimanche avec Bureau le vendredi, deux courses rapprochées.

**2.2 Entraînement digestif progressif**
- Sur chaque sortie de plus de 90 min, un palier cible de glucides par heure : 40 → 50 → 60 → 75 g/h, affiché à la place de la fourchette 40–60 g/h.
- Après la séance, une note digestive en 1 tap sur Telegram (0 = parfait … 3 = troubles). Le palier monte après 2 sorties notées 1 ou moins, et redescend après une note de 3.
- Base de données : table `gut_training_logs` (date, séance, palier, note).
- Réserve affichée : troubles persistants → avis médical.

**2.3 Stock de produits d'effort sur 14 jours**
- Besoins calculés sur les séances planifiées des 14 prochains jours :
  - gels ou boisson = g/h × durée ;
  - shakers × dose de Clear Whey ou HiPRO ;
  - tampons.
- Ces besoins sont convertis en produits (réglages : g de glucides par gel, g de protéines par dose), moins un stock déclaré en 1 tap, puis ajoutés à la liste GMS.
- Base de données : réglages `effort_products` et `effort_stock` (JSON).

---

## Écartés (rappel)
Budget des courses, suivi fer / calcium, test de sudation, tendance balance Garmin, mode déplacement, journal de symptômes quotidien, stock du congélateur sous vide (reporté).

## Arbitrages validés (2026-11-28)
1. Gâteaux cuits au four : restent partageables (avec crêpes, pancakes, œufs durs). Rien à changer.
2. Tampon + shaker = « protéines d'effort », affichées en plus de 145–160 g ; collation inchangée.
3. Postes : reconnaissance stricte, « présent » gagne en cas de contradiction, déjeuner télétravail semaine → ensemble par défaut.
4. Garde récupération : seuils validés, 2 sur 3 ; **dîner à 140 g** de féculents cuits ; hors courses et sans alerte dédiée, mais la carte Conjoint de 17h30 affiche 140 g.
5. Phase lutéale : +10 g de glucides au tampon, retour Auto après 14 jours ; shaker **+5 g seulement si la dose est < 40 g, plafond 40 g**.
6. Foyer : 2 adultes, 2 enfants, **part enfant 0,8** (foyer complet 3,6) ; jours de déjeuner des enfants réglables (défaut mer / sam / dim), indépendants du Bureau / Télétravail.
7. EA : 40 g/h estimé, uniquement cardio réalisé > 60 min, cardio intense ≥ 45 min ou vélo d'un enchaînement vélo → natation ; 0 ailleurs.
8. Tampon : 15 g de protéines seules avant musculation / vélotaf / mouvement ; 15 g + 30 g de glucides avant cardio ou intensité.

### 1.6 (ajout) Bureau / Télétravail depuis l'agenda de l'Athlète — `ATHLETE_ICAL_URL`
- Variable facultative dans `.env` ; même moteur iCal que le conjoint ; synchro 30 min + démarrage + bouton Synchro ; table `athlete_events` (migration 0004).
- Mots-clés réglables : Télétravail / Maison (télétravail, teletravail, tt, wfh, congé, conges, rtt, vacances) et Bureau (bureau, présentiel, presentiel, site).
- Reconnu sur un événement journée entière (mot entier dans le titre) ou un événement minuté dont le titre entier est le mot-clé. Les deux le même jour → Télétravail (fail-safe allergie).
- Priorité : bascule manuelle > agenda frais (< 6 h) > jours par défaut. Lien retiré → événements effacés.
- Commit inséré après 1.2 (postes), avant 1.4a-b.
