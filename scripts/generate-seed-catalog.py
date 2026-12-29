# Génère le catalogue de départ : macros de la part Athlète CALCULÉES depuis une table de composition
# Usage : python3 scripts/generate-seed-catalog.py src/test-fixtures/seed-minimal.json seed_recipes.json
# (valeurs usuelles pour 100 g, proches de la table CIQUAL ; viandes pesées crues).
import json, sys
C = {  # protéines, glucides, lipides pour 100 g. Contrôlé le 12/12/2026 contre Ciqual (ANSES) et, pour les produits de marque,
     # les étiquettes relevées sur Open Food Facts (wraps Old El Paso nature 58 g : pire cas ; skyr ; cottage ; crème 15 %).
 "poulet": (23, 0, 1.5), "dinde": (24, 0, 1.5), "boeuf5": (21, 0, 5), "rumsteck": (23.5, 0.4, 2.5), "porc_filet": (21.5, 0, 3.5),
 "porc_echine_maigre": (20, 0, 7), "boeuf_braiser": (21.2, 0, 6.5), "jambon": (20, 1, 3), "blanc_dinde_tranche": (21, 0, 1.7), "crevettes": (21, 0, 1), "moules": (17.2, 5.1, 2.1),
 "skyr": (10, 4, 0.2), "skyr_dessert": (10, 4, 0.2), "fb0": (7.2, 4.2, 0.1), "cottage": (12, 1.6, 3.7), "whey": (85, 3, 1), "lait": (3.3, 4.8, 1.6),
 "avoine": (13, 59, 7), "muesli": (10, 60, 8), "pain_complet": (9.5, 41.2, 1.7), "wrap": (8.5, 53.7, 5.2), "galette_riz": (8, 80, 3),
 "farine": (10, 72, 1), "pate_pizza": (7, 44.2, 3.5), "banane": (1, 20, 0.3), "fruits_rouges": (1, 7, 0.3), "pomme": (0.3, 12, 0.2),
 "compote": (0.3, 12, 0.2), "miel": (0, 80, 0), "amandes": (21, 9, 53), "huile": (0, 0, 100), "legume": (2.5, 4, 0.3),
 "tomate": (1, 3, 0.2), "coulis": (2, 7.6, 0.2), "carotte": (0.8, 5.2, 0.3), "champignon": (2.1, 1.8, 0.4), "oignon": (1.2, 7, 0.1),
 "emmental": (28, 0, 29), "mozzarella": (16.1, 0.7, 17.7), "parmesan": (30.5, 1.1, 31), "creme15": (2.6, 5.9, 15), "haricots_rouges": (9.6, 12.3, 0.6),
 "mais": (3, 17, 1.5), "soja": (7.3, 1.7, 0), "moutarde": (6, 3, 10), "oeuf": (12.5, 0.7, 10), "cacao": (20, 12, 20), "patate_douce": (1.7, 16.3, 0.15),
 "blanc_oeuf": (10.5, 0.8, 0.1), "kiwi": (1.1, 11, 0.6), "poire": (0.4, 11, 0.3), "noix": (14.3, 6.9, 67),
 # Barre protéinée du commerce, étiquettes relevées sur Open Food Facts le 12/12/2026 : ESN Designer Bar 45 g = 14 g de
 # protéines, 16 g de glucides (dont 2 g de sucres), 9 g de lipides ; Nutripure « barre protéinée » 46 g = 17 / 14 / 7.
 # Valeur retenue : la plus basse en protéines. La barre bio Nutripure de 40 g n'en apporte que 8,5 g (dit sur la fiche).
 "barre_prot": (31, 35.5, 19.5),
 "fromage_frais_leger": (10.6, 5.1, 7.5), "vin_blanc": (0, 1, 0), "citron": (0.5, 3, 0.2), "salade": (1.3, 1.5, 0.2), "rien": (0, 0, 0),
}
# Part de leucine dans les protéines (g pour 100 g de protéines ÷ 100). Viandes : base USDA 2023 reprise par
# Fanelli et Stein (université de l'Illinois, 2025) : blanc de poulet 7,2 à 7,4 ; cuisse 7,8 à 8,2 ; filet mignon et
# côtes de porc 8,3 à 8,7 ; bœuf 7,5 à 8,8 selon le morceau. Autres valeurs USDA publiées : œuf 8,6 ; lait 9,5 ;
# cottage 10 ; isolat de whey 12 (10,5 retenus) ; lentilles cuites 7,3 ; haricots ≈ 8.
# Défaut prudent pour le reste : 7,8 % (dinde, poissons, fruits de mer, fromages), 7 % (végétaux).
LEU = {"oeuf": 0.086, "blanc_oeuf": 0.087, "whey": 0.105, "skyr": 0.095, "skyr_dessert": 0.095, "fb0": 0.095, "cottage": 0.095, "lait": 0.095,
       "poulet": 0.073, "cuisse_poulet": 0.08, "porc_filet": 0.084, "porc_echine_maigre": 0.084, "echine": 0.084,
       "boeuf5": 0.077, "rumsteck": 0.077, "boeuf_braiser": 0.075,
       "haricots_rouges": 0.08, "haricots_blancs": 0.08, "lentilles_cuites": 0.073, "lentilles_seches": 0.073}
ALL = ["vert", "jaune", "rouge"]
LEU_MIN, P_MAX = 3.2, 45
STARCH_LEU = 0.15  # leucine apportée au minimum par le féculent Lego (140 g de pommes de terre, dose verte)
DAIRY_NAME = "skyr 0 % ou yaourt (dessert de l'Athlète)"
DAIRY_ALT = {50: "1 yaourt nature, ou 20 g d'emmental", 100: "2 yaourts nature, ou 40 g d'emmental", 150: "3 yaourts nature, ou 60 g d'emmental"}  # seuil de leucine par prise (Athlète, 12/12/2026), plafond de protéines par prise
def macros(portion):
    p = c = f = leu = 0.0
    for key, g in portion:
        P, Cc, F = C[key]
        p += P * g / 100; c += Cc * g / 100; f += F * g / 100
        leu += P * g / 100 * LEU.get(key, 0.078 if P >= 15 else 0.07)
    return {"protein_g": round(p), "carbs_g": round(c), "fat_g": round(f), "leucine_g": round(leu, 1)}

R = []
def tune(portion, target):
    key, _ = portion[0]
    others = sum(C[k][0] * g / 100 for k, g in portion[1:])
    g = max(20, round((target - others) / C[key][0] * 100 / 5) * 5)
    return [(key, g)] + list(portion[1:])
def ing(name, q, unit="g", store="grand_frais", scope="famille", pantry=False, base=None):
    d = {"name": name, "quantity": q, "unit": unit, "store": store, "scope": scope}
    if pantry: d["pantry"] = True
    if base: d["base"] = base
    return d

def main(slug, title, protein, appliance, ings, portion, steps, *, oven=None, active=15, auto=20, yield_=2, office=True, starch=("riz_basmati",),
         slots=("diner", "dejeuner"), crud=False, swap=None, kids=None, storage=("frigo", 3, 0), reheat="2 min 30 au micro-ondes, couvert",
         complete=False, lego="Féculent pesé à part selon la couleur du jour", extra=None, cold=False, colors=ALL, batch=True, digestion=None, fixed=False, egg=None):
    # « Je ne veux pas saturer du riz » (Athlète, 12/12/2026) : le riz n'est plus jamais le premier féculent proposé
    # (celui qui est servi et acheté). Il passe en dernière option ; une fiche qui n'avait que le riz reçoit le quinoa
    # (sans gluten, comme le riz : reste possible avant une compétition).
    starch = list(starch)
    if "riz_basmati" in starch and not complete:
        starch = [x for x in starch if x != "riz_basmati"] or ["quinoa"]
        starch.append("riz_basmati")
    if slug != "moules-marinieres-legeres" and not fixed:
        portion = tune(portion, 39)
    # Leucine du repas complet (Athlète, 12/12/2026 : « pense bien que le repas est complet et ajoute un yaourt pour
    # éviter de saturer de viande », « on peut aussi prendre du fromage ») : la viande reste à sa dose (≈ 39 g de
    # protéines dans l'assiette) ; on compte le féculent servi à côté (au moins 0,15 g de leucine, dose d'un Jour
    # Vert) et, s'il en manque, un laitage en dessert dans l'assiette de l'Athlète seulement (50 g de skyr ≈ 0,5 g).
    dairy = 0
    while macros(portion)["leucine_g"] + (0 if complete else STARCH_LEU) < LEU_MIN and dairy < 150:
        dairy += 50
        portion = [x for x in portion if x[0] != "skyr_dessert"] + [("skyr_dessert", dairy)]
    if dairy:
        ings = list(ings) + [ing(DAIRY_NAME, dairy * yield_, store=GMS, scope="athlete")]
        steps += "\nDessert de l'Athlète, pour la leucine : %d g de skyr ou de fromage blanc (ou %s)." % (dairy, DAIRY_ALT[dairy])
    m = portion[0][1]
    supp = 25 if not complete else 20
    for i in ings:  # part famille = 4 assiettes + les restes Athlète ; supplément Athlète par repas
        if i["quantity"] == "FAM": i["quantity"] = int(round((4 + yield_ - 1) * (m - supp) / 10.0) * 10)
        if i["quantity"] == "ATH": i["quantity"] = supp * yield_
    r = {"slug": slug, "title": title, "slots": list(slots), "allowed_colors": list(colors), "office_friendly": office, "eaten_cold": cold,
         "protein_main": protein, "appliance": appliance, "prep_active_min": active, "temps_cuisson_autonome_min": auto, "batch_cooking": batch,
         "servings_famille": 4, "yield_athlete_meals": yield_, "ingredients": ings,
         "lego": {"starch_options": [] if complete else list(starch), "instructions": lego}, "crudites": crud,
         "macros_athlete": macros(portion), "steps_md": steps}
    if oven: r["oven_temp_c"] = oven
    if complete: r["starch_included"] = True
    if swap: r["cooked_veg_swap"] = swap
    if kids: r["kids_task"] = kids
    if extra: r["extra_tasks"] = extra
    if storage: r["storage"] = {"mode": storage[0], "keeps_days": storage[1], "thaw_lead_h": storage[2]}
    if reheat and not cold: r["reheat_steps"] = reheat
    if digestion: r["digestion"] = digestion
    if egg: r["egg_status"] = egg
    R.append(r)

def solo(slug, title, slot, protein, ings, portion, steps, *, colors=ALL, office=True, appliance="aucun", active=5, auto=0, yield_=1, weekly=3,
         batch=False, egg=None, cold=True, oven=None, storage=None):
    target = 39  # collation comprise : 4 prises par jour à 40 g, toutes au-dessus du seuil de leucine
    if yield_ == 1:
        portion = tune(portion, target)
        # Seuil de leucine (3,2 g) : un peu plus de la protéine principale si besoin, sans dépasser 42 g de protéines.
        leu_min, p_max = LEU_MIN, P_MAX
        while macros(portion)["leucine_g"] < leu_min and macros([(portion[0][0], portion[0][1] + 5)] + list(portion[1:]))["protein_g"] <= p_max:
            portion = [(portion[0][0], portion[0][1] + 5)] + list(portion[1:])
        ings[0]["quantity"] = portion[0][1] if ings[0]["unit"] != "piece" else ings[0]["quantity"]
    r = {"slug": slug, "title": title, "slots": [slot], "allowed_colors": list(colors), "office_friendly": office, "eaten_cold": cold,
         "protein_main": protein, "appliance": appliance, "prep_active_min": active, "temps_cuisson_autonome_min": auto, "batch_cooking": batch,
         "servings_famille": 1, "yield_athlete_meals": yield_, "weekly_max": weekly, "ingredients": ings,
         "macros_athlete": macros(portion), "steps_md": steps}
    if egg: r["egg_status"] = egg
    if oven: r["oven_temp_c"] = oven
    if storage: r["storage"] = {"mode": storage[0], "keeps_days": storage[1], "thaw_lead_h": storage[2]}
    R.append(r)

FC, GF, PI, GMS = "ferme_collonges", "grand_frais", "picard", "gms"
WEB = "en_ligne"  # introuvable en grande surface (whey)
# Vapeur au Monsieur Cuisine : ~10 min de montée en vapeur (1 L d'eau) + 20 min pour 600 à 800 g.
varoma = lambda label: [{"label": label, "appliance": "monsieur_cuisine", "prep_active_min": 5, "temps_cuisson_autonome_min": 30}]

# ---------------- Déjeuners / dîners (famille + supplément athlète ; dîner J → boîte J+1) ----------------
main("poulet-airfry-paprika-citron", "Poulet Air Fry paprika-citron, brocoli vapeur", "poulet", "air_fry",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("brocoli", 800), ing("citron", 1, "piece"),
   ing("paprika doux", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 200), ("huile", 5)],
  "1. Mariner le poulet 10 min : paprika, jus de citron, huile, sel.\n2. Air Fry 200 °C, 16 à 18 min en retournant à mi-cuisson.\n3. Pendant ce temps, brocoli au Varoma 20 min.\n4. Trancher, répartir, mettre en boîtes.",
  oven=200, auto=18, extra=varoma("Brocoli vapeur (Varoma)"), kids="Presser le citron et badigeonner la marinade", starch=("riz_basmati", "quinoa"))
main("boeuf-saute-wok-poivrons", "Bœuf sauté au wok, poivrons et oignons", "boeuf", "wok_inox",
  [ing("rumsteck en lanières", "FAM", store=FC), ing("rumsteck en lanières", "ATH", store=FC, scope="athlete"), ing("poivrons", 600), ing("oignons", 200),
   ing("sauce soja", 40, "ml", GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("rumsteck", 175), ("legume", 150), ("oignon", 40), ("soja", 10), ("huile", 5)],
  "1. Émincer poivrons et oignons.\n2. Saisir le bœuf 2 min à feu vif dans le wok, réserver.\n3. Sauter les légumes 5 min, remettre le bœuf, sauce soja.\n4. Servir aussitôt ; boîtes pour le lendemain.",
  active=20, auto=0, batch=False, kids="Équeuter les poivrons", starch=("riz_basmati", "pates_semi_completes"))
main("emince-dinde-moutarde-champignons", "Émincé de dinde à la moutarde et aux champignons", "dinde", "poele_fonte",
  [ing("escalopes de dinde", "FAM", store=FC), ing("escalopes de dinde", "ATH", store=FC, scope="athlete"), ing("champignons de Paris", 500), ing("haricots verts", 600, store=PI),
   ing("moutarde à l'ancienne", 40, store=GMS), ing("crème légère 15 %", 150, "ml", GMS)],
  [("dinde", 165), ("champignon", 100), ("legume", 150), ("moutarde", 8), ("creme15", 30)],
  "1. Dorer la dinde émincée à la poêle fonte, 6 min.\n2. Ajouter les champignons, 5 min.\n3. Moutarde + crème, laisser épaissir 3 min.\n4. Haricots verts au Varoma 20 min.",
  active=20, auto=5, batch=False, extra=varoma("Haricots verts vapeur (Varoma)"), kids="Essuyer et couper les champignons", starch=("pates_semi_completes", "riz_basmati"))
main("crevettes-ail-persil-courgettes", "Crevettes sautées ail-persil, courgettes", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("courgettes", 800), ing("ail", 3, "piece"),
   ing("persil", 1, "piece"), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("crevettes", 190), ("legume", 200), ("huile", 5)],
  "1. Décongeler les crevettes la veille au réfrigérateur.\n2. Sauter les courgettes en demi-lunes 6 min, réserver.\n3. Crevettes 3 min à feu vif avec l'ail, persil haché.\n4. Mélanger et servir.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes (ou froid en salade)", kids="Effeuiller le persil", starch=("riz_basmati", "semoule"))
main("bolognaise-boeuf-5", "Bolognaise maison au bœuf 5 %", "boeuf", "monsieur_cuisine",
  [ing("steak haché 5 %", "FAM", store=FC), ing("steak haché 5 %", "ATH", store=FC, scope="athlete"), ing("coulis de tomate", 700, store=GMS), ing("carottes", 300),
   ing("oignons", 150), ing("parmesan râpé", 40, store=GMS)],
  [("boeuf5", 170), ("coulis", 150), ("carotte", 60), ("oignon", 30), ("parmesan", 8)],
  "1. Mixer carottes et oignons au Monsieur Cuisine, faire revenir 5 min.\n2. Ajouter la viande, 5 min.\n3. Coulis, 20 min à 100 °C, vitesse 1.\n4. Répartir, parmesan au moment de servir.",
  active=15, auto=25, yield_=3, storage=("congelateur", 60, 12), kids="Éplucher les carottes", starch=("pates_semi_completes",), lego="Pâtes pesées cuites à part selon la couleur du jour")
main("chili-doux-boeuf-haricots", "Chili doux au bœuf et haricots rouges", "boeuf", "cocotte_doufeu",
  [ing("bœuf à braiser maigre", "FAM", store=FC), ing("bœuf à braiser maigre", "ATH", store=FC, scope="athlete"), ing("haricots rouges cuits", 500, store=GMS),
   ing("tomates concassées", 800, store=GMS), ing("poivrons", 300), ing("oignons", 150), ing("cumin", 5, store=GMS, pantry=True)],
  [("rumsteck", 170), ("haricots_rouges", 100), ("tomate", 160), ("legume", 60), ("oignon", 30)],
  "1. Saisir le bœuf en cubes dans la Doufeu.\n2. Ajouter oignons, poivrons, tomates, cumin.\n3. Couvercle rempli de glaçons, 2 h à feu doux.\n4. Haricots rouges 15 min avant la fin.",
  active=20, auto=120, yield_=3, storage=("congelateur", 60, 12), kids="Rincer les haricots rouges", starch=("riz_basmati",))
main("boulettes-dinde-sauce-tomate", "Boulettes de dinde au four, sauce tomate", "dinde", "four_180",
  [ing("dinde hachée", "FAM", store=FC), ing("dinde hachée", "ATH", store=FC, scope="athlete"), ing("flocons d'avoine", 60, store=GMS, pantry=True), ing("coulis de tomate", 500, store=GMS),
   ing("courgettes", 600), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("dinde", 170), ("avoine", 12), ("coulis", 110), ("legume", 150)],
  "1. Mélanger dinde hachée, flocons d'avoine mixés, herbes, sel.\n2. Former 20 boulettes, four 180 °C 18 min.\n3. Courgettes rôties sur la seconde plaque (Dual Cook).\n4. Napper de coulis chaud.",
  oven=180, active=20, auto=18, yield_=3, storage=("congelateur", 60, 12), kids="Rouler les boulettes", starch=("pates_semi_completes", "semoule"))
main("papillote-poulet-citron-courgettes", "Papillote de poulet citron-courgettes", "poulet", "four_180",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("courgettes", 700), ing("citron", 2, "piece"),
   ing("tomates cerises", 300), ing("thym", 1, "piece", pantry=True)],
  [("poulet", 170), ("legume", 175), ("tomate", 75)],
  "1. Une papillote par personne : poulet, rondelles de courgette, tomates cerises, citron, thym.\n2. Fermer hermétiquement.\n3. Four 180 °C, 25 min.\n4. Très pauvre en graisses : idéal avant une grosse séance.",
  oven=180, active=15, auto=25, kids="Garnir sa propre papillote", starch=("riz_basmati", "pomme_de_terre"))
main("moules-marinieres-legeres", "Moules marinières légères", "moules", "monsieur_cuisine",
  [ing("moules de bouchot", 3300, store=GF), ing("échalotes", 4, "piece"), ing("vin blanc sec", 150, "ml", GMS),
   ing("persil", 1, "piece"), ing("salade verte", 1, "piece")],
  [("moules", 240), ("oignon", 30), ("vin_blanc", 30), ("salade", 60)],
  "1. Gratter et rincer les moules.\n2. Échalotes + vin blanc au Monsieur Cuisine, puis moules au Varoma 12 min.\n3. Persil haché, servir aussitôt.\n4. Ta part : environ 900 g de moules avec leurs coquilles, soit 240 g de chair cuite (la chair fait un quart à un tiers du poids).\n5. Ne se garde pas : dîner du jour uniquement.",
  slots=("diner",), yield_=1, office=False, active=20, auto=12, batch=False, storage=None, reheat=None, crud=True, swap="Courgettes vapeur (Varoma)",
  kids="Trier les moules ouvertes", starch=("pomme_de_terre",), lego="Pommes de terre vapeur pesées à part (frites maison Air Fry pour les enfants)")
main("gratin-jambon-brocoli-skyr", "Gratin de jambon et brocoli, sauce skyr-emmental", "jambon", "four_180",
  [ing("jambon blanc supérieur dégraissé", "FAM", store=GMS), ing("jambon blanc supérieur dégraissé", "ATH", store=GMS, scope="athlete"), ing("brocoli", 900), ing("skyr 0 %", 400, store=GMS),
   ing("emmental râpé", 100, store=GMS), ing("moutarde", 15, store=GMS, pantry=True)],
  [("jambon", 155), ("legume", 200), ("skyr", 80), ("emmental", 18)],
  "1. Brocoli vapeur 10 min.\n2. Rouler le jambon autour des fleurettes, ranger dans le plat.\n3. Napper de skyr détendu à la moutarde, emmental.\n4. Four 180 °C, 20 min.",
  oven=180, active=15, auto=20, kids="Rouler le jambon autour du brocoli", starch=("pomme_de_terre", "pates_semi_completes"))
main("saute-porc-gingembre-carottes", "Sauté de porc au gingembre et carottes", "porc", "wok_inox",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("carottes", 600), ing("pois gourmands", 300, store=PI),
   ing("gingembre frais", 20), ing("sauce soja", 40, "ml", GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("porc_filet", 180), ("carotte", 120), ("legume", 60), ("soja", 10), ("huile", 4)],
  "1. Émincer le porc, tailler les carottes en bâtonnets.\n2. Saisir le porc 3 min, réserver.\n3. Carottes et pois gourmands 6 min, gingembre râpé.\n4. Remettre le porc, sauce soja.",
  active=20, auto=0, batch=False, kids="Écosser les pois gourmands", starch=("riz_basmati", "quinoa"))
main("burger-bowl-boeuf", "Burger bowl : steak haché 5 %, crudités et cornichons", "boeuf", "poele_fonte",
  [ing("steak haché 5 %", "FAM", store=FC), ing("steak haché 5 %", "ATH", store=FC, scope="athlete"), ing("tomates", 500), ing("salade verte", 1, "piece"),
   ing("cornichons", 100, store=GMS, pantry=True), ing("emmental râpé", 60, store=GMS)],
  [("boeuf5", 165), ("tomate", 120), ("salade", 60), ("emmental", 12)],
  "1. Cuire les steaks à la poêle fonte, 3 min par face.\n2. Dresser les bols : salade, tomates, cornichons.\n3. Émietter le steak chaud, emmental.\n4. Sauce : skyr + moutarde (facultatif).",
  active=15, auto=0, batch=False, crud=True, swap="Courgettes poêlées à la place des crudités", kids="Dresser son bol", starch=("pomme_de_terre", "patate_douce"), lego="Pommes de terre ou patate douce rôties pesées à part")
main("bowl-dinde-lentilles-legumes-rotis", "Bowl de dinde, lentilles et légumes rôtis", "dinde", "four_180",
  [ing("escalopes de dinde", "FAM", store=FC), ing("escalopes de dinde", "ATH", store=FC, scope="athlete"), ing("carottes", 400), ing("courgettes", 400),
   ing("oignons rouges", 150), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("dinde", 165), ("carotte", 80), ("legume", 100), ("oignon", 30), ("huile", 5)],
  "1. Légumes en dés, huile, sel : four 180 °C 30 min.\n2. Dinde en aiguillettes sur la seconde plaque, 15 min.\n3. Assembler en bols avec les lentilles.\n4. Se mange chaud ou froid.",
  oven=180, active=15, auto=30, cold=True, kids="Mélanger les légumes avec l'huile", starch=("lentilles", "quinoa"), lego="Lentilles ou quinoa pesés cuits à part")
# ---------------- Plats « gros batch » : ≤ 15 min de travail, cuisson autonome, 1 dîner + 2 boîtes ----------------
main("effiloche-poulet-tomate-doufeu", "Effiloché de poulet à la tomate et au paprika (Doufeu)", "poulet", "cocotte_doufeu",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("coulis de tomate", 500, store=GMS),
   ing("poivrons en lanières surgelés", 600, store=PI), ing("oignons émincés surgelés", 200, store=PI), ing("paprika doux", 5, store=GMS, pantry=True)],
  [("poulet", 170), ("coulis", 100), ("legume", 120), ("oignon", 40)],
  "1. Tout mettre dans la Doufeu : filets entiers, coulis, poivrons et oignons encore surgelés, paprika, sel.\n2. Couvercle rempli de glaçons, 1 h 30 à feu doux, sans surveillance.\n3. Effilocher à la fourchette dans la sauce.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=90, yield_=3, storage=("congelateur", 60, 12), kids="Effilocher le poulet à la fourchette", starch=("riz_basmati", "pates_semi_completes"))
main("roti-dinde-basse-temp-herbes", "Rôti de dinde basse température aux herbes, haricots verts", "dinde", "four_basse_temp",
  [ing("rôti de filet de dinde", "FAM", store=FC), ing("rôti de filet de dinde", "ATH", store=FC, scope="athlete"), ing("haricots verts extra-fins surgelés", 900, store=PI),
   ing("moutarde à l'ancienne", 30, store=GMS), ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("dinde", 165), ("legume", 200), ("moutarde", 6), ("huile", 4)],
  "1. Badigeonner le rôti de moutarde, herbes, huile, sel.\n2. Four 100 °C, 2 h (sonde : 68 °C à cœur), sans surveillance.\n3. Laisser reposer, trancher finement.\n4. Haricots verts réchauffés le jour même (3 min au micro-ondes). Se mange chaud ou froid.",
  oven=100, active=10, auto=120, yield_=3, cold=True, storage=("sous_vide", 5, 0), kids="Badigeonner le rôti au pinceau", starch=("pomme_de_terre", "riz_basmati"))
main("plaque-poulet-legumes-rotis", "Poulet et légumes rôtis sur une seule plaque", "poulet", "four_180",
  [ing("aiguillettes de poulet", "FAM", store=FC), ing("aiguillettes de poulet", "ATH", store=FC, scope="athlete"), ing("courgettes", 500), ing("poivrons", 400),
   ing("oignons rouges", 150), ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 220), ("oignon", 30), ("huile", 5)],
  "1. Légumes en gros morceaux sur la plaque, huile, herbes, sel.\n2. Poser les aiguillettes par-dessus.\n3. Four 200 °C, 30 min, sans y toucher.\n4. Répartir : un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=10, auto=30, yield_=3, kids="Mélanger les légumes avec l'huile, à la main", starch=("riz_basmati", "quinoa"))
main("boeuf-carottes-doufeu", "Bœuf mijoté aux carottes (Doufeu)", "boeuf", "cocotte_doufeu",
  [ing("bœuf à braiser maigre en cubes", "FAM", store=FC), ing("bœuf à braiser maigre en cubes", "ATH", store=FC, scope="athlete"), ing("carottes en rondelles surgelées", 1000, store=PI),
   ing("oignons émincés surgelés", 200, store=PI), ing("tomates concassées", 400, store=GMS), ing("thym", 1, "piece", pantry=True)],
  [("boeuf_braiser", 180), ("carotte", 200), ("oignon", 40), ("tomate", 80)],
  "1. Saisir le bœuf 5 min dans la Doufeu.\n2. Ajouter carottes et oignons encore surgelés, tomates, thym, un verre d'eau.\n3. Couvercle rempli de glaçons, 3 h à feu doux, sans surveillance.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=15, auto=180, yield_=3, storage=("congelateur", 60, 12), kids="Remplir le couvercle de glaçons", starch=("pomme_de_terre", "pates_semi_completes"))
main("mijote-dinde-champignons-monsieur-cuisine", "Mijoté de dinde aux champignons (Monsieur Cuisine)", "dinde", "monsieur_cuisine",
  [ing("sauté de dinde en cubes", "FAM", store=FC), ing("sauté de dinde en cubes", "ATH", store=FC, scope="athlete"), ing("champignons émincés surgelés", 600, store=PI),
   ing("oignons émincés surgelés", 150, store=PI), ing("crème légère 15 %", 150, "ml", GMS), ing("moutarde", 20, store=GMS, pantry=True)],
  [("dinde", 165), ("champignon", 130), ("oignon", 30), ("creme15", 30), ("moutarde", 5)],
  "1. Oignons 3 min dans le bol, puis la dinde 5 min.\n2. Ajouter les champignons encore surgelés : 25 min à 100 °C, sens inverse, vitesse 1.\n3. Crème et moutarde en fin de cuisson.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=30, yield_=3, storage=("congelateur", 60, 12), kids="Verser les champignons dans le bol", starch=("riz_basmati", "pates_semi_completes"))
main("emince-porc-tomate-poivrons-monsieur-cuisine", "Émincé de porc à la tomate et aux poivrons (Monsieur Cuisine)", "porc", "monsieur_cuisine",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("poivrons en lanières surgelés", 600, store=PI),
   ing("tomates concassées", 400, store=GMS), ing("oignons émincés surgelés", 150, store=PI), ing("paprika doux", 5, store=GMS, pantry=True)],
  [("porc_filet", 180), ("legume", 130), ("tomate", 90), ("oignon", 30)],
  "1. Oignons 3 min dans le bol, puis le porc émincé 5 min.\n2. Ajouter poivrons encore surgelés, tomates, paprika : 30 min à 100 °C, sens inverse, vitesse 1.\n3. Rectifier l'assaisonnement.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=35, yield_=3, storage=("congelateur", 60, 12), kids="Verser les poivrons dans le bol", starch=("riz_basmati", "semoule"))
# Porc et bœuf « gros batch » (audit par scénarios, décembre 2026) : l'alternance des protéines tient aussi les soirs
# serrés. Four ou sauteuse à couvert (ni Doufeu ni Monsieur Cuisine, déjà très demandés), réchauffés le soir : 0 min de cuisine.
main("roti-porc-pommes-oignons-four", "Filet mignon de porc rôti aux pommes et aux oignons", "porc", "four_180",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("pommes", 400), ing("oignons rouges", 250),
   ing("moutarde à l'ancienne", 20, store=GMS, pantry=True), ing("thym", 1, "piece", pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("porc_filet", 180), ("pomme", 60), ("oignon", 40), ("huile", 3)],
  "1. Pommes et oignons en quartiers dans un plat, huile, thym, sel.\n2. Filets mignons entiers badigeonnés de moutarde, posés par-dessus.\n3. Four 180 °C, 35 min (sonde : 63 °C à cœur), sans y toucher ; reposer 5 min, trancher.\n4. Un dîner + deux boîtes (sous vide, 5 jours).",
  oven=180, active=10, auto=35, yield_=3, storage=("sous_vide", 5, 0), kids="Badigeonner le porc de moutarde au pinceau", starch=("pomme_de_terre", "riz_basmati", "semoule"))
main("plaque-porc-paprika-legumes-rotis", "Porc au paprika et légumes rôtis sur une seule plaque", "porc", "four_180",
  [ing("filet mignon de porc en médaillons", "FAM", store=FC), ing("filet mignon de porc en médaillons", "ATH", store=FC, scope="athlete"), ing("courgettes", 500),
   ing("poivrons", 400), ing("oignons rouges", 150), ing("paprika fumé", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("porc_filet", 180), ("legume", 220), ("oignon", 30), ("huile", 5)],
  "1. Légumes en gros morceaux sur la plaque, huile, sel.\n2. Médaillons de porc roulés dans le paprika, posés par-dessus.\n3. Four 200 °C, 25 min, sans y toucher.\n4. Répartir : un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=10, auto=25, yield_=3, kids="Rouler le porc dans le paprika", starch=("riz_basmati", "quinoa", "semoule"))
main("mijote-porc-carottes-thym-four", "Mijoté de porc aux carottes et au thym, au four", "porc", "four_180",
  [ing("sauté de porc maigre en cubes", "FAM", store=FC), ing("sauté de porc maigre en cubes", "ATH", store=FC, scope="athlete"), ing("carottes en rondelles surgelées", 1000, store=PI),
   ing("oignons émincés surgelés", 200, store=PI), ing("bouillon de volaille", 300, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("porc_filet", 180), ("carotte", 200), ("oignon", 40)],
  "1. Tout mettre dans un plat à four avec couvercle : porc, carottes et oignons encore surgelés, bouillon, thym, sel.\n2. Four 180 °C, 1 h à couvert, sans surveillance.\n3. Rectifier l'assaisonnement.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  oven=180, active=10, auto=60, yield_=3, storage=("congelateur", 60, 12), kids="Verser les carottes dans le plat", starch=("pomme_de_terre", "riz_basmati", "pates_semi_completes"))
main("boulettes-boeuf-four-sauce-tomate", "Boulettes de bœuf au four, sauce tomate", "boeuf", "four_180",
  [ing("bœuf haché 5 % MG", "FAM", store=FC), ing("bœuf haché 5 % MG", "ATH", store=FC, scope="athlete"), ing("coulis de tomate", 700, store=GMS),
   ing("oignons émincés surgelés", 150, store=PI), ing("flocons d'avoine", 40, store=GMS, pantry=True), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("boeuf5", 165), ("coulis", 120), ("oignon", 25), ("avoine", 7)],
  "1. Mélanger bœuf, flocons d'avoine, herbes, sel ; former des boulettes (les flocons servent de liant).\n2. Coulis et oignons dans un plat, boulettes par-dessus.\n3. Four 200 °C, 20 min, sans y toucher.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  oven=200, active=15, auto=20, yield_=3, storage=("congelateur", 60, 12), kids="Rouler les boulettes", starch=("pates_semi_completes", "riz_basmati", "semoule"))
main("poelee-boeuf-hache-haricots-verts-tomate", "Poêlée de bœuf haché, haricots verts et tomate", "boeuf", "poele_fonte",
  [ing("bœuf haché 5 % MG", "FAM", store=FC), ing("bœuf haché 5 % MG", "ATH", store=FC, scope="athlete"), ing("haricots verts extra-fins surgelés", 900, store=PI),
   ing("tomates concassées", 400, store=GMS), ing("oignons émincés surgelés", 150, store=PI), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("boeuf5", 165), ("legume", 200), ("tomate", 90), ("oignon", 25)],
  "1. Sauteuse très chaude, sans matière grasse : bœuf haché 5 min en égrenant.\n2. Ajouter oignons et haricots verts encore surgelés, tomates, herbes, sel.\n3. Couvrir, 15 min à feu doux, sans surveillance.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=15, yield_=3, storage=("congelateur", 60, 12), kids="Verser les haricots verts dans la sauteuse", starch=("riz_basmati", "pomme_de_terre", "pates_semi_completes"))

# Plats complets (féculent inclus) — 2 créneaux par semaine au plus
main("hachis-parmentier-patate-douce", "Hachis parmentier léger à la patate douce", "boeuf", "four_180",
  [ing("steak haché 5 %", "FAM", store=FC), ing("steak haché 5 %", "ATH", store=FC, scope="athlete"), ing("patate douce", 1350), ing("oignons", 150),
   ing("lait demi-écrémé", 100, "ml", GMS), ing("emmental râpé", 60, store=GMS)],
  [("boeuf5", 165), ("patate_douce", 265), ("oignon", 30), ("lait", 20), ("emmental", 12)],
  "1. Patate douce vapeur 20 min, écraser avec le lait.\n2. Faire revenir oignons et viande.\n3. Monter : viande, purée, emmental.\n4. Four 180 °C, 20 min. Portion Athlète : environ 1/5 du plat + supplément.",
  oven=180, active=25, auto=20, complete=True, lego="1/5 du plat (purée incluse) ; Jour Rouge : ajouter 1 tranche de pain complet", storage=("congelateur", 60, 12), kids="Écraser la purée")
main("pizza-familiale-skyr-jambon", "Pizza familiale pâte au skyr, jambon-champignons", "jambon", "four_180",
  [ing("jambon blanc supérieur dégraissé", 300, store=GMS), ing("jambon blanc supérieur dégraissé", 20, store=GMS, scope="athlete"), ing("farine T65", 400, store=GMS, pantry=True),
   ing("skyr 0 %", 400, store=GMS), ing("levure chimique", 1, "piece", GMS, pantry=True), ing("coulis de tomate", 250, store=GMS), ing("champignons de Paris", 250), ing("mozzarella", 250, store=GMS)],
  [("jambon", 80), ("farine", 80), ("skyr", 80), ("coulis", 50), ("champignon", 50), ("mozzarella", 45)],
  "1. Pétrir farine, skyr, levure, sel (KitchenAid, 3 min) : pâte sans repos.\n2. Étaler 2 pizzas, coulis, jambon, champignons, mozzarella.\n3. Four 220 °C, 12 min (deux niveaux Dual Cook).\n4. Part Athlète : 1/5 des pizzas + jambon supplémentaire.",
  oven=220, active=20, auto=12, slots=("diner",), yield_=1, office=False, batch=False, complete=True, storage=None, reheat=None,
  lego="2 grandes parts + salade verte ; Jour Rouge : 3 parts", kids="Étaler la pâte et garnir sa pizza")
main("wraps-poulet-crudites", "Wraps de poulet, crudités et sauce skyr", "poulet", "air_fry",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("wraps au blé complet", 8, "piece", GMS), ing("carottes râpées", 300),
   ing("salade verte", 1, "piece"), ing("skyr 0 %", 200, store=GMS), ing("maïs doux", 150, store=GMS)],
  [("poulet", 150), ("wrap", 120), ("carotte", 60), ("salade", 40), ("skyr", 40), ("mais", 30)],
  "1. Poulet en aiguillettes, Air Fry 200 °C 12 min.\n2. Sauce : skyr, citron, herbes.\n3. Garnir 2 wraps par adulte : crudités, poulet, sauce.\n4. Rouler serré dans du papier : parfait en boîte bureau.",
  oven=200, active=15, auto=12, slots=("dejeuner", "diner"), cold=True, complete=True, crud=True, swap="Courgettes grillées à la place des crudités",
  lego="2 wraps garnis ; Jour Rouge : 3 wraps", storage=("frigo", 2, 0), kids="Garnir et rouler les wraps")

# ---------------- Bases du batch (étape 6) : protéines nature, légumes, sauces ----------------
# Macros pour 100 g cuits, calculées sur la fournée entière ; chaque base est enregistrée dans C sous
# son slug pour calculer les plats d'assemblage qui l'utilisent.
def base(slug, title, btype, appliance, ings, comp, yield_g, steps, *, protein="mixte", oven=None, active=10, auto=20,
         storage=("sous_vide", 5, 0), extra=None, kids=None):
    p = sum(C[k][0] * g / 100 for k, g in comp); c = sum(C[k][1] * g / 100 for k, g in comp); f = sum(C[k][2] * g / 100 for k, g in comp)
    per = (p * 100 / yield_g, c * 100 / yield_g, f * 100 / yield_g)
    C[slug] = per
    r = {"slug": slug, "title": title, "kind": "base", "base_type": btype, "base_yield_g": yield_g, "slots": [], "allowed_colors": ALL,
         "protein_main": protein, "appliance": appliance, "prep_active_min": active, "temps_cuisson_autonome_min": auto, "batch_cooking": True,
         "servings_famille": 4, "ingredients": ings,
         "macros_athlete": {"protein_g": round(per[0], 1), "carbs_g": round(per[1], 1), "fat_g": round(per[2], 1)},
         "storage": {"mode": storage[0], "keeps_days": storage[1], "thaw_lead_h": storage[2]}, "steps_md": steps}
    if oven: r["oven_temp_c"] = oven
    if extra: r["extra_tasks"] = extra
    if kids: r["kids_task"] = kids
    R.append(r)

C.update({"olives": (1, 3, 25), "capres": (2, 5, 1), "champignon_sec": (3, 1, 0.3), "bouillon": (0.5, 0.5, 0.2), "ananas": (0.5, 12, 0.1),
          "maizena": (0, 88, 0), "concentre": (4.5, 15, 0.5), "vinaigre": (0, 1, 0), "basilic": (3, 3, 0.6), "ail": (6, 30, 0.5),
          "huile_colza": (0, 0, 100), "echine": (20, 0, 7)})

base("base-poulet-roti-nature", "Poulet rôti nature (base)", "proteine", "four_180",
  [ing("filets de poulet", 2000, store=FC), ing("huile d'olive", 20, "ml", GMS, pantry=True), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("poulet", 2000), ("huile", 20)], 1500,
  "1. Filets entiers sur une plaque, huile, herbes, sel.\n2. Four 180 °C, 22 à 25 min (sonde : 72 °C à cœur), sans dessécher.\n3. Laisser tiédir, effilocher ou trancher.\n4. Peser, mettre sous vide par repas (FoodSaver) ; au-delà de J+3, congélateur.",
  protein="poulet", oven=180, active=10, auto=25, kids="Effilocher le poulet à la fourchette")
base("base-dinde-basse-temperature", "Dinde basse température nature (base)", "proteine", "four_basse_temp",
  [ing("rôti de filet de dinde", 1600, store=FC), ing("huile d'olive", 15, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("dinde", 1600), ("huile", 15)], 1250,
  "1. Badigeonner le rôti d'huile, thym, sel.\n2. Four 100 °C, 1 h 45 (sonde : 68 °C à cœur), sans surveillance : la chair reste moelleuse au réchauffage.\n3. Reposer 10 min, trancher finement.\n4. Peser, mettre sous vide par repas ; au-delà de J+3, congélateur.",
  protein="dinde", oven=100, active=5, auto=105, kids="Badigeonner le rôti au pinceau")
base("base-porc-effiloche", "Porc effiloché nature, cuisson lente (base)", "proteine", "cocotte_doufeu",
  [ing("échine de porc dégraissée", 1500, store=FC), ing("oignons émincés surgelés", 150, store=PI), ing("bouillon de volaille", 300, "ml", GMS, pantry=True)],
  [("echine", 1500), ("oignon", 150), ("bouillon", 300)], 1050,
  "1. Saisir l'échine 5 min dans la Doufeu.\n2. Oignons encore surgelés, bouillon ; couvercle rempli de glaçons, 3 h à feu doux.\n3. Effilocher, dégraisser le jus.\n4. Peser avec un peu de jus, mettre sous vide par repas ; au-delà de J+3, congélateur.",
  protein="porc", active=10, auto=180, kids="Remplir le couvercle de glaçons")
base("base-legumes-vapeur-fondants", "Légumes vapeur fondants : carottes, courgettes, haricots verts (base)", "legume", "monsieur_cuisine",
  [ing("carottes en rondelles surgelées", 400, store=PI), ing("courgettes", 400), ing("haricots verts extra-fins surgelés", 300, store=PI)],
  [("carotte", 400), ("legume", 700)], 1050,
  "1. Courgettes en demi-rondelles épaisses, sans peau si avant une séance dure.\n2. 1 L d'eau chaude (bouilloire) dans le bol ; Varoma : carottes et haricots encore surgelés dans le panier profond, courgettes sur le plateau. Compter 10 min de montée en vapeur puis 40 min (légumes bien tendres ; le panier plein cuit lentement). Une fournée = 1,1 kg de légumes au plus.\n3. Égoutter, laisser refroidir à découvert.\n4. Peser par repas, sous vide ; se réchauffent 2 min au micro-ondes.",
  active=10, auto=50, kids="Couper les courgettes (couteau à bout rond)")
base("base-legumes-wok-precuits", "Légumes pour le wok, précuits croquants : brocoli, poivrons, pois gourmands (base)", "legume", "monsieur_cuisine",
  [ing("brocoli", 300), ing("poivrons", 300), ing("pois gourmands", 200, store=PI), ing("oignons rouges", 100)],
  [("legume", 800), ("oignon", 100)], 875,
  "1. Brocoli en petites fleurettes, poivrons et oignons en lanières.\n2. 1 L d'eau chaude (bouilloire) dans le bol ; compter 10 min de montée en vapeur, puis Varoma 6 à 8 min seulement : les légumes restent croquants. Une fournée = 900 g de légumes au plus (panier profond + plateau).\n3. Refroidir aussitôt à l'eau froide, bien égoutter.\n4. Sous vide par repas (4 jours) ; le soir, 3 min au wok avec la sauce.",
  active=15, auto=16, storage=("sous_vide", 4, 0), kids="Détacher les fleurettes de brocoli")

# Sauces sans œuf ni coco : la sauce porte l'essentiel des lipides du plat (légère avant une séance dure).
base("sauce-tomate-basilic", "Sauce tomate-basilic (base)", "sauce", "monsieur_cuisine",
  [ing("coulis de tomate", 700, store=GMS), ing("oignons", 150), ing("ail", 2, "piece"), ing("basilic", 1, "piece"), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("coulis", 700), ("oignon", 150), ("huile", 15)], 800,
  "1. Oignons et ail 5 s vitesse 5, puis 3 min à 100 °C avec l'huile.\n2. Coulis, sel : 20 min à 100 °C, vitesse 1, gobelet retiré.\n3. Basilic ciselé en fin de cuisson.\n4. Pots ou sachets de 300 g ; se congèle très bien.", active=5, auto=20)
base("sauce-provencale-olives-capres", "Sauce provençale olives-câpres (base)", "sauce", "poele_fonte",
  [ing("tomates concassées", 800, store=GMS), ing("olives noires dénoyautées", 80, store=GMS), ing("câpres", 30, store=GMS, pantry=True), ing("oignons", 150),
   ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("tomate", 800), ("olives", 80), ("capres", 30), ("oignon", 150), ("huile", 15)], 900,
  "1. Faire fondre les oignons 5 min dans l'huile.\n2. Tomates, herbes : mijoter 15 min.\n3. Olives en rondelles et câpres hors du feu.\n4. Pots de 300 g ; se congèle.", active=10, auto=15)
base("sauce-champignons-creme-legere", "Sauce champignons à la crème légère (base)", "sauce", "poele_fonte",
  [ing("champignons émincés surgelés", 600, store=PI), ing("échalotes", 3, "piece"), ing("crème légère 15 %", 200, "ml", GMS), ing("bouillon de volaille", 200, "ml", GMS, pantry=True),
   ing("thym", 1, "piece", pantry=True)],
  [("champignon", 600), ("oignon", 90), ("creme15", 200), ("bouillon", 200)], 850,
  "1. Échalotes ciselées 2 min, champignons encore surgelés jusqu'à évaporation (10 min).\n2. Bouillon, thym, réduire de moitié.\n3. Crème légère, 2 min de frémissement.\n4. Pots de 250 g (4 jours au frigo, sinon congélateur).", active=10, auto=15)
base("sauce-moutarde-ancienne", "Sauce moutarde à l'ancienne (base)", "sauce", "poele_fonte",
  [ing("moutarde à l'ancienne", 100, store=GMS), ing("crème légère 15 %", 300, "ml", GMS), ing("échalotes", 2, "piece"), ing("vin blanc sec", 100, "ml", GMS),
   ing("bouillon de volaille", 200, "ml", GMS, pantry=True)],
  [("moutarde", 100), ("creme15", 300), ("oignon", 60), ("vin_blanc", 100), ("bouillon", 200)], 650,
  "1. Échalotes ciselées, déglacer au vin blanc, réduire 3 min.\n2. Bouillon, réduire de moitié.\n3. Crème et moutarde hors du feu, sans faire bouillir.\n4. Pots de 200 g (4 jours au frigo, sinon congélateur).", active=10, auto=10)
base("sauce-teriyaki-maison", "Sauce teriyaki maison (base)", "sauce", "wok_inox",
  [ing("sauce soja", 150, "ml", GMS, pantry=True), ing("miel", 80, store=GMS, pantry=True), ing("gingembre frais", 20), ing("ail", 2, "piece"),
   ing("fécule de maïs", 20, store=GMS, pantry=True)],
  [("soja", 150), ("miel", 80), ("maizena", 20)], 500,
  "1. Soja, miel, 300 ml d'eau, gingembre et ail râpés : porter à frémissement.\n2. Fécule délayée dans un peu d'eau froide, épaissir 2 min.\n3. Refroidir.\n4. Bocal, 10 jours au frigo (riche en sel et en sucre : petites doses).", active=5, auto=8,
  storage=("frigo", 10, 0))
base("sauce-aigre-douce-ananas", "Sauce aigre-douce à l'ananas (base)", "sauce", "wok_inox",
  [ing("ananas au naturel en morceaux", 400, store=GMS), ing("concentré de tomate", 70, store=GMS, pantry=True), ing("vinaigre de cidre", 60, "ml", GMS, pantry=True),
   ing("miel", 50, store=GMS, pantry=True), ing("sauce soja", 40, "ml", GMS, pantry=True), ing("fécule de maïs", 20, store=GMS, pantry=True)],
  [("ananas", 400), ("concentre", 70), ("miel", 50), ("soja", 40), ("maizena", 20)], 650,
  "1. Mixer la moitié de l'ananas avec le jus.\n2. Chauffer avec concentré, vinaigre, miel, soja et 150 ml d'eau.\n3. Épaissir à la fécule, ajouter le reste de l'ananas en dés.\n4. Pots de 250 g ; se congèle.", active=10, auto=8)
base("sauce-barbecue-maison", "Sauce barbecue maison (base)", "sauce", "wok_inox",
  [ing("coulis de tomate", 500, store=GMS), ing("oignons", 100), ing("miel", 60, store=GMS, pantry=True), ing("vinaigre de cidre", 50, "ml", GMS, pantry=True),
   ing("moutarde", 20, store=GMS, pantry=True), ing("paprika fumé", 5, store=GMS, pantry=True)],
  [("coulis", 500), ("oignon", 100), ("miel", 60), ("moutarde", 20)], 600,
  "1. Oignons mixés très fin, 3 min à feu moyen.\n2. Coulis, miel, vinaigre, moutarde, paprika fumé.\n3. Réduire 15 min jusqu'à consistance nappante.\n4. Bocal, 7 jours au frigo ; se congèle.", active=5, auto=15)
base("sauce-poivrons-paprika-fume", "Sauce poivrons rouges et paprika fumé (base)", "sauce", "monsieur_cuisine",
  [ing("poivrons rouges en lanières surgelés", 800, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("coulis de tomate", 200, store=GMS),
   ing("paprika fumé", 5, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("legume", 800), ("oignon", 150), ("coulis", 200), ("huile", 15)], 900,
  "1. Oignons et poivrons encore surgelés, huile : 20 min à 100 °C, sens inverse, vitesse 1.\n2. Coulis, paprika fumé, sel : 5 min.\n3. Mixer 30 s vitesse 8 (sauce lisse, digeste).\n4. Pots de 300 g ; se congèle très bien.", active=5, auto=25)
base("sauce-citron-herbes", "Sauce légère citron-herbes (base)", "sauce", "monsieur_cuisine",
  [ing("bouillon de volaille", 500, "ml", GMS, pantry=True), ing("citrons", 3, "piece"), ing("fécule de maïs", 25, store=GMS, pantry=True), ing("persil", 1, "piece"),
   ing("ciboulette", 1, "piece"), ing("huile d'olive", 10, "ml", GMS, pantry=True)],
  [("bouillon", 500), ("citron", 120), ("maizena", 25), ("huile", 10)], 600,
  "1. Bouillon et jus de citron : 5 min à 100 °C.\n2. Fécule délayée, 3 min à 90 °C, vitesse 3 : la sauce nappe.\n3. Herbes ciselées et huile hors du feu.\n4. Pots de 250 g ; très pauvre en graisses : la sauce des veilles de séance dure.", active=5, auto=10)
base("pesto-basilic-amandes-colza", "Pesto basilic-amandes à l'huile de colza, sans fromage (base)", "sauce", "blender",
  [ing("basilic", 3, "piece"), ing("amandes", 60, store=GMS), ing("huile de colza", 120, "ml", GMS), ing("ail", 1, "piece"), ing("citron", 1, "piece")],
  [("basilic", 80), ("amandes", 60), ("huile_colza", 120), ("citron", 20)], 280,
  "1. Mixer basilic, amandes, ail, jus de citron et sel.\n2. Verser l'huile de colza en filet : jamais chauffée (oméga-3).\n3. Petits pots couverts d'un film d'huile, ou bacs à glaçons au congélateur.\n4. Toujours ajouté hors du feu, sur l'assiette.", active=10, auto=0,
  storage=("frigo", 5, 0))

# ---------------- Plats d'assemblage (étape 6) : bases du batch + finition du soir ≤ 10 min ----------------
# Finition le soir même (dîner) ou la veille au soir (boîte bureau) ; 1 dîner + 2 boîtes dans la semaine.
def assembly(slug, title, protein, appliance, pbase, veg, sauce, sauce_g, steps, *, active=8, starch=("quinoa", "pates_semi_completes", "riz_basmati"),
             kids=None, cold=False, digestion=None, extra_portion=(), yield_=3):
    ings = [ing(TITLES[pbase], "FAM", store=GMS, base=pbase), ing(TITLES[pbase], "ATH", store=GMS, scope="athlete", base=pbase),
            ing(TITLES[veg], 150 * (3 + yield_), store=GMS, base=veg), ing(TITLES[sauce], sauce_g * (3 + yield_), store=GMS, base=sauce)]
    main(slug, title, protein, appliance, ings, [(pbase, 110), (veg, 150), (sauce, sauce_g), *extra_portion], steps,
         active=active, auto=0, batch=False, starch=starch, kids=kids, cold=cold, digestion=digestion, yield_=yield_,
         reheat="2 min 30 au micro-ondes, couvert (sauce comprise)")

TITLES = {r["slug"]: r["title"].replace(" (base)", "").split(" : ")[0].split(",")[0].lower() for r in R if r.get("kind") == "base"}
P, D, E = "base-poulet-roti-nature", "base-dinde-basse-temperature", "base-porc-effiloche"
V, W = "base-legumes-vapeur-fondants", "base-legumes-wok-precuits"
assembly("poulet-tomate-basilic-legumes-vapeur", "Poulet effiloché sauce tomate-basilic, légumes vapeur", "poulet", "poele_fonte", P, V, "sauce-tomate-basilic", 60,
  "1. Chauffer la sauce tomate 2 min à la sauteuse.\n2. Ajouter le poulet effiloché, 4 min à couvert.\n3. Légumes vapeur 2 min au micro-ondes.\n4. Boîte bureau : tout dans la même boîte, la veille au soir.",
  kids="Effilocher le poulet")
assembly("poulet-teriyaki-legumes-wok", "Poulet teriyaki et légumes croquants au wok", "poulet", "wok_inox", P, W, "sauce-teriyaki-maison", 35,
  "1. Wok très chaud, légumes précuits 3 min.\n2. Poulet tranché et sauce teriyaki, 2 min en remuant.\n3. Graines de sésame (facultatif).\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati", "quinoa"), kids="Verser la sauce et remuer")
assembly("dinde-sauce-champignons-legumes-vapeur", "Dinde fondante sauce champignons, légumes vapeur", "dinde", "poele_fonte", D, V, "sauce-champignons-creme-legere", 60,
  "1. Chauffer la sauce champignons 2 min.\n2. Tranches de dinde dans la sauce, 3 min à couvert, sans bouillir.\n3. Légumes vapeur 2 min au micro-ondes.\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati", "pates_semi_completes"))
assembly("dinde-citron-herbes-legumes-vapeur", "Dinde citron-herbes et légumes vapeur (léger)", "dinde", "poele_fonte", D, V, "sauce-citron-herbes", 60,
  "1. Chauffer la sauce citron-herbes 2 min.\n2. Tranches de dinde dans la sauce, 3 min à couvert.\n3. Légumes vapeur 2 min au micro-ondes.\n4. Très pauvre en graisses : le plat des veilles de séance dure.",
  starch=("riz_basmati", "patate_douce"), digestion="douce")
assembly("porc-effiloche-barbecue-legumes-vapeur", "Porc effiloché sauce barbecue, légumes vapeur", "porc", "poele_fonte", E, V, "sauce-barbecue-maison", 40,
  "1. Porc effiloché et sauce barbecue à la sauteuse, 5 min.\n2. Légumes vapeur 2 min au micro-ondes.\n3. Version wrap pour les enfants (facultatif).\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati", "patate_douce"), kids="Mélanger le porc et la sauce")
assembly("porc-aigre-doux-ananas-legumes-wok", "Porc aigre-doux à l'ananas, légumes croquants au wok", "porc", "wok_inox", E, W, "sauce-aigre-douce-ananas", 60,
  "1. Wok très chaud, légumes précuits 3 min.\n2. Porc effiloché et sauce aigre-douce, 3 min.\n3. Servir aussitôt.\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati",))
assembly("dinde-moutarde-ancienne-legumes-vapeur", "Dinde à la moutarde à l'ancienne, légumes vapeur", "dinde", "poele_fonte", D, V, "sauce-moutarde-ancienne", 40,
  "1. Tiédir la sauce moutarde 2 min sans bouillir.\n2. Tranches de dinde, 3 min à couvert.\n3. Légumes vapeur 2 min au micro-ondes.\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati", "pomme_de_terre", "pates_semi_completes"))
assembly("poulet-provencale-legumes-vapeur", "Poulet à la provençale, olives et câpres", "poulet", "poele_fonte", P, V, "sauce-provencale-olives-capres", 60,
  "1. Chauffer la sauce provençale 2 min.\n2. Poulet effiloché, 4 min à couvert.\n3. Légumes vapeur 2 min au micro-ondes.\n4. Boîte bureau : assembler la veille au soir.",
  starch=("riz_basmati", "semoule"))
assembly("bowl-poulet-pesto-legumes-vapeur", "Bowl tiède poulet, légumes vapeur et pesto basilic-colza", "poulet", "aucun", P, V, "pesto-basilic-amandes-colza", 15,
  "1. Poulet et légumes vapeur 2 min au micro-ondes (ou froids).\n2. Pesto ajouté sur l'assiette, jamais chauffé.\n3. Féculent tiède à côté.\n4. Boîte bureau : pesto dans un petit pot à part.",
  active=5, cold=True, starch=("riz_basmati", "quinoa", "pates_semi_completes"))

# ---------------- Petits-déjeuners (Athlète seule, 35–40 g de protéines) ----------------
solo("skyr-bowl-avoine-fruits-rouges", "Skyr bowl avoine et fruits rouges", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 330, store=GMS, scope="athlete"), ing("flocons d'avoine", 40, store=GMS, scope="athlete"), ing("fruits rouges surgelés", 100, store=PI, scope="athlete"), ing("amandes", 10, store=GMS, scope="athlete")],
  [("skyr", 330), ("avoine", 40), ("fruits_rouges", 100), ("amandes", 10)],
  "1. Skyr dans une boîte.\n2. Flocons d'avoine, fruits rouges, amandes.\n3. Se prépare la veille pour le bureau.", colors=("vert", "jaune"))
solo("fromage-blanc-pomme-avoine-amandes", "Fromage blanc, pomme, flocons d'avoine et amandes", "petit_dejeuner", "skyr",
  [ing("fromage blanc 0 %", 400, store=GMS, scope="athlete"), ing("flocons d'avoine", 35, store=GMS, scope="athlete"), ing("pomme", 1, "piece", scope="athlete"),
   ing("amandes", 10, store=GMS, scope="athlete")],
  [("fb0", 400), ("avoine", 35), ("pomme", 130), ("amandes", 10)],
  "1. Fromage blanc dans un bol ou une boîte.\n2. Pomme en dés, flocons d'avoine, amandes concassées.\n3. Prêt en 5 minutes, se transporte au bureau.", colors=("vert", "jaune"))
solo("overnight-oats-cacao", "Overnight oats cacao et whey", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 220, store=GMS, scope="athlete"), ing("flocons d'avoine", 45, store=GMS, scope="athlete"), ing("lait demi-écrémé", 100, "ml", GMS, "athlete"),
   ing("whey nature", 10, store=WEB, scope="athlete"), ing("cacao non sucré", 5, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 220), ("avoine", 45), ("lait", 100), ("whey", 10), ("cacao", 5)],
  "1. La veille : mélanger tous les ingrédients dans un bocal (whey nature : le cacao la parfume).\n2. Une nuit au réfrigérateur.\n3. À emporter tel quel.", colors=("vert", "jaune"))
solo("pancakes-proteines-avoine-skyr", "Pancakes protéinés avoine-skyr", "petit_dejeuner", "skyr",
  [ing("flocons d'avoine", 180, store=GMS, scope="athlete"), ing("skyr 0 %", 600, store=GMS, scope="athlete"), ing("œufs", 4, "piece", GMS, "athlete"),
   ing("whey nature", 60, store=WEB, scope="athlete"), ing("levure chimique", 1, "piece", GMS, "athlete", pantry=True)],
  [("avoine", 45), ("skyr", 150), ("oeuf", 55), ("whey", 12), ("fruits_rouges", 80)],
  "1. Mixer avoine, 300 g de skyr, œufs, whey, levure (pâte à pancakes).\n2. Cuire 12 pancakes à la poêle fonte, 2 min par face.\n3. Par portion : 3 pancakes + 75 g de skyr + fruits rouges.\n4. Se congèlent par 3 ; 1 min au grille-pain.",
  colors=("vert", "jaune"), appliance="poele_fonte", active=25, yield_=4, weekly=4, batch=True, cold=False, storage=("congelateur", 30, 0))
solo("tartines-jambon-fromage-blanc-pomme", "Tartines complètes jambon, fromage blanc et pomme", "petit_dejeuner", "jambon",
  [ing("jambon blanc supérieur dégraissé", 100, store=GMS, scope="athlete"), ing("pain complet", 80, store=GMS, scope="athlete"), ing("fromage blanc 0 %", 150, store=GMS, scope="athlete"), ing("pomme", 1, "piece", scope="athlete")],
  [("jambon", 100), ("pain_complet", 80), ("fb0", 150), ("pomme", 150)],
  "1. Tartiner le pain de fromage blanc, poser le jambon.\n2. Pomme en quartiers.\n3. Version bureau : pain et garniture séparés.", colors=("jaune", "rouge"))
solo("porridge-proteine-banane", "Porridge protéiné à la banane", "petit_dejeuner", "whey",
  [ing("whey nature", 25, store=WEB, scope="athlete"), ing("flocons d'avoine", 55, store=GMS, scope="athlete"), ing("lait demi-écrémé", 220, "ml", GMS, "athlete"),
   ing("banane", 1, "piece", scope="athlete"), ing("miel", 10, store=GMS, scope="athlete", pantry=True)],
  [("whey", 25), ("avoine", 55), ("lait", 220), ("banane", 120), ("miel", 10)],
  "1. Avoine + lait, 2 min 30 au micro-ondes.\n2. Hors du feu, incorporer la whey nature (jamais avant : elle coagule) ; cannelle ou arôme au choix.\n3. Banane en rondelles, miel.", colors=("jaune", "rouge"), cold=False)
solo("smoothie-bowl-banane-granola", "Smoothie bowl banane-fruits rouges et flocons d'avoine", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 220, store=GMS, scope="athlete"), ing("whey nature", 15, store=WEB, scope="athlete"), ing("banane", 1, "piece", scope="athlete"),
   ing("fruits rouges surgelés", 100, store=PI, scope="athlete"), ing("flocons d'avoine", 40, store=GMS, scope="athlete")],
  [("skyr", 220), ("whey", 15), ("banane", 150), ("fruits_rouges", 100), ("avoine", 40)],
  "1. Mixer skyr, whey, banane et fruits rouges au blender.\n2. Verser dans un bol, flocons par-dessus.\n3. Jour de Bureau : flocons dans un pot à part.", colors=("jaune", "rouge"), appliance="blender")

# ---------------- Collations (Athlète seule, 25–35 g de protéines) ----------------
solo("skyr-compote-amandes", "Skyr, compote sans sucre et amandes", "collation", "skyr",
  [ing("skyr 0 %", 270, store=GMS, scope="athlete"), ing("compote sans sucres ajoutés", 100, store=GMS, scope="athlete"), ing("amandes", 15, store=GMS, scope="athlete")],
  [("skyr", 270), ("compote", 100), ("amandes", 15)], "1. Skyr et compote dans une boîte.\n2. Amandes à part pour le croquant.", colors=("vert", "jaune"))
solo("galettes-riz-cottage-jambon", "Galettes de riz, cottage cheese et jambon", "collation", "jambon",
  [ing("cottage cheese", 150, store=GMS, scope="athlete"), ing("galettes de riz", 3, "piece", GMS, "athlete"), ing("jambon blanc supérieur dégraissé", 50, store=GMS, scope="athlete")],
  [("cottage", 150), ("galette_riz", 27), ("jambon", 50)], "1. Tartiner les galettes de cottage cheese.\n2. Ajouter le jambon.\n3. Au bureau : assembler au dernier moment.", colors=("vert", "jaune"))
solo("wrap-dinde-fromage-frais", "Mini-wrap dinde et fromage frais", "collation", "dinde",
  [ing("blanc de dinde en tranches", 110, store=GMS, scope="athlete"), ing("wraps au blé complet", 1, "piece", GMS, "athlete"), ing("fromage frais allégé", 30, store=GMS, scope="athlete"), ing("concombre", 40, scope="athlete")],
  [("blanc_dinde_tranche", 110), ("wrap", 60), ("fromage_frais_leger", 30), ("salade", 40)], "1. Tartiner le wrap de fromage frais.\n2. Dinde, bâtonnets de concombre, rouler serré.\n3. Tient 24 h au frais.")
solo("fromage-blanc-banane-granola", "Fromage blanc, banane et flocons d'avoine", "collation", "skyr",
  [ing("fromage blanc 0 %", 320, store=GMS, scope="athlete"), ing("banane", 1, "piece", scope="athlete"), ing("flocons d'avoine", 30, store=GMS, scope="athlete")],
  [("fb0", 320), ("banane", 120), ("avoine", 30)], "1. Fromage blanc dans une boîte.\n2. Banane en rondelles, flocons à part.\n3. Goûter des jours de grosse séance.", colors=("jaune", "rouge"))
solo("shake-recup-lait-banane", "Shake lait, whey et banane", "collation", "whey",
  [ing("whey nature", 20, store=WEB, scope="athlete"), ing("lait demi-écrémé", 300, "ml", GMS, "athlete"), ing("banane", 1, "piece", scope="athlete")],
  [("whey", 20), ("lait", 300), ("banane", 110)], "1. Mixer lait, whey nature et banane au blender (arôme au choix : cacao, cannelle, vanille).\n2. Boire frais ; au bureau, shaker avec la banane à croquer à côté.", colors=("jaune", "rouge"), appliance="blender")

# Collations sans charcuterie (12 décembre 2026, repère OMS : 150 g de viande transformée par semaine au plus,
# blanc de dinde en tranches compris) : de quoi tenir la semaine, jours Verts compris, sans jambon ni dinde en tranches.
solo("cottage-poire-noix", "Cottage cheese, poire et noix", "collation", "skyr",
  [ing("cottage cheese", 300, store=GMS, scope="athlete"), ing("poire", 1, "piece", scope="athlete"), ing("cerneaux de noix", 10, store=GMS, scope="athlete")],
  [("cottage", 300), ("poire", 120), ("noix", 10)], "1. Cottage cheese dans une boîte.\n2. Poire en dés, noix concassées (oméga-3).\n3. Se transporte au bureau.", colors=("vert", "jaune"))
solo("fromage-blanc-cacao-whey-poire", "Fromage blanc au cacao, whey et poire", "collation", "skyr",
  [ing("fromage blanc 0 %", 300, store=GMS, scope="athlete"), ing("whey nature", 20, store=WEB, scope="athlete"), ing("cacao non sucré", 5, store=GMS, scope="athlete", pantry=True), ing("poire", 1, "piece", scope="athlete")],
  [("fb0", 300), ("whey", 20), ("cacao", 5), ("poire", 120)], "1. Mélanger le fromage blanc, la whey nature et le cacao.\n2. Poire en dés par-dessus, ou à croquer à côté.\n3. Se prépare la veille pour le bureau.")

# ---------------- Collations à la barre protéinée (Athlète, 12 décembre 2026 : « des barres Nutripure ou ESN ou maison ») ----------------
# Une barre seule apporte 14 à 17 g de protéines : elle est complétée par un laitage ou un shaker pour tenir les 40 g.
BAR = "barre protéinée de 45 g environ (ESN Designer ou Nutripure)"
BAR_NOTE = "Barre bio Nutripure de 40 g (8,5 g de protéines seulement) : ajouter 60 g de skyr."
solo("skyr-barre-proteinee", "Skyr et barre protéinée", "collation", "skyr",
  [ing("skyr 0 %", 250, store=GMS, scope="athlete"), ing(BAR, 1, "piece", WEB, "athlete")],
  [("skyr", 250), ("barre_prot", 45)], "1. Skyr dans une boîte, barre dans le sac.\n2. Rien à préparer : la collation des jours pressés.\n3. " + BAR_NOTE, colors=("vert", "jaune"))
solo("fromage-blanc-barre-proteinee-pomme", "Fromage blanc, barre protéinée et pomme", "collation", "skyr",
  [ing("fromage blanc 0 %", 340, store=GMS, scope="athlete"), ing(BAR, 1, "piece", WEB, "athlete"), ing("pomme", 1, "piece", scope="athlete")],
  [("fb0", 340), ("barre_prot", 45), ("pomme", 130)], "1. Fromage blanc dans une boîte, pomme et barre dans le sac.\n2. Pomme en dés dans le fromage blanc, ou à croquer.\n3. " + BAR_NOTE, colors=("jaune", "rouge"))
solo("shaker-barre-proteinee-banane", "Shaker de whey, barre protéinée et banane", "collation", "whey",
  [ing("whey nature", 30, store=WEB, scope="athlete"), ing(BAR, 1, "piece", WEB, "athlete"), ing("banane", 1, "piece", scope="athlete")],
  [("whey", 30), ("barre_prot", 45), ("banane", 120)], "1. Whey dans le shaker, à sec ; ajouter 300 ml d'eau au moment de boire.\n2. Barre et banane dans le sac : rien à garder au frais.\n3. " + BAR_NOTE.replace("60 g de skyr", "8 g de whey"), colors=("jaune", "rouge"))
# Barres maison sans cuisson ni œuf : 6 barres d'avance, au réfrigérateur.
solo("barres-maison-avoine-cacao-skyr", "Barre maison avoine-cacao et skyr", "collation", "skyr",
  [ing("skyr 0 %", 900, store=GMS, scope="athlete"), ing("flocons d'avoine", 150, store=GMS, scope="athlete"), ing("whey nature", 125, store=WEB, scope="athlete"),
   ing("amandes", 60, store=GMS, scope="athlete"), ing("miel", 30, store=GMS, scope="athlete", pantry=True), ing("cacao non sucré", 20, store=GMS, scope="athlete", pantry=True),
   ing("lait demi-écrémé", 100, "ml", GMS, "athlete")],
  [("skyr", 150), ("avoine", 25), ("whey", 21), ("amandes", 10), ("miel", 5), ("cacao", 3), ("lait", 15)],
  "1. Mixer grossièrement les amandes ; mélanger avoine, whey, cacao, amandes.\n2. Ajouter le miel et le lait tiédis : une pâte épaisse qui se tient (un trait de lait en plus si elle s'effrite).\n3. Tasser dans un moule tapissé de papier cuisson, 2 h au réfrigérateur, couper en 6 barres.\n4. Par collation : 1 barre + 150 g de skyr. Les barres se gardent 5 jours au frais, emballées une à une.",
  colors=("vert", "jaune"), active=15, yield_=6, weekly=4, batch=True, storage=("frigo", 5, 0))

# ---------------- Œufs au petit-déjeuner et en collation (décembre 2026 : plus de variété, omelettes) ----------------
# Athlète seule (petit-déjeuner et collation ne sont jamais partagés) : « Sans conjoint » d'office.
# Trois recettes sans gluten ni lait de vache, utilisables dans les 48 h avant une course A (cadre Riché).
EGG = "athlete_seule"
solo("omelette-jambon-champignons-pain-complet", "Omelette jambon-champignons, pain complet et kiwi", "petit_dejeuner", "oeuf",
  [ing("fromage blanc 0 %", 135, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("jambon blanc supérieur dégraissé", 30, store=GMS, scope="athlete"),
   ing("champignons de Paris", 100, scope="athlete"), ing("pain complet", 50, store=GMS, scope="athlete"), ing("kiwi", 1, "piece", scope="athlete")],
  [("fb0", 135), ("oeuf", 110), ("jambon", 30), ("champignon", 100), ("pain_complet", 50), ("kiwi", 90)],
  "1. Champignons émincés 4 min à la poêle bien chaude, sans huile (ils rendent leur eau).\n2. Battre les œufs, verser sur les champignons, jambon en lanières.\n3. Cuire 3 min à feu doux, plier en deux.\n4. Servir avec le pain complet ; fromage blanc et kiwi en dessert.",
  colors=("vert", "jaune"), office=False, appliance="poele_fonte", active=10, egg=EGG, cold=False)
solo("oeufs-brouilles-tomate-galettes-de-riz", "Œufs brouillés à la tomate et à la dinde, galettes de riz et banane", "petit_dejeuner", "oeuf",
  [ing("blanc de dinde en tranches", 100, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("tomates", 150, scope="athlete"),
   ing("galettes de riz", 3, "piece", GMS, "athlete"), ing("banane", 1, "piece", scope="athlete")],
  [("blanc_dinde_tranche", 100), ("oeuf", 110), ("tomate", 150), ("galette_riz", 27), ("banane", 80)],
  "1. Tomates en dés 3 min à la poêle, sans huile.\n2. Ajouter la dinde en lanières puis les œufs battus, remuer à feu doux 3 min : les œufs restent moelleux.\n3. Servir sur les galettes de riz, banane à côté.\n4. Sans gluten ni lait de vache.",
  colors=("vert", "jaune"), office=False, appliance="poele_fonte", active=8, egg=EGG, cold=False)
solo("omelette-roulee-courgette-patate-douce", "Omelette roulée courgette-dinde, patate douce et banane", "petit_dejeuner", "oeuf",
  [ing("blanc de dinde en tranches", 85, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("courgette pelée", 100, scope="athlete"),
   ing("patate douce", 310, scope="athlete"), ing("banane", 1, "piece", scope="athlete")],
  [("blanc_dinde_tranche", 85), ("oeuf", 110), ("legume", 100), ("patate_douce", 275), ("banane", 120)],
  "1. Patate douce pelée en dés : 6 min au micro-ondes, couverte, avec 2 c. à s. d'eau (ou cuite la veille).\n2. Courgette pelée râpée, 4 min à la poêle avec 1 c. à s. d'eau, sans huile : elle doit être fondante.\n3. Verser les œufs battus, cuire 3 min à feu doux, poser la dinde, rouler.\n4. Servir avec la patate douce et la banane. Sans gluten ni lait de vache : convient avant une compétition.",
  colors=("jaune", "rouge"), office=False, appliance="poele_fonte", active=12, egg=EGG, cold=False)
solo("boite-oeufs-durs-dinde-pain-complet", "Boîte œufs durs, skyr, pain complet et pomme", "petit_dejeuner", "oeuf",
  [ing("skyr 0 %", 200, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("pain complet", 60, store=GMS, scope="athlete"),
   ing("pomme", 1, "piece", scope="athlete")],
  [("skyr", 200), ("oeuf", 110), ("pain_complet", 60), ("pomme", 130)],
  "1. Œufs durs : 10 min dans l'eau bouillante, eau froide, écaler (se cuisent par 6, 4 jours au frais).\n2. Dans la boîte : œufs durs coupés en deux, pain complet ; skyr dans un pot.\n3. Pomme à côté. Se mange froid au bureau.",
  colors=("vert", "jaune"), active=5, auto=10, egg=EGG)
solo("wrap-omelette-dinde", "Wrap omelette et cottage cheese", "petit_dejeuner", "oeuf",
  [ing("skyr 0 %", 150, store=GMS, scope="athlete"), ing("œufs", 1, "piece", GMS, "athlete"), ing("cottage cheese", 100, store=GMS, scope="athlete"),
   ing("wraps au blé complet", 1, "piece", GMS, "athlete"), ing("tomates", 60, scope="athlete"), ing("kiwi", 1, "piece", scope="athlete")],
  [("skyr", 150), ("oeuf", 55), ("cottage", 100), ("wrap", 60), ("tomate", 60), ("kiwi", 90)],
  "1. La veille : battre l'œuf, cuire en omelette fine 2 min par face à la poêle, laisser refroidir.\n2. Tartiner le wrap de cottage cheese, poser l'omelette et les rondelles de tomate, rouler serré dans du papier.\n3. Une nuit au frais ; se mange froid au bureau, avec le skyr et le kiwi.",
  colors=("vert", "jaune"), appliance="poele_fonte", active=8, egg=EGG)
solo("muffins-omelette-jambon-courgette", "Muffins d'omelette jambon-courgette, galettes de riz et banane", "petit_dejeuner", "oeuf",
  [ing("œufs", 6, "piece", GMS, "athlete"), ing("jambon blanc supérieur dégraissé", 540, store=GMS, scope="athlete"),
   ing("courgette pelée", 240, scope="athlete"), ing("galettes de riz", 12, "piece", GMS, "athlete"), ing("banane", 4, "piece", scope="athlete")],
  [("oeuf", 82), ("jambon", 135), ("legume", 60), ("galette_riz", 27), ("banane", 100)],
  "1. Four à 180 °C. Courgette pelée râpée et pressée, jambon en dés.\n2. Battre les œufs, ajouter courgette et jambon, poivrer.\n3. Répartir dans 12 moules à muffins en silicone, 20 min au four.\n4. Par portion : 3 muffins, 3 galettes de riz, 1 banane. Froids ou 45 s au micro-ondes.\n5. Sans gluten ni lait de vache. 3 jours au frais, ou congelés par 3.",
  colors=("vert", "jaune"), appliance="four_180", oven=180, active=10, auto=20, yield_=4, weekly=4, batch=True, egg=EGG, storage=("frigo", 3, 0))
solo("pain-perdu-proteine-banane", "Pain perdu protéiné à la banane", "petit_dejeuner", "oeuf",
  [ing("skyr 0 %", 200, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("pain complet", 70, store=GMS, scope="athlete"),
   ing("lait demi-écrémé", 50, "ml", GMS, "athlete"), ing("banane", 1, "piece", scope="athlete"), ing("miel", 10, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 200), ("oeuf", 110), ("pain_complet", 70), ("lait", 50), ("banane", 130), ("miel", 10)],
  "1. Battre les œufs avec le lait, y tremper les tranches de pain 1 min par face.\n2. Dorer à la poêle 2 min par face, sans matière grasse ajoutée.\n3. Servir avec la banane en rondelles, le miel et le skyr à côté.",
  colors=("jaune", "rouge"), office=False, appliance="poele_fonte", active=10, egg=EGG, cold=False)
solo("oeufs-durs-dinde-galettes-de-riz", "Œufs durs, dinde et galettes de riz", "collation", "oeuf",
  [ing("blanc de dinde en tranches", 60, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("galettes de riz", 2, "piece", GMS, "athlete"),
   ing("tomates cerises", 80, scope="athlete")],
  [("blanc_dinde_tranche", 60), ("oeuf", 110), ("galette_riz", 18), ("tomate", 80)],
  "1. Œufs durs cuits d'avance (10 min, 4 jours au frais).\n2. Dans la boîte : œufs durs, dinde roulée, tomates cerises.\n3. Galettes de riz à part. Sans gluten ni lait de vache.",
  colors=("vert", "jaune"), auto=10, egg=EGG)
solo("oeufs-durs-skyr-tomates-cerises", "Œufs durs, skyr aux herbes et tomates cerises", "collation", "oeuf",
  [ing("skyr 0 %", 250, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("tomates cerises", 100, scope="athlete"), ing("galettes de riz", 2, "piece", GMS, "athlete")],
  [("skyr", 250), ("oeuf", 110), ("tomate", 100), ("galette_riz", 18)],
  "1. Œufs durs cuits d'avance (10 min, 4 jours au frais).\n2. Skyr salé, poivré, herbes (ciboulette ou herbes de Provence) : il sert de sauce.\n3. Dans la boîte : œufs durs, tomates cerises, skyr aux herbes ; galettes de riz à part.",
  colors=("vert", "jaune"), auto=10, egg=EGG)
solo("dinde-banane-galettes-de-riz", "Roulés de dinde, banane et galettes de riz", "collation", "dinde",
  [ing("blanc de dinde en tranches", 130, store=GMS, scope="athlete"), ing("banane", 1, "piece", scope="athlete"), ing("galettes de riz", 3, "piece", GMS, "athlete")],
  [("blanc_dinde_tranche", 130), ("banane", 120), ("galette_riz", 27)],
  "1. Rouler les tranches de dinde.\n2. Banane mûre et galettes de riz à côté.\n3. Sans gluten ni lait de vache : la collation d'avant compétition.",
  colors=("jaune", "rouge"))


# ======================= Décembre 2026 : sources de protéines « OMS » =======================
# Moins de viande rouge (bœuf, porc) et de charcuterie ; volaille, fruits de mer et légumineuses d'abord
# (ni poisson, ni tofu, ni pois chiches : exclus par l'Athlète). Les plats « mixte » associent une volaille
# et une légumineuse : protéines complètes et ≥ 3 g de leucine par assiette. Tout repose sur peu de bases
# communes (3 protéines, 4 légumes, sauces ; lentilles en féculent Lego) : un batch, beaucoup de plats.
C.update({"lentilles_seches": (25, 48, 1.5), "lentilles_cuites": (9, 16, 0.5), "haricots_blancs": (7, 13, 0.5), "petits_pois": (5.5, 9, 0.5),
          "cuisse_poulet": (20, 0, 5), "cornichon": (1, 2, 0.2)})

base("base-boulettes-dinde-four", "Boulettes de dinde au four, nature (base)", "proteine", "four_180",
  [ing("dinde hachée", 1800, store=FC), ing("flocons d'avoine", 60, store=GMS, pantry=True), ing("oignons émincés surgelés", 150, store=PI),
   ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("dinde", 1800), ("avoine", 60), ("oignon", 150)], 1600,
  "1. Mixer les flocons d'avoine ; mélanger avec la dinde hachée, les oignons décongelés et pressés, les herbes, sel : l'avoine sert de liant.\n2. Former environ 50 petites boulettes sur deux plaques.\n3. Four 180 °C, 16 à 18 min (Dual Cook : les deux plaques ensemble).\n4. Refroidir, peser par repas, sous vide ; au-delà de J+3, congélateur (se réchauffent dans la sauce).",
  protein="dinde", oven=180, active=15, auto=18, kids="Rouler les boulettes")
base("base-legumes-rotis-four", "Légumes rôtis au four : courgettes, poivrons, carottes (base)", "legume", "four_180",
  [ing("courgettes", 800), ing("poivrons en lanières surgelés", 600, store=PI), ing("carottes en rondelles surgelées", 600, store=PI), ing("oignons émincés surgelés", 200, store=PI),
   ing("huile d'olive", 20, "ml", GMS, pantry=True), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("legume", 1400), ("carotte", 600), ("oignon", 200), ("huile", 20)], 1700,
  "1. Courgettes en gros dés ; tout étaler sur une grande plaque, légumes surgelés compris.\n2. Huile, herbes, sel ; mélanger à la main.\n3. Four 200 °C, 30 min, remuer une fois à mi-cuisson.\n4. Peser par repas, sous vide ; 2 min au micro-ondes, ou froids en bowl.",
  oven=200, active=10, auto=30, kids="Mélanger les légumes avec l'huile, à la main")
base("base-ratatouille-douce", "Ratatouille douce : courgettes, poivrons, tomates (base)", "legume", "cocotte_doufeu",
  [ing("courgettes", 900), ing("poivrons en lanières surgelés", 500, store=PI), ing("tomates concassées", 800, store=GMS), ing("oignons émincés surgelés", 200, store=PI),
   ing("huile d'olive", 15, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("legume", 1400), ("tomate", 800), ("oignon", 200), ("huile", 15)], 2100,
  "1. Oignons et poivrons encore surgelés 5 min dans la Doufeu avec l'huile.\n2. Courgettes en dés, tomates, thym, sel.\n3. Couvercle rempli de glaçons, 40 min à feu doux, sans surveillance.\n4. Peser par repas, sous vide ; au-delà de J+3, congélateur.",
  active=10, auto=40, kids="Remplir le couvercle de glaçons")
base("sauce-skyr-citron-ciboulette", "Sauce froide skyr, citron et ciboulette (base)", "sauce", "aucun",
  [ing("skyr 0 %", 500, store=GMS), ing("citron", 1, "piece"), ing("ciboulette", 1, "piece"), ing("moutarde", 15, store=GMS, pantry=True)],
  [("skyr", 500), ("citron", 40), ("moutarde", 15)], 550,
  "1. Fouetter le skyr avec le jus de citron et la moutarde.\n2. Ciboulette, sel, poivre.\n3. Bocal fermé, 5 jours au frigo ; ne se congèle pas.\n4. Toujours ajoutée froide, sur l'assiette ou dans un petit pot pour le bureau.", active=5, auto=0,
  storage=("frigo", 5, 0))
base("sauce-miel-moutarde-legere", "Sauce miel-moutarde légère (base)", "sauce", "monsieur_cuisine",
  [ing("moutarde", 80, store=GMS, pantry=True), ing("miel", 60, store=GMS, pantry=True), ing("bouillon de volaille", 300, "ml", GMS, pantry=True),
   ing("vinaigre de cidre", 20, "ml", GMS, pantry=True), ing("fécule de maïs", 15, store=GMS, pantry=True)],
  [("moutarde", 80), ("miel", 60), ("bouillon", 300), ("maizena", 15)], 450,
  "1. Bouillon, miel et vinaigre : 4 min à 100 °C.\n2. Fécule délayée, 3 min à 90 °C, vitesse 3.\n3. Moutarde hors du feu.\n4. Pots de 150 g ; 7 jours au frigo, se congèle.", active=5, auto=8)
base("sauce-soja-gingembre-citron", "Sauce soja, gingembre et citron (base)", "sauce", "wok_inox",
  [ing("sauce soja", 100, "ml", GMS, pantry=True), ing("bouillon de volaille", 300, "ml", GMS, pantry=True), ing("gingembre frais", 20), ing("citron", 2, "piece"),
   ing("miel", 30, store=GMS, pantry=True), ing("fécule de maïs", 15, store=GMS, pantry=True)],
  [("soja", 100), ("bouillon", 300), ("citron", 80), ("miel", 30), ("maizena", 15)], 480,
  "1. Soja, bouillon, miel, gingembre râpé : porter à frémissement.\n2. Fécule délayée, épaissir 2 min.\n3. Jus de citron hors du feu.\n4. Bocal, 10 jours au frigo (riche en sel : petites doses).", active=5, auto=8,
  storage=("frigo", 10, 0))

TITLES = {r["slug"]: r["title"].replace(" (base)", "").split(" : ")[0].split(",")[0].lower() for r in R if r.get("kind") == "base"}
B = "base-boulettes-dinde-four"
RO, T = "base-legumes-rotis-four", "base-ratatouille-douce"
HOT = "1. Chauffer la sauce 2 min à la sauteuse.\n2. Ajouter {p}, 3 à 4 min à couvert, sans bouillir.\n3. {v} 2 min au micro-ondes.\n4. Boîte bureau : assembler la veille au soir."
WOK = "1. Wok très chaud, légumes précuits 3 min.\n2. Ajouter {p} et la sauce, 2 min en remuant.\n3. Servir aussitôt.\n4. Boîte bureau : assembler la veille au soir."
COLD = "1. {p} et {v} : 2 min au micro-ondes, ou froids.\n2. Sauce ajoutée froide sur l'assiette, jamais chauffée.\n3. Féculent tiède à côté.\n4. Boîte bureau : sauce dans un petit pot à part."
PN = {P: "le poulet effiloché", D: "les tranches de dinde", B: "les boulettes"}
VN = {V: "Légumes vapeur", W: "Légumes", RO: "Légumes rôtis", T: "Ratatouille"}
def asm(slug, title, pbase, veg, sauce, sauce_g, *, style=HOT, **kw):
    steps = style.format(p=PN[pbase], v=VN[veg]).replace("1. le", "1. Le").replace("1. les", "1. Les")
    assembly(slug, title, "poulet" if pbase == P else "dinde", "wok_inox" if style == WOK else ("aucun" if style == COLD else "poele_fonte"), pbase, veg, sauce, sauce_g, steps,
             cold=style == COLD, active=5 if style == COLD else 8, **kw)

# Lentilles en féculent Lego (seconde option, au choix) : légumineuse + volaille, protéines complètes, sans base en plus au batch.
LR = ("riz_basmati", "lentilles"); LP = ("pomme_de_terre", "lentilles")
RP = ("riz_basmati", "pates_semi_completes"); RQ = ("riz_basmati", "quinoa"); RD = ("riz_basmati", "patate_douce"); RS = ("riz_basmati", "semoule")
asm("boulettes-dinde-tomate-basilic-legumes-vapeur", "Boulettes de dinde sauce tomate-basilic, légumes vapeur", B, V, "sauce-tomate-basilic", 50, starch=("pates_semi_completes", "riz_basmati"), kids="Compter les boulettes par assiette")
asm("boulettes-dinde-poivrons-paprika-ratatouille", "Boulettes de dinde, ratatouille et sauce poivrons-paprika", B, T, "sauce-poivrons-paprika-fume", 40, starch=RS)
asm("boulettes-dinde-champignons-legumes-vapeur", "Boulettes de dinde sauce champignons, légumes vapeur", B, V, "sauce-champignons-creme-legere", 60, starch=RP)
asm("boulettes-dinde-provencale-legumes-rotis", "Boulettes de dinde à la provençale, légumes rôtis", B, RO, "sauce-provencale-olives-capres", 60, starch=("semoule", "lentilles"))
asm("boulettes-dinde-teriyaki-legumes-wok", "Boulettes de dinde teriyaki, légumes croquants au wok", B, W, "sauce-teriyaki-maison", 35, style=WOK, starch=RQ)
asm("poulet-miel-moutarde-legumes-rotis", "Poulet miel-moutarde et légumes rôtis", P, RO, "sauce-miel-moutarde-legere", 40, starch=RD, kids="Napper le poulet de sauce")
asm("poulet-soja-gingembre-legumes-wok", "Poulet soja-gingembre-citron, légumes croquants au wok", P, W, "sauce-soja-gingembre-citron", 40, style=WOK, starch=RQ)
asm("poulet-ratatouille-citron-herbes", "Poulet citron-herbes sur ratatouille", P, T, "sauce-citron-herbes", 50, starch=RS)
asm("bowl-poulet-legumes-rotis-skyr-citron", "Bowl poulet, légumes rôtis et sauce skyr-citron", P, RO, "sauce-skyr-citron-ciboulette", 60, style=COLD, starch=("quinoa", "lentilles"))
asm("poulet-champignons-legumes-vapeur", "Poulet sauce champignons, légumes vapeur", P, V, "sauce-champignons-creme-legere", 60, starch=RP)
asm("poulet-moutarde-ancienne-legumes-rotis", "Poulet à la moutarde à l'ancienne, légumes rôtis", P, RO, "sauce-moutarde-ancienne", 40, starch=LP)
asm("dinde-tomate-basilic-ratatouille", "Poulet rôti, ratatouille et sauce tomate-basilic", P, T, "sauce-tomate-basilic", 50, starch=RP)
asm("dinde-miel-moutarde-legumes-vapeur", "Poulet miel-moutarde, légumes vapeur", P, V, "sauce-miel-moutarde-legere", 40, starch=RD)
asm("dinde-soja-gingembre-legumes-wok", "Dinde soja-gingembre-citron, légumes croquants au wok", D, W, "sauce-soja-gingembre-citron", 40, style=WOK, starch=RQ)
asm("bowl-dinde-legumes-vapeur-skyr-citron", "Bowl poulet, légumes vapeur et sauce skyr-citron (léger)", P, V, "sauce-skyr-citron-ciboulette", 60, style=COLD, starch=RD, digestion="douce")
asm("dinde-provencale-legumes-rotis", "Dinde à la provençale, légumes rôtis", D, RO, "sauce-provencale-olives-capres", 60, starch=RS)
asm("bowl-dinde-legumes-rotis-pesto", "Bowl poulet, légumes rôtis et pesto basilic-colza", P, RO, "pesto-basilic-amandes-colza", 15, style=COLD, starch=("quinoa", "pates_semi_completes"))
asm("dinde-poivrons-paprika-legumes-vapeur", "Dinde sauce poivrons-paprika fumé, légumes vapeur", D, V, "sauce-poivrons-paprika-fume", 70, starch=RD)
asm("dinde-tomate-basilic-legumes-vapeur", "Dinde à la tomate et au basilic, légumes vapeur", D, V, "sauce-tomate-basilic", 60, starch=LR)
asm("boulettes-dinde-tomate-basilic-ratatouille", "Boulettes de dinde, ratatouille et sauce tomate-basilic", B, T, "sauce-tomate-basilic", 50, starch=LR)

# Plats du batch, volaille + légumineuses ou légumes surgelés : un dîner + deux boîtes, tous congelables.
FREEZE = ("congelateur", 60, 12)
main("chili-dinde-haricots-rouges", "Chili doux de dinde aux haricots rouges", "mixte", "monsieur_cuisine",
  [ing("dinde hachée", "FAM", store=FC), ing("dinde hachée", "ATH", store=FC, scope="athlete"), ing("haricots rouges cuits", 500, store=GMS), ing("tomates concassées", 800, store=GMS),
   ing("poivrons en lanières surgelés", 400, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("paprika doux", 5, store=GMS, pantry=True), ing("cumin", 3, store=GMS, pantry=True)],
  [("dinde", 150), ("haricots_rouges", 85), ("tomate", 135), ("legume", 70), ("oignon", 25)],
  "1. Oignons encore surgelés 3 min dans le bol, puis la dinde hachée 5 min.\n2. Poivrons surgelés, tomates, épices : 25 min à 100 °C, sens inverse, vitesse 1.\n3. Haricots rouges rincés, 5 min de plus.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=35, colors=("vert", "jaune"), yield_=3, storage=FREEZE, kids="Rincer les haricots rouges", starch=("riz_basmati", "patate_douce"))
main("poulet-lentilles-carottes-doufeu", "Poulet aux lentilles et aux carottes (Doufeu)", "mixte", "cocotte_doufeu",
  [ing("hauts de cuisse de poulet sans peau", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("lentilles vertes", 300, store=GMS, pantry=True),
   ing("carottes en rondelles surgelées", 800, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("bouillon de volaille", 700, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("cuisse_poulet", 150), ("lentilles_cuites", 125), ("carotte", 135), ("oignon", 25)],
  "1. Dorer le poulet 5 min dans la Doufeu.\n2. Lentilles rincées, carottes et oignons encore surgelés, bouillon, thym.\n3. Couvercle rempli de glaçons, 45 min à feu doux, sans surveillance.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=45, colors=("jaune",), yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=("riz_basmati", "pomme_de_terre"))
main("bolognaise-dinde-lentilles-corail", "Bolognaise de dinde aux lentilles corail", "mixte", "monsieur_cuisine",
  [ing("dinde hachée", "FAM", store=FC), ing("dinde hachée", "ATH", store=FC, scope="athlete"), ing("lentilles corail", 200, store=GMS, pantry=True), ing("coulis de tomate", 700, store=GMS),
   ing("carottes en rondelles surgelées", 300, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("dinde", 145), ("lentilles_cuites", 85), ("coulis", 115), ("carotte", 50), ("oignon", 25)],
  "1. Oignons et carottes encore surgelés mixés 5 s, puis 3 min à 100 °C.\n2. Dinde hachée 5 min, puis coulis, lentilles corail rincées, 300 ml d'eau, herbes.\n3. 25 min à 100 °C, sens inverse, vitesse 1 : les lentilles fondent dans la sauce.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=35, colors=("jaune",), yield_=3, storage=FREEZE, kids="Verser les lentilles corail", starch=("pates_semi_completes", "riz_basmati"))
main("blanquette-dinde-legere", "Blanquette de poulet légère aux carottes et champignons", "poulet", "cocotte_doufeu",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("carottes en rondelles surgelées", 600, store=PI),
   ing("champignons émincés surgelés", 500, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("crème légère 15 %", 150, "ml", GMS),
   ing("bouillon de volaille", 400, "ml", GMS, pantry=True), ing("fécule de maïs", 15, store=GMS, pantry=True), ing("citron", 1, "piece")],
  [("poulet", 170), ("carotte", 100), ("champignon", 85), ("oignon", 25), ("creme15", 25)],
  "1. Poulet en gros cubes, carottes, champignons et oignons encore surgelés, bouillon : tout dans la Doufeu.\n2. Couvercle rempli de glaçons, 45 min à feu doux, sans surveillance.\n3. Fécule délayée, crème et jus de citron, 3 min.\n4. Un dîner + deux boîtes (frigo 3 jours, ou congélateur).",
  active=10, auto=45, yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=("riz_basmati", "pomme_de_terre"))
main("poulet-chasseur-champignons-tomate", "Poulet chasseur aux champignons et à la tomate", "poulet", "cocotte_doufeu",
  [ing("hauts de cuisse de poulet sans peau", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("champignons émincés surgelés", 600, store=PI),
   ing("tomates concassées", 600, store=GMS), ing("oignons émincés surgelés", 150, store=PI), ing("vin blanc sec", 100, "ml", GMS), ing("thym", 1, "piece", pantry=True)],
  [("cuisse_poulet", 185), ("champignon", 100), ("tomate", 100), ("oignon", 25), ("vin_blanc", 15)],
  "1. Dorer le poulet 5 min dans la Doufeu, déglacer au vin blanc.\n2. Champignons et oignons encore surgelés, tomates, thym.\n3. Couvercle rempli de glaçons, 40 min à feu doux.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=40, yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=("pates_semi_completes", "pomme_de_terre"))
main("poulet-citron-olives-doufeu", "Poulet mijoté au citron et aux olives, courgettes", "poulet", "cocotte_doufeu",
  [ing("hauts de cuisse de poulet sans peau", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("courgettes", 700), ing("olives noires dénoyautées", 80, store=GMS),
   ing("citron", 2, "piece"), ing("oignons émincés surgelés", 200, store=PI), ing("bouillon de volaille", 300, "ml", GMS, pantry=True)],
  [("cuisse_poulet", 190), ("legume", 120), ("olives", 13), ("oignon", 35), ("citron", 15)],
  "1. Dorer le poulet 5 min dans la Doufeu.\n2. Oignons encore surgelés, courgettes en gros dés, olives, citron en quartiers, bouillon.\n3. Couvercle rempli de glaçons, 40 min à feu doux.\n4. Un dîner + deux boîtes (frigo 3 jours, ou congélateur).",
  active=10, auto=40, yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=RS)
main("poelee-dinde-petits-pois-carottes", "Poêlée de dinde hachée, petits pois et carottes", "dinde", "monsieur_cuisine",
  [ing("dinde hachée", "FAM", store=FC), ing("dinde hachée", "ATH", store=FC, scope="athlete"), ing("petits pois doux extra-fins surgelés", 600, store=PI),
   ing("carottes en rondelles surgelées", 600, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("coulis de tomate", 300, store=GMS)],
  [("dinde", 155), ("petits_pois", 100), ("carotte", 100), ("oignon", 25), ("coulis", 50)],
  "1. Oignons encore surgelés 3 min, puis la dinde hachée 5 min.\n2. Carottes et petits pois encore surgelés, coulis, un verre d'eau.\n3. 20 min à 100 °C, sens inverse, vitesse 1.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=25, yield_=3, storage=FREEZE, kids="Verser les petits pois dans le bol", starch=("riz_basmati", "semoule"))

# Cuissons du jour rapides du week-end, sans bœuf ni porc.
main("crevettes-haricots-blancs-tomate", "Crevettes à la tomate et aux haricots blancs", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("haricots blancs cuits", 500, store=GMS),
   ing("tomates concassées", 600, store=GMS), ing("ail", 3, "piece"), ing("persil", 1, "piece"), ing("paprika doux", 3, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("crevettes", 155), ("haricots_blancs", 100), ("tomate", 120), ("huile", 3)],
  "1. Décongeler les crevettes la veille au réfrigérateur.\n2. Ail 1 min dans l'huile, tomates et paprika 8 min.\n3. Haricots blancs rincés, 3 min ; crevettes, 3 min.\n4. Persil, servir aussitôt.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes", kids="Rincer les haricots blancs", starch=RS)
main("crevettes-brocoli-soja-gingembre", "Crevettes sautées au brocoli, soja et gingembre", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("brocoli", 800), ing("gingembre frais", 15),
   ing("ail", 2, "piece"), ing("sauce soja", 40, "ml", GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("crevettes", 185), ("legume", 200), ("soja", 10), ("huile", 4)],
  "1. Décongeler les crevettes la veille au réfrigérateur.\n2. Brocoli encore surgelé 6 min au wok, à couvert, avec 3 c. à s. d'eau.\n3. Crevettes, ail et gingembre râpés, 3 min à feu vif.\n4. Sauce soja hors du feu.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes", kids="Verser la sauce soja", starch=RQ)
# ---------------- Plus de bœuf, de porc et de crevettes (Athlète, 12 décembre 2026 : « Rajoute des plats bœuf, porc, crevette. Mais pas de terre et mer ») ----------------
main("boeuf-stroganoff-leger-champignons", "Bœuf Stroganoff léger aux champignons", "boeuf", "poele_fonte",
  [ing("rumsteck en lanières", "FAM", store=FC), ing("rumsteck en lanières", "ATH", store=FC, scope="athlete"), ing("champignons de Paris", 600), ing("oignons", 200),
   ing("crème légère 15 %", 150, "ml", GMS), ing("moutarde", 20, store=GMS, pantry=True), ing("paprika doux", 5, store=GMS, pantry=True)],
  [("rumsteck", 170), ("champignon", 120), ("oignon", 40), ("creme15", 30), ("moutarde", 4)],
  "1. Émincer oignons et champignons.\n2. Saisir le bœuf 2 min à feu vif, réserver.\n3. Oignons 3 min, champignons 5 min, paprika.\n4. Crème et moutarde, 2 min ; remettre le bœuf hors du feu.",
  active=20, auto=0, batch=False, kids="Essuyer les champignons", starch=("pates_semi_completes", "pomme_de_terre"))
main("effiloche-boeuf-tomate-paprika-doufeu", "Effiloché de bœuf à la tomate et au paprika fumé (Doufeu)", "boeuf", "cocotte_doufeu",
  [ing("bœuf à braiser maigre en cubes", "FAM", store=FC), ing("bœuf à braiser maigre en cubes", "ATH", store=FC, scope="athlete"), ing("poivrons en lanières surgelés", 600, store=PI),
   ing("oignons émincés surgelés", 200, store=PI), ing("coulis de tomate", 500, store=GMS), ing("paprika fumé", 5, store=GMS, pantry=True)],
  [("boeuf_braiser", 180), ("legume", 120), ("oignon", 40), ("coulis", 100)],
  "1. Saisir le bœuf 5 min dans la Doufeu.\n2. Ajouter poivrons et oignons encore surgelés, coulis, paprika fumé, un verre d'eau.\n3. Couvercle rempli de glaçons, 3 h à feu doux, sans surveillance.\n4. Effilocher à la fourchette dans la sauce. Un dîner + deux boîtes ; se congèle très bien.",
  active=15, auto=180, yield_=3, storage=("congelateur", 60, 12), kids="Remplir le couvercle de glaçons", starch=("pomme_de_terre", "semoule"))
main("boulettes-boeuf-herbes-courgettes-roties", "Boulettes de bœuf aux herbes, courgettes rôties et sauce skyr-citron", "boeuf", "four_180",
  [ing("bœuf haché 5 % MG", "FAM", store=FC), ing("bœuf haché 5 % MG", "ATH", store=FC, scope="athlete"), ing("courgettes", 900), ing("flocons d'avoine", 40, store=GMS, pantry=True),
   ing("persil", 1, "piece"), ing("skyr 0 %", 300, store=GMS), ing("citron", 1, "piece"), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("boeuf5", 160), ("legume", 200), ("avoine", 7), ("skyr", 50), ("huile", 3)],
  "1. Mélanger bœuf, flocons d'avoine, persil haché, sel ; former des boulettes.\n2. Courgettes en bâtonnets sur la plaque, huile, sel ; boulettes à côté.\n3. Four 200 °C, 20 min, sans y toucher.\n4. Sauce : skyr, jus de citron, sel. Un dîner + deux boîtes (sauce à part).",
  oven=200, active=15, auto=20, yield_=3, storage=("frigo", 3, 0), kids="Rouler les boulettes", starch=("semoule", "quinoa"))
main("filet-mignon-porc-moutarde-champignons-four", "Filet mignon de porc à la moutarde et aux champignons, au four", "porc", "four_180",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("champignons de Paris", 600), ing("oignons émincés surgelés", 150, store=PI),
   ing("moutarde à l'ancienne", 40, store=GMS, pantry=True), ing("crème légère 15 %", 150, "ml", GMS)],
  [("porc_filet", 180), ("champignon", 120), ("oignon", 30), ("moutarde", 8), ("creme15", 30)],
  "1. Champignons en quartiers et oignons dans un plat.\n2. Filets mignons entiers badigeonnés de moutarde, posés par-dessus.\n3. Four 180 °C, 35 min (sonde : 63 °C à cœur), sans y toucher ; reposer 5 min, trancher.\n4. Crème dans le jus du plat. Un dîner + deux boîtes (sous vide, 5 jours).",
  oven=180, active=10, auto=35, yield_=3, storage=("sous_vide", 5, 0), kids="Badigeonner le porc de moutarde au pinceau", starch=("pates_semi_completes", "pomme_de_terre"))
main("saute-porc-miel-soja-brocoli", "Sauté de porc miel-soja et brocoli", "porc", "wok_inox",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("brocoli en fleurettes surgelé", 800, store=PI), ing("ail", 2, "piece"),
   ing("miel", 20, store=GMS, pantry=True), ing("sauce soja", 40, "ml", GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("porc_filet", 180), ("legume", 200), ("miel", 5), ("soja", 10), ("huile", 4)],
  "1. Émincer le porc.\n2. Brocoli encore surgelé 6 min au wok, à couvert, avec 3 c. à s. d'eau ; réserver.\n3. Porc 3 min à feu vif avec l'ail.\n4. Miel et sauce soja, 1 min ; remettre le brocoli.",
  active=20, auto=0, batch=False, kids="Verser le miel et la sauce soja", starch=("pates_semi_completes", "quinoa"))
main("crevettes-provencale-tomates-poivrons", "Crevettes à la provençale, tomates et poivrons", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("poivrons en lanières surgelés", 500, store=PI),
   ing("tomates concassées", 400, store=GMS), ing("ail", 3, "piece"), ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("crevettes", 185), ("legume", 120), ("tomate", 100), ("huile", 4)],
  "1. Décongeler les crevettes la veille au réfrigérateur.\n2. Poivrons encore surgelés 5 min au wok, puis tomates et herbes, 5 min.\n3. Crevettes et ail, 3 min à feu vif.\n4. Servir aussitôt.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes", kids="Verser les tomates", starch=("semoule", "pates_semi_completes"))
main("crevettes-citron-courgettes-petits-pois", "Crevettes au citron, courgettes et petits pois", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("courgettes", 600), ing("petits pois surgelés", 300, store=PI),
   ing("citron", 1, "piece"), ing("persil", 1, "piece"), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("crevettes", 185), ("legume", 200), ("huile", 4)],
  "1. Décongeler les crevettes la veille au réfrigérateur.\n2. Courgettes en demi-lunes 5 min au wok, petits pois encore surgelés 3 min.\n3. Crevettes, 3 min à feu vif.\n4. Jus de citron et persil hors du feu.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes (ou froid en salade)", kids="Effeuiller le persil", starch=("quinoa", "semoule"))
main("escalopes-dinde-citron-capres", "Escalopes de poulet au citron et aux câpres, haricots verts", "poulet", "poele_fonte",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("haricots verts extra-fins surgelés", 700, store=PI), ing("citron", 2, "piece"),
   ing("câpres", 30, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("poulet", 165), ("legume", 175), ("citron", 15), ("capres", 8), ("huile", 4)],
  "1. Haricots verts au Varoma 20 min.\n2. Filets ouverts en escalopes fines, à la poêle fonte, 3 min par face.\n3. Déglacer au jus de citron, câpres, 1 min.\n4. Napper et servir.",
  active=15, auto=5, batch=False, extra=varoma("Haricots verts vapeur (Varoma)"), kids="Presser les citrons", starch=("pomme_de_terre", "riz_basmati"))
main("aiguillettes-poulet-miel-moutarde-brocoli", "Aiguillettes de poulet miel-moutarde à l'Air Fry, brocoli", "poulet", "air_fry",
  [ing("aiguillettes de poulet", "FAM", store=FC), ing("aiguillettes de poulet", "ATH", store=FC, scope="athlete"), ing("brocoli", 800), ing("miel", 30, store=GMS, pantry=True),
   ing("moutarde", 30, store=GMS, pantry=True), ing("huile d'olive", 10, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 200), ("miel", 7), ("moutarde", 7), ("huile", 3)],
  "1. Mélanger miel, moutarde et huile ; enrober les aiguillettes.\n2. Air Fry 190 °C, 10 min, retourner à mi-cuisson.\n3. Brocoli au Varoma 15 min.\n4. Servir aussitôt.",
  oven=190, active=10, auto=10, batch=False, extra=varoma("Brocoli vapeur (Varoma)"), kids="Enrober le poulet de sauce", starch=RD)
main("poulet-saute-pois-gourmands-gingembre", "Poulet sauté aux pois gourmands, carottes et gingembre", "poulet", "wok_inox",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("pois gourmands", 400, store=PI), ing("carottes en rondelles surgelées", 400, store=PI),
   ing("gingembre frais", 15), ing("ail", 2, "piece"), ing("sauce soja", 40, "ml", GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 100), ("carotte", 100), ("soja", 10), ("huile", 4)],
  "1. Poulet en lanières, 5 min au wok très chaud, réserver.\n2. Carottes et pois gourmands encore surgelés, 6 min à couvert.\n3. Poulet, ail et gingembre râpés, 2 min.\n4. Sauce soja hors du feu.",
  active=20, auto=0, batch=False, kids="Verser la sauce soja", starch=RQ)
main("burger-bowl-dinde", "Burger bowl de dinde, sauce skyr-moutarde", "dinde", "poele_fonte",
  [ing("dinde hachée", "FAM", store=FC), ing("dinde hachée", "ATH", store=FC, scope="athlete"), ing("tomates", 500), ing("salade verte", 1, "piece"),
   ing("cornichons", 60, store=GMS, pantry=True), ing("skyr 0 %", 200, store=GMS), ing("moutarde", 20, store=GMS, pantry=True)],
  [("dinde", 160), ("tomate", 110), ("salade", 60), ("cornichon", 13), ("skyr", 45), ("moutarde", 4)],
  "1. Former 5 steaks de dinde hachée, saler.\n2. Poêle fonte, 4 min par face (bien cuits à cœur).\n3. Sauce : skyr et moutarde.\n4. Bol : salade, tomates, cornichons, steak émietté, sauce.",
  active=15, auto=5, batch=False, crud=True, swap="Haricots verts vapeur à la place de la salade et des tomates", kids="Mélanger la sauce", starch=("pomme_de_terre", "patate_douce"))
main("poelee-dinde-courgettes-tomates-cerises", "Poêlée de poulet, courgettes et tomates cerises au basilic", "poulet", "poele_fonte",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("courgettes", 700), ing("tomates cerises", 300),
   ing("basilic", 1, "piece"), ing("ail", 2, "piece"), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("poulet", 165), ("legume", 150), ("tomate", 65), ("huile", 4)],
  "1. Poulet en lanières, 5 min à la poêle fonte, réserver.\n2. Courgettes en demi-lunes, 6 min ; tomates cerises et ail, 2 min.\n3. Remettre le poulet, 1 min.\n4. Basilic hors du feu.",
  active=20, auto=0, batch=False, kids="Effeuiller le basilic", starch=("pates_semi_completes", "semoule"))


# ======================= Décembre 2026 : repas végétariens (œufs + légumineuses) et colin en sauce =======================
# Œufs durs : contexte toléré par le conjoint → plats partageables. Omelette, frittata, œufs pochés : « Sans conjoint »
# (placés seulement sur un repas où il n'est pas là). Les plats aux légumineuses sont « complets » : la lentille ou le
# haricot EST le féculent (pas de Lego en plus), donc au plus 2 créneaux par semaine : un dîner + une boîte. 3 œufs + légumineuse + laitage = 38–40 g de protéines, ≥ 3 g de leucine.
C.update({"colin": (17, 0, 0.8), "beurre": (0.7, 0.5, 82), "brocoli": (2.8, 2, 0.4)})
ALONE = "athlete_seule"
main("salade-lentilles-oeufs-durs-skyr", "Salade de lentilles aux œufs durs, sauce skyr-moutarde", "oeuf", "monsieur_cuisine",
  [ing("œufs", 15, "piece", GMS), ing("lentilles vertes", 260, store=GMS, pantry=True), ing("skyr 0 %", 300, store=GMS), ing("tomates cerises", 400),
   ing("moutarde", 20, store=GMS, pantry=True), ing("ciboulette", 1, "piece")],
  [("oeuf", 165), ("lentilles_cuites", 130), ("skyr", 60), ("tomate", 80)],
  "1. Lentilles rincées dans 1 L d'eau chaude : 30 min à 100 °C, sens inverse, vitesse 1. Pendant ce temps, œufs durs 10 min à l'eau bouillante (casserole).\n2. Égoutter, refroidir ; écaler les œufs durs.\n3. Sauce : skyr, moutarde, ciboulette, sel.\n4. Boîtes : lentilles, œufs durs coupés en deux, tomates cerises ; sauce à part. 3 jours au frais.",
  active=20, auto=30, yield_=2, fixed=True, cold=True, crud=True, swap="Carottes en rondelles vapeur à la place des tomates cerises", kids="Écaler les œufs durs", colors=("vert",), complete=True)
main("gratin-oeufs-durs-brocoli-lentilles", "Gratin d'œufs durs au brocoli et aux lentilles", "oeuf", "four_180",
  [ing("œufs", 15, "piece", GMS), ing("brocoli", 1000), ing("lentilles vertes", 280, store=GMS, pantry=True), ing("crème légère 15 %", 200, "ml", GMS),
   ing("moutarde", 15, store=GMS, pantry=True)],
  [("oeuf", 165), ("brocoli", 200), ("lentilles_cuites", 140), ("creme15", 40)],
  "1. Œufs durs : 10 min à l'eau bouillante, écaler. Lentilles : 30 min au Monsieur Cuisine (1 L d'eau chaude, 100 °C, sens inverse).\n2. Plat à gratin : lentilles, brocoli encore surgelé, œufs durs coupés en deux.\n3. Crème légère et moutarde mélangées par-dessus.\n4. Four 180 °C, 20 min. Un dîner + une boîte (3 jours au frais).",
  oven=180, active=20, auto=20, yield_=2, fixed=True, extra=[{"label": "Lentilles vertes (Monsieur Cuisine)", "appliance": "monsieur_cuisine", "prep_active_min": 5, "temps_cuisson_autonome_min": 30}], kids="Écaler les œufs durs", starch=("pomme_de_terre", "riz_basmati"), colors=("vert",), complete=True)
main("oeufs-durs-provencale-haricots-blancs", "Œufs durs à la provençale, haricots blancs et poivrons", "oeuf", "monsieur_cuisine",
  [ing("œufs", 15, "piece", GMS), ing("haricots blancs cuits", 900, store=GMS), ing("tomates concassées", 700, store=GMS), ing("poivrons en lanières surgelés", 350, store=PI),
   ing("oignons émincés surgelés", 150, store=PI), ing("emmental râpé", 50, store=GMS), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("oeuf", 165), ("haricots_blancs", 180), ("tomate", 135), ("legume", 65), ("oignon", 25), ("emmental", 10)],
  "1. Œufs durs : 10 min à l'eau bouillante, écaler.\n2. Oignons et poivrons encore surgelés 5 min dans le bol, tomates, herbes : 15 min à 100 °C, sens inverse.\n3. Haricots blancs rincés, 5 min.\n4. Œufs durs coupés en deux posés dans la sauce, emmental. Un dîner + une boîte (3 jours au frais).",
  active=20, auto=25, yield_=2, fixed=True, kids="Écaler les œufs durs", starch=("riz_basmati", "semoule"), colors=("vert",), complete=True)
main("shakshuka-haricots-blancs", "Shakshuka aux haricots blancs (œufs pochés dans la sauce tomate-poivrons)", "oeuf", "poele_fonte",
  [ing("œufs", 12, "piece", GMS), ing("haricots blancs cuits", 720, store=GMS), ing("tomates concassées", 800, store=GMS), ing("poivrons en lanières surgelés", 400, store=PI),
   ing("oignons émincés surgelés", 150, store=PI), ing("emmental râpé", 40, store=GMS), ing("paprika doux", 5, store=GMS, pantry=True), ing("cumin", 3, store=GMS, pantry=True)],
  [("oeuf", 165), ("haricots_blancs", 180), ("tomate", 160), ("legume", 80), ("oignon", 30), ("emmental", 10)],
  "1. Oignons et poivrons encore surgelés 6 min à la poêle fonte.\n2. Tomates, épices, haricots blancs rincés : 8 min.\n3. Creuser des puits, casser les œufs, couvrir 6 min (blancs pris).\n4. Emmental, servir aussitôt. Ne se garde pas.",
  active=20, auto=6, yield_=1, batch=False, office=False, fixed=True, egg=ALONE, kids="Rincer les haricots blancs", colors=("vert",), complete=True)
main("frittata-courgettes-cottage", "Frittata au four, courgettes et cottage cheese", "oeuf", "four_180",
  [ing("œufs", 15, "piece", GMS), ing("courgettes", 1000), ing("cottage cheese", 550, store=GMS), ing("ciboulette", 1, "piece")],
  [("oeuf", 165), ("legume", 200), ("cottage", 110)],
  "1. Courgettes en dés 6 min à la poêle, bien égoutter.\n2. Battre les œufs avec le cottage cheese, la ciboulette, sel.\n3. Tout dans un plat chemisé, four 180 °C, 25 min.\n4. Couper en parts : un repas + une boîte, froide ou tiède (3 jours au frais).",
  oven=180, active=15, auto=25, yield_=2, fixed=True, cold=True, egg=ALONE, kids="Battre les œufs", starch=("patate_douce", "riz_basmati"))
main("omelette-champignons-lentilles", "Omelette aux champignons, lentilles tièdes", "oeuf", "poele_fonte",
  [ing("œufs", 12, "piece", GMS), ing("champignons émincés surgelés", 600, store=PI), ing("lentilles vertes", 290, store=GMS, pantry=True), ing("persil", 1, "piece"),
   ing("huile d'olive", 10, "ml", GMS, pantry=True)],
  [("oeuf", 165), ("champignon", 150), ("lentilles_cuites", 180), ("huile", 2)],
  "1. Lentilles : 25 min au Monsieur Cuisine (ou reste du batch).\n2. Champignons encore surgelés à la poêle fonte jusqu'à évaporation, 8 min.\n3. Œufs battus par-dessus, 3 min, plier.\n4. Persil ; lentilles tièdes à côté.",
  active=15, auto=5, yield_=1, batch=False, office=False, fixed=True, egg=ALONE, extra=[{"label": "Lentilles vertes (Monsieur Cuisine)", "appliance": "monsieur_cuisine", "prep_active_min": 5, "temps_cuisson_autonome_min": 30}],
  kids="Battre les œufs", starch=("riz_basmati", "pomme_de_terre"), colors=("vert",), complete=True)

# Colin d'Alaska (poisson blanc à chair neutre, peu exposé au méthylmercure) : toujours en sauce, cuisson du jour.
main("colin-provencale-tomate-olives", "Colin d'Alaska à la provençale, tomate, olives et câpres", "poisson", "four_180",
  [ing("filets de colin d'Alaska", "FAM", store=PI), ing("filets de colin d'Alaska", "ATH", store=PI, scope="athlete"), ing("tomates concassées", 600, store=GMS),
   ing("olives noires dénoyautées", 60, store=GMS), ing("câpres", 30, store=GMS, pantry=True), ing("courgettes", 600), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("colin", 220), ("tomate", 120), ("olives", 12), ("capres", 6), ("legume", 120)],
  "1. Courgettes en rondelles au fond d'un plat, filets de colin encore surgelés par-dessus.\n2. Couvrir de tomates concassées, olives, câpres, herbes.\n3. Four 180 °C, 25 min : le colin cuit dans la sauce et en prend le goût.\n4. Servir bien nappé.",
  oven=180, active=10, auto=25, batch=False, storage=("frigo", 2, 0), reheat="2 min au micro-ondes, couvert", kids="Répartir les olives", starch=RS)
main("colin-gratine-moutarde-champignons", "Colin d'Alaska gratiné, sauce moutarde à l'ancienne et champignons", "poisson", "four_180",
  [ing("filets de colin d'Alaska", "FAM", store=PI), ing("filets de colin d'Alaska", "ATH", store=PI, scope="athlete"), ing("champignons émincés surgelés", 500, store=PI),
   ing("crème légère 15 %", 200, "ml", GMS), ing("moutarde à l'ancienne", 40, store=GMS), ing("emmental râpé", 50, store=GMS), ing("haricots verts extra-fins surgelés", 600, store=PI)],
  [("colin", 205), ("champignon", 100), ("creme15", 40), ("moutarde", 8), ("emmental", 10), ("legume", 120)],
  "1. Champignons encore surgelés au fond du plat, filets de colin par-dessus.\n2. Crème et moutarde mélangées, emmental.\n3. Four 180 °C, 25 min, jusqu'à ce que le dessus soit doré.\n4. Haricots verts au Varoma 20 min.",
  oven=180, active=10, auto=25, batch=False, storage=("frigo", 2, 0), reheat="2 min au micro-ondes, couvert", extra=varoma("Haricots verts vapeur (Varoma)"), kids="Parsemer l'emmental", starch=("pomme_de_terre", "riz_basmati"))
main("colin-beurre-citron-persil", "Colin d'Alaska au beurre citronné et persil, haricots verts", "poisson", "poele_fonte",
  [ing("filets de colin d'Alaska", "FAM", store=PI), ing("filets de colin d'Alaska", "ATH", store=PI, scope="athlete"), ing("beurre", 40, store=GMS), ing("citron", 2, "piece"),
   ing("persil", 1, "piece"), ing("haricots verts extra-fins surgelés", 700, store=PI)],
  [("colin", 225), ("beurre", 8), ("citron", 15), ("legume", 175)],
  "1. Haricots verts au Varoma 20 min.\n2. Filets de colin décongelés et bien séchés, 3 min par face à la poêle fonte.\n3. Beurre, jus de citron et persil : arroser 1 min (beurre mousseux).\n4. Napper et servir aussitôt.",
  active=15, auto=5, batch=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes", extra=varoma("Haricots verts vapeur (Varoma)"), kids="Presser les citrons", starch=("pomme_de_terre", "riz_basmati"))

# ======================= Décembre 2026 : « J'ai acheté » (promos du boucher) =======================
# Achats déclarés par l'Athlète ou le conjoint (rôtis, saucisses) : au moins une recette par morceau pour que le menu
# puisse les utiliser. Valeurs Ciqual (ANSES), relevées le 17/12/2026, viandes crues : bœuf, tende de tranche (le
# morceau du rôti) 23,1 / 0,57 / 2,34 ; porc, rôti cru 22,3 / 0,5 / 6,86 ; saucisse de Toulouse crue 13,3 / 0,64 / 29,5.
# Rôti de volaille farci : absent de Ciqual, estimé à 80 % de poulet cru (20,9 / 0 / 2,89) et 20 % de farce porc et
# bœuf crue (11,8 / 4,4 / 26,5). Partageable : l'Athlète a confirmé le 17/12/2026 que ceux achetés par le foyer sont
# sans œuf (étiquette vérifiée) ; la page « J'ai acheté » rappelle de vérifier l'étiquette à chaque achat.
C.update({"roti_boeuf": (23.1, 0.6, 2.3), "roti_porc": (22.3, 0.5, 6.9), "roti_volaille_farci": (19.1, 0.9, 7.6), "saucisse_toulouse": (13.3, 0.6, 29.5)})
LEU.update({"roti_boeuf": 0.077, "roti_porc": 0.084})
main("roti-boeuf-four-haricots-verts", "Rôti de bœuf au four, haricots verts", "boeuf", "four_180",
  [ing("rôti de bœuf", "FAM", store=FC), ing("rôti de bœuf", "ATH", store=FC, scope="athlete"), ing("haricots verts extra-fins surgelés", 900, store=PI),
   ing("moutarde à l'ancienne", 30, store=GMS, pantry=True), ing("thym", 1, "piece", pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("roti_boeuf", 165), ("legume", 200), ("moutarde", 6), ("huile", 4)],
  "1. Sortir le rôti 30 min avant ; huile, thym, sel.\n2. Four 220 °C, 10 min, puis 180 °C : 15 min par livre pour un rôti rosé (sonde : 55 °C à cœur).\n3. Reposer 10 min sous une feuille d'alu, trancher finement ; moutarde à table.\n4. Haricots verts au Varoma 20 min. Un dîner + deux boîtes : se mange aussi froid (sous vide, 5 jours).",
  oven=180, active=10, auto=40, yield_=3, cold=True, storage=("sous_vide", 5, 0), extra=varoma("Haricots verts vapeur (Varoma)"), kids="Masser le rôti avec l'huile et le thym", starch=("pomme_de_terre", "riz_basmati"))
main("roti-porc-four-carottes-moutarde", "Rôti de porc au four, carottes et moutarde à l'ancienne", "porc", "four_180",
  [ing("rôti de porc", "FAM", store=FC), ing("rôti de porc", "ATH", store=FC, scope="athlete"), ing("carottes en rondelles surgelées", 1000, store=PI),
   ing("oignons émincés surgelés", 200, store=PI), ing("moutarde à l'ancienne", 40, store=GMS, pantry=True), ing("bouillon de volaille", 200, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("roti_porc", 175), ("carotte", 200), ("oignon", 40), ("moutarde", 6)],
  "1. Badigeonner le rôti de moutarde, sel, poivre.\n2. Dans un plat : carottes et oignons encore surgelés, bouillon, thym ; le rôti par-dessus.\n3. Four 180 °C, 1 h 10 pour 1 kg (sonde : 68 °C à cœur), sans y toucher ; reposer 10 min, trancher.\n4. Un dîner + deux boîtes (sous vide, 5 jours) ; se mange aussi froid.",
  oven=180, active=10, auto=70, yield_=3, cold=True, storage=("sous_vide", 5, 0), kids="Badigeonner le rôti de moutarde au pinceau", starch=("pomme_de_terre", "pates_semi_completes", "riz_basmati"))
main("roti-volaille-farci-legumes-rotis", "Rôti de volaille farci, légumes rôtis", "poulet", "four_180",
  [ing("rôti de volaille farci", "FAM", store=FC), ing("rôti de volaille farci", "ATH", store=FC, scope="athlete"), ing("courgettes", 600), ing("poivrons", 400),
   ing("oignons rouges", 150), ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("roti_volaille_farci", 200), ("legume", 200), ("oignon", 30), ("huile", 3)],
  "1. Vérifier les allergènes sur l'étiquette du rôti (allergie du conjoint).\n2. Légumes en gros morceaux dans un plat, huile, herbes, sel ; le rôti au milieu, un verre d'eau au fond.\n3. Four 180 °C, 1 h 15 pour 1 kg (sonde : 75 °C à cœur), arroser une fois ; reposer 10 min, trancher.\n4. Un dîner + deux boîtes (sous vide, 5 jours). Plus gras qu'une volaille nature (chair à saucisse dans le rôti).",
  oven=180, active=10, auto=75, yield_=3, storage=("sous_vide", 5, 0), kids="Mélanger les légumes avec l'huile, à la main", starch=("pomme_de_terre", "quinoa", "riz_basmati"))
main("saucisses-lentilles-carottes-doufeu", "Saucisses aux lentilles et aux carottes (Doufeu)", "porc", "cocotte_doufeu",
  [ing("saucisses de Toulouse", "FAM", store=FC), ing("saucisses de Toulouse", "ATH", store=FC, scope="athlete"), ing("lentilles vertes", 300, store=GMS, pantry=True),
   ing("carottes en rondelles surgelées", 600, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("bouillon de volaille", 700, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("saucisse_toulouse", 100), ("lentilles_cuites", 150), ("carotte", 120), ("oignon", 25)],
  "1. Piquer les saucisses, les dorer 5 min dans la Doufeu et jeter le gras rendu.\n2. Lentilles rincées, carottes et oignons encore surgelés, bouillon, thym.\n3. Couvercle rempli de glaçons, 45 min à feu doux, sans surveillance.\n4. Un dîner + une boîte (frigo 3 jours, ou congélateur). Plat gras : proposé seulement quand des saucisses ont été achetées.",
  active=10, auto=45, yield_=2, fixed=True, storage=FREEZE, kids="Rincer les lentilles", starch=("pomme_de_terre", "riz_basmati"))

# ======================= Décembre 2026 : achats du conjoint (gnocchi, jambon, quenelles, andouillettes) =======================
# Athlète, 17/12/2026 : « mon mari a tendance aussi à acheter des gnocchi, des escalopes de poulet, du jambon, des quenelles,
# des andouillettes » ; « faut que les recettes collent avec mes macros cibles, et attention aussi à mes micronutriments ».
# Valeurs Ciqual (ANSES) relevées le 17/12/2026 : gnocchi à la pomme de terre, à cuire 4,66 / 35 / 1,42 ; quenelle de
# volaille, à cuire 9,37 / 14,7 / 10,1 ; andouillette, à cuire 18,8 / 0,5 / 16,3. Ces produits sont pauvres en protéines
# (gnocchi, quenelles) ou gras (quenelles, andouillettes) : petite portion, complétée par une protéine maigre ou des
# lentilles (fer, fibres), et au moins 200 g de légumes colorés (cadre Riché). Gnocchi et quenelles : partageables, le
# conjoint mange ceux qu'il achète (carte « Oui, les deux », Athlète, 17/12/2026).
C.update({"gnocchi": (4.7, 35, 1.4), "quenelle_volaille": (9.4, 14.7, 10.1), "andouillette": (18.8, 0.5, 16.3)})
main("gnocchi-poeles-poulet-courgettes-tomates", "Gnocchi poêlés, escalopes de poulet, courgettes et tomates", "poulet", "poele_fonte",
  [ing("escalopes de poulet", "FAM", store=FC), ing("escalopes de poulet", "ATH", store=FC, scope="athlete"), ing("gnocchi à poêler", 600, store=GMS),
   ing("courgettes", 700), ing("tomates cerises", 400), ing("basilic", 1, "piece"), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("poulet", 120), ("gnocchi", 150), ("legume", 175), ("tomate", 100), ("huile", 5)],
  "1. Escalopes en lanières, 5 min à la poêle fonte avec la moitié de l'huile ; réserver.\n2. Courgettes en demi-rondelles 6 min, puis tomates cerises 2 min.\n3. Gnocchi dans la même poêle, 5 min, jusqu'à ce qu'ils dorent.\n4. Tout mélanger, basilic. Assiette Athlète : 150 g de gnocchi (ils remplacent le féculent), les légumes à volonté.",
  active=20, auto=0, yield_=1, batch=False, office=False, storage=("frigo", 2, 0), kids="Effeuiller le basilic", colors=("jaune",), complete=True)
main("gratin-quenelles-jambon-brocoli", "Gratin de quenelles au jambon et au brocoli, sauce tomate", "jambon", "four_180",
  [ing("jambon blanc supérieur dégraissé", "FAM", store=GMS), ing("jambon blanc supérieur dégraissé", "ATH", store=GMS, scope="athlete"), ing("quenelles de volaille", 600, store=GMS),
   ing("brocoli", 1000), ing("coulis de tomate", 500, store=GMS), ing("skyr 0 %", 400, store=GMS), ing("emmental râpé", 50, store=GMS), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("jambon", 60), ("quenelle_volaille", 120), ("legume", 200), ("coulis", 100), ("skyr", 80), ("emmental", 10)],
  "1. Brocoli vapeur 10 min au Varoma.\n2. Plat à gratin : coulis de tomate, herbes, quenelles coupées en deux, brocoli, jambon en lanières.\n3. Skyr par-dessus, emmental.\n4. Four 180 °C, 25 min : les quenelles gonflent. Assiette Athlète : 120 g de quenelles (2 petites), beaucoup de brocoli. Un dîner + une boîte.",
  oven=180, active=15, auto=25, yield_=2, fixed=True, extra=varoma("Brocoli vapeur (Varoma)"), kids="Parsemer l'emmental", colors=("vert",), complete=True)
main("andouillettes-four-lentilles-carottes", "Andouillettes au four à la moutarde, lentilles et carottes", "porc", "four_180",
  [ing("andouillettes", "FAM", store=FC), ing("andouillettes", "ATH", store=FC, scope="athlete"), ing("lentilles vertes", 300, store=GMS, pantry=True),
   ing("carottes en rondelles surgelées", 800, store=PI), ing("oignons émincés surgelés", 150, store=PI), ing("moutarde à l'ancienne", 30, store=GMS, pantry=True), ing("persil", 1, "piece")],
  [("andouillette", 115), ("lentilles_cuites", 150), ("carotte", 160), ("oignon", 25), ("moutarde", 6)],
  "1. Lentilles, carottes et oignons encore surgelés : 30 min au Monsieur Cuisine (1 L d'eau chaude, 100 °C, sens inverse), égoutter.\n2. Andouillettes piquées sur une grille au-dessus d'un plat, four 200 °C, 20 min en les retournant : le gras tombe dans le plat, on le jette.\n3. Moutarde à table, persil.\n4. Un dîner + une boîte (frigo 3 jours). Charcuterie grasse : proposée seulement quand des andouillettes ont été achetées.",
  oven=200, active=10, auto=30, yield_=2, fixed=True, extra=[{"label": "Lentilles et carottes (Monsieur Cuisine)", "appliance": "monsieur_cuisine", "prep_active_min": 5, "temps_cuisson_autonome_min": 30}],
  kids="Rincer les lentilles", colors=("vert",), complete=True)

# ======================= Décembre 2026 : variété des légumes =======================
# Athlète, 17/12/2026 : le catalogue ne comptait que 10 légumes, la courgette dans un plat sur trois. Légumes validés :
# chou-fleur, butternut, fenouil, aubergine, betterave, salade, ratatouille, tomates, soupes en brique « type Liebig »
# (ni chou ni navet). Ciqual relevé le 17/12/2026 : butternut crue 1 / 5,4 / 0,1 ; betterave rouge cuite 1,44 / 7,13 / 0,4 ;
# soupe aux légumes variés préemballée 0,84 / 4,5 / 1,45 ; chou-fleur, fenouil et aubergine crus proches du « légume » moyen.
C.update({"butternut": (1, 5.4, 0.1), "betterave": (1.4, 7.1, 0.4), "soupe": (0.8, 4.5, 1.5)})
main("poulet-chou-fleur-roti-paprika", "Poulet et chou-fleur rôtis au paprika sur une seule plaque", "poulet", "four_180",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("chou-fleur en fleurettes surgelé", 1000, store=PI),
   ing("oignons rouges", 150), ing("paprika fumé", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 220), ("oignon", 30), ("huile", 5)],
  "1. Chou-fleur encore surgelé et oignons en quartiers sur la plaque, huile, paprika, sel.\n2. Filets de poulet coupés en deux dans l'épaisseur, posés par-dessus.\n3. Four 200 °C, 30 min, sans y toucher : le chou-fleur dore.\n4. Répartir : un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=10, auto=30, yield_=3, kids="Saupoudrer le paprika", starch=("quinoa", "semoule", "riz_basmati"))
main("dinde-chou-fleur-moutarde-monsieur-cuisine", "Mijoté de dinde au chou-fleur et à la moutarde (Monsieur Cuisine)", "dinde", "monsieur_cuisine",
  [ing("sauté de dinde en cubes", "FAM", store=FC), ing("sauté de dinde en cubes", "ATH", store=FC, scope="athlete"), ing("chou-fleur en fleurettes surgelé", 800, store=PI),
   ing("oignons émincés surgelés", 150, store=PI), ing("crème légère 15 %", 150, "ml", GMS), ing("moutarde à l'ancienne", 30, store=GMS, pantry=True)],
  [("dinde", 165), ("legume", 180), ("oignon", 30), ("creme15", 30), ("moutarde", 6)],
  "1. Oignons 3 min dans le bol, puis la dinde 5 min.\n2. Chou-fleur encore surgelé : 25 min à 100 °C, sens inverse, vitesse 1.\n3. Crème et moutarde en fin de cuisson.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=30, yield_=3, storage=FREEZE, kids="Verser le chou-fleur dans le bol", starch=("pomme_de_terre", "pates_semi_completes", "riz_basmati"))
main("porc-butternut-roti-thym", "Filet mignon de porc et butternut rôtie au thym", "porc", "four_180",
  [ing("filet mignon de porc en médaillons", "FAM", store=FC), ing("filet mignon de porc en médaillons", "ATH", store=FC, scope="athlete"), ing("butternut en cubes surgelée", 1000, store=PI),
   ing("oignons rouges", 150), ing("thym", 1, "piece", pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("porc_filet", 180), ("butternut", 220), ("oignon", 30), ("huile", 5)],
  "1. Butternut encore surgelée et oignons en quartiers sur la plaque, huile, thym, sel.\n2. Médaillons de porc posés par-dessus.\n3. Four 200 °C, 30 min, sans y toucher.\n4. Répartir : un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=10, auto=30, yield_=3, kids="Effeuiller le thym", starch=("quinoa", "semoule", "riz_basmati"))
main("veloute-butternut-emince-poulet", "Velouté de butternut et émincé de poulet au paprika", "poulet", "monsieur_cuisine",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("butternut en cubes surgelée", 1200, store=PI),
   ing("oignons émincés surgelés", 150, store=PI), ing("bouillon de volaille", 700, "ml", GMS, pantry=True), ing("crème légère 15 %", 100, "ml", GMS), ing("paprika doux", 5, store=GMS, pantry=True)],
  [("poulet", 170), ("butternut", 250), ("oignon", 30), ("creme15", 20)],
  "1. Butternut et oignons encore surgelés, bouillon : 25 min à 100 °C dans le bol, puis mixer 1 min avec la crème.\n2. Pendant ce temps, poulet en lanières roulé dans le paprika, 6 min à la poêle.\n3. Servir le velouté en entrée, le poulet et le féculent ensuite.\n4. Un dîner + une boîte : velouté dans un bocal, poulet à part.",
  active=15, auto=25, yield_=2, kids="Appuyer sur le bouton du mixeur", starch=("pates_semi_completes", "quinoa", "riz_basmati"))
main("soupe-legumes-brique-escalopes-dinde-citron", "Soupe de légumes en brique et escalopes de dinde au citron", "dinde", "poele_fonte",
  [ing("escalopes de dinde", "FAM", store=FC), ing("escalopes de dinde", "ATH", store=FC, scope="athlete"), ing("soupe de légumes variés en brique", 1000, "ml", GMS),
   ing("haricots verts extra-fins surgelés", 600, store=PI), ing("citron", 1, "piece"), ing("huile d'olive", 10, "ml", GMS, pantry=True)],
  [("dinde", 165), ("soupe", 300), ("legume", 130), ("huile", 3)],
  "1. Soupe réchauffée à la casserole : choisir une brique sans crème ni fromage, la liste d'ingrédients la plus courte.\n2. Haricots verts 4 min au micro-ondes.\n3. Escalopes 3 min par face à la poêle fonte, jus de citron.\n4. La soupe en entrée, l'escalope, les haricots verts et le féculent ensuite. Prêt en 15 min.",
  active=15, auto=0, batch=False, office=False, storage=("frigo", 2, 0), kids="Presser le citron", starch=("pates_semi_completes", "semoule", "riz_basmati"))
main("poulet-fenouil-citron-doufeu", "Poulet mijoté au fenouil et au citron (Doufeu)", "poulet", "cocotte_doufeu",
  [ing("hauts de cuisse de poulet sans peau", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("fenouil", 1000),
   ing("oignons émincés surgelés", 150, store=PI), ing("citron", 2, "piece"), ing("bouillon de volaille", 300, "ml", GMS, pantry=True), ing("thym", 1, "piece", pantry=True)],
  [("cuisse_poulet", 190), ("legume", 200), ("oignon", 30), ("citron", 15)],
  "1. Dorer le poulet 5 min dans la Doufeu.\n2. Fenouils émincés, oignons encore surgelés, citron en quartiers, bouillon, thym.\n3. Couvercle rempli de glaçons, 45 min à feu doux : le fenouil devient fondant et perd son goût d'anis.\n4. Un dîner + deux boîtes (frigo 3 jours, ou congélateur).",
  active=15, auto=45, yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=("pomme_de_terre", "semoule", "riz_basmati"))
main("crevettes-fenouil-tomate-wok", "Crevettes au fenouil et à la tomate", "crevettes", "wok_inox",
  [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete"), ing("fenouil", 800), ing("tomates concassées", 400, store=GMS),
   ing("ail", 2, "piece"), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("crevettes", 185), ("legume", 200), ("tomate", 100), ("huile", 4)],
  "1. Fenouil émincé très fin, 8 min au wok avec l'huile et l'ail.\n2. Tomates concassées, 5 min.\n3. Crevettes décongelées, 3 min : elles doivent juste rosir.\n4. Servir aussitôt.",
  active=20, auto=0, batch=False, office=False, storage=("frigo", 2, 0), kids="Compter les crevettes", starch=("pates_semi_completes", "semoule", "riz_basmati"))
main("boeuf-hache-aubergines-tomate-four", "Gratin d'aubergines au bœuf haché et à la tomate", "boeuf", "four_180",
  [ing("bœuf haché 5 % MG", "FAM", store=FC), ing("bœuf haché 5 % MG", "ATH", store=FC, scope="athlete"), ing("aubergines grillées surgelées", 900, store=PI),
   ing("tomates concassées", 600, store=GMS), ing("oignons émincés surgelés", 150, store=PI), ing("emmental râpé", 60, store=GMS), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("boeuf5", 165), ("legume", 180), ("tomate", 120), ("oignon", 30), ("emmental", 12)],
  "1. Bœuf haché et oignons 5 min à la poêle, tomates concassées, herbes, 5 min.\n2. Plat à gratin : une couche d'aubergines encore surgelées, la viande, une couche d'aubergines.\n3. Emmental, four 180 °C, 30 min.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  oven=180, active=15, auto=30, yield_=3, storage=FREEZE, kids="Parsemer l'emmental", starch=("pates_semi_completes", "semoule", "riz_basmati"))
main("porc-ratatouille-aubergines-monsieur-cuisine", "Sauté de porc à la ratatouille d'aubergines (Monsieur Cuisine)", "porc", "monsieur_cuisine",
  [ing("filet mignon de porc", "FAM", store=FC), ing("filet mignon de porc", "ATH", store=FC, scope="athlete"), ing("aubergines grillées surgelées", 600, store=PI),
   ing("poivrons en lanières surgelés", 300, store=PI), ing("courgettes", 300), ing("tomates concassées", 400, store=GMS), ing("oignons émincés surgelés", 150, store=PI), ing("herbes de Provence", 5, store=GMS, pantry=True)],
  [("porc_filet", 180), ("legume", 240), ("tomate", 80), ("oignon", 30)],
  "1. Oignons 3 min dans le bol, puis le porc émincé 5 min.\n2. Aubergines et poivrons encore surgelés, courgettes en dés, tomates, herbes : 30 min à 100 °C, sens inverse, vitesse 1.\n3. Rectifier l'assaisonnement.\n4. Un dîner + deux boîtes ; se congèle très bien.",
  active=10, auto=35, yield_=3, storage=FREEZE, kids="Verser les aubergines dans le bol", starch=("semoule", "quinoa", "riz_basmati"))
main("dinde-tomates-provencales-four", "Escalopes de dinde et tomates à la provençale au four", "dinde", "four_180",
  [ing("escalopes de dinde", "FAM", store=FC), ing("escalopes de dinde", "ATH", store=FC, scope="athlete"), ing("tomates", 1200), ing("ail", 2, "piece"),
   ing("persil", 1, "piece"), ing("herbes de Provence", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("dinde", 165), ("tomate", 250), ("huile", 5)],
  "1. Tomates coupées en deux dans un plat, ail haché, herbes, huile, sel.\n2. Four 200 °C, 15 min.\n3. Poser les escalopes entre les tomates, 12 min de plus.\n4. Persil. Un dîner + une boîte (frigo 3 jours).",
  oven=200, active=10, auto=27, yield_=2, kids="Hacher le persil aux ciseaux", starch=("semoule", "quinoa", "riz_basmati"))
main("salade-poulet-betterave-mache", "Salade de poulet, betterave et mâche, sauce skyr-moutarde", "poulet", "air_fry",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("betteraves cuites sous vide", 600), ing("mâche", 250),
   ing("skyr 0 %", 200, store=GMS), ing("moutarde", 15, store=GMS, pantry=True), ing("cerneaux de noix", 40, store=GMS, pantry=True)],
  [("poulet", 165), ("betterave", 130), ("salade", 60), ("skyr", 40), ("noix", 8), ("moutarde", 3)],
  "1. Poulet à l'Air Fry 200 °C, 16 min, puis en tranches.\n2. Betteraves en dés.\n3. Sauce : skyr, moutarde, une cuillère d'eau.\n4. Dresser : mâche, betterave, poulet, noix, sauce à part. Se mange froid ; mâche à part dans la boîte.",
  oven=200, active=15, auto=16, yield_=2, cold=True, crud=True, swap="Betterave tiède et haricots verts vapeur à la place de la mâche", kids="Dresser son assiette", starch=("pomme_de_terre", "quinoa"))
main("dinde-betteraves-carottes-roties", "Dinde, betteraves et carottes rôties au thym", "dinde", "four_180",
  [ing("escalopes de dinde", "FAM", store=FC), ing("escalopes de dinde", "ATH", store=FC, scope="athlete"), ing("betteraves crues", 700), ing("carottes", 400),
   ing("oignons rouges", 150), ing("thym", 1, "piece", pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("dinde", 165), ("betterave", 140), ("carotte", 80), ("oignon", 30), ("huile", 5)],
  "1. Betteraves et carottes pelées, en bâtonnets fins, oignons en quartiers : sur la plaque, huile, thym, sel.\n2. Four 200 °C, 20 min.\n3. Ajouter les escalopes en lanières, 12 min de plus.\n4. Répartir : un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=15, auto=32, yield_=3, kids="Mélanger les légumes avec l'huile, à la main", starch=("quinoa", "semoule", "riz_basmati"))

# ======================= Décembre 2026 : saveurs à découvrir =======================
# Athlète, 21/12/2026 : « je veux avoir de la diversité au sein de ma semaine et entre mes semaines […] simples mais
# savoureuses et respectueuses de mes critères dont le batch cooking. Je veux aussi goûter des choses dont je n'ai pas
# l'habitude ». Plats d'ailleurs adaptés au foyer : ni curry, ni coco en plat salé, ni pois chiches, ni sauce de poisson
# (remplacée par la sauce soja), ni œuf non toléré ; piment toujours à part. Neuf plats recoupés avec une
# recette publiée (sources dans docs/DECISIONS.md), les autres d'après l'usage ; portions recalculées ; aucun goûté.
# Ciqual (ANSES) relevé le 21/12/2026 : feta 15,1 / 0,5 / 24,3 ; tahin 17,7 / 13,8 / 53,4 ; beurre de cacahuète
# 22,2 / 17,3 / 51,4 ; cacahuète grillée 23,5 / 14,4 / 51,9 ; pruneau 1,6 / 55,4 / 0,4 ; miso 11,7 / 18,1 / 6 ; pousses de
# haricot mungo 2,6 / 3,4 / 0,3 ; vermicelles de soja secs 0,3 / 84,7 / 0,1 ; mangue 0,6 / 14,3 / 0,3 ; coco râpée
# 6,8 / 7,8 / 66,8 ; fond d'artichaut surgelé 1,9 / 7 / 0,4 ; panais 1,2 / 12,6 / 0,3 ; lentilles corail cuites
# 10,6 / 15 / 0,5 ; pistache 18,4 / 14,9 / 51,6 ; noisette 14,4 / 7,2 / 56,9 ; datte 1,8 / 64,7 / 0,3 ; semoule crue
# 11,8 / 69,8 / 1,3 ; orange 0,8 / 8 / 0,3.
C.update({"feta": (15.1, 0.5, 24.3), "tahin": (17.7, 13.8, 53.4), "beurre_cacahuete": (22.2, 17.3, 51.4), "cacahuete": (23.5, 14.4, 51.9),
          "pruneau": (1.6, 55.4, 0.4), "miso": (11.7, 18.1, 6), "pousses": (2.6, 3.4, 0.3), "vermicelle_soja": (0.3, 84.7, 0.1),
          "mangue": (0.6, 14.3, 0.3), "coco": (6.8, 7.8, 66.8), "artichaut": (1.9, 7, 0.4), "panais": (1.2, 12.6, 0.3),
          "lentilles_corail": (10.6, 15, 0.5), "pistache": (18.4, 14.9, 51.6), "noisette": (14.4, 7.2, 56.9), "datte": (1.8, 64.7, 0.3),
          "semoule_crue": (11.8, 69.8, 1.3), "orange": (0.8, 8, 0.3), "sesame": (17.7, 12.8, 49.7), "airelles": (0.3, 50, 0.2)})
LEU["lentilles_corail"] = 0.073
def meat(name): return [ing(name, "FAM", store=FC), ing(name, "ATH", store=FC, scope="athlete")]
def shrimp(): return [ing("crevettes crues décortiquées", "FAM", store=PI), ing("crevettes crues décortiquées", "ATH", store=PI, scope="athlete")]
OIL = lambda q=15: ing("huile d'olive", q, "ml", GMS, pantry=True)
SOJA = lambda q=50: ing("sauce soja", q, "ml", GMS, pantry=True)
ONION = lambda q=150: ing("oignons émincés surgelés", q, store=PI)
CAROT = lambda q: ing("carottes en rondelles surgelées", q, store=PI)
BOX3 = "Un dîner + deux boîtes ; se congèle très bien."

# --- Au batch : on lance, ça cuit seul ---
main("poulet-yassa-oignons-citron", "Poulet yassa, oignons fondants au citron (Sénégal)", "poulet", "cocotte_doufeu",
  meat("hauts de cuisse de poulet sans peau") + [ONION(800), CAROT(600), ing("citrons", 3, "piece"), ing("moutarde", 30, store=GMS, pantry=True),
   ing("olives vertes dénoyautées", 60, store=GMS), OIL()],
  [("cuisse_poulet", 185), ("oignon", 120), ("carotte", 100), ("citron", 20), ("olives", 9), ("moutarde", 5), ("huile", 2)],
  "1. Mélanger poulet, jus des citrons, moutarde, sel ; dorer 5 min dans la Doufeu.\n2. Oignons et carottes encore surgelés par-dessus, avec le reste du jus.\n3. Couvercle rempli de glaçons, 45 min à feu doux : les oignons fondent et font la sauce.\n4. Olives en fin de cuisson. " + BOX3,
  active=10, auto=45, yield_=3, storage=FREEZE, kids="Presser les citrons", starch=("semoule", "quinoa", "riz_basmati"))
main("poulet-georgien-tomates-coriandre", "Tchakhokhbili : poulet géorgien aux tomates et aux herbes", "poulet", "cocotte_doufeu",
  meat("hauts de cuisse de poulet sans peau") + [ing("tomates", 1200), ONION(300), ing("ail", 3, "piece"), ing("coriandre", 1, "piece"), ing("basilic", 1, "piece"), ing("persil", 1, "piece")],
  [("cuisse_poulet", 190), ("tomate", 220), ("oignon", 50), ("ail", 3)],
  "1. Dorer le poulet 5 min dans la Doufeu, sans matière grasse ajoutée.\n2. Oignons encore surgelés, tomates en quartiers, ail, sel : aucune eau, le poulet cuit dans le jus des tomates.\n3. Couvercle rempli de glaçons, 45 min à feu doux.\n4. Beaucoup d'herbes hors du feu : c'est elles qui font le plat. " + BOX3,
  active=10, auto=45, yield_=3, storage=FREEZE, kids="Couper les tomates (couteau à bout rond)", starch=("pomme_de_terre", "quinoa", "riz_basmati"))
main("tajine-poulet-butternut-pruneaux", "Tajine de poulet, butternut et pommes au miel et à la cannelle", "poulet", "cocotte_doufeu",
  meat("hauts de cuisse de poulet sans peau") + [ing("butternut en cubes surgelée", 900, store=PI), ONION(200), ing("pommes", 300, store=GF), ing("miel", 25, store=GMS, pantry=True),
   ing("amandes", 40, store=GMS), ing("ras el hanout doux", 6, store=GMS), ing("cannelle", 3, store=GMS, pantry=True), ing("bouillon de volaille", 200, "ml", GMS, pantry=True)],
  [("cuisse_poulet", 180), ("butternut", 160), ("oignon", 35), ("pomme", 51), ("miel", 4), ("amandes", 6)],
  "1. Poulet, ras el hanout et cannelle 5 min dans la Doufeu.\n2. Oignons et butternut encore surgelés, pommes en gros quartiers, miel, bouillon.\n3. Couvercle rempli de glaçons, 45 min à feu doux.\n4. Amandes concassées au moment de servir. " + BOX3,
  active=10, auto=45, yield_=3, storage=FREEZE, kids="Concasser les amandes", starch=("semoule", "quinoa", "riz_basmati"))
main("mafe-poulet-leger-carottes", "Mafé de poulet léger, sauce cacahuète-tomate (Mali)", "poulet", "monsieur_cuisine",
  meat("filets de poulet") + [CAROT(700), ONION(), ing("coulis de tomate", 400, store=GMS), ing("beurre de cacahuète sans sucre ajouté", 90, store=GMS),
   ing("bouillon de volaille", 300, "ml", GMS, pantry=True), ing("ail", 2, "piece")],
  [("poulet", 160), ("carotte", 120), ("coulis", 65), ("oignon", 25), ("beurre_cacahuete", 15)],
  "1. Oignons et ail 3 min dans le bol.\n2. Poulet en gros cubes, carottes encore surgelées, coulis, bouillon : 25 min à 100 °C, sens inverse, vitesse 1.\n3. Beurre de cacahuète, 5 min de plus : la sauce devient veloutée.\n4. Piment à part, pour ceux qui aiment. " + BOX3,
  active=10, auto=35, yield_=3, storage=FREEZE, kids="Peser le beurre de cacahuète", starch=("patate_douce", "semoule", "riz_basmati"))
main("goulash-boeuf-poivrons-doufeu", "Goulash hongrois au bœuf, paprika et poivrons (Doufeu)", "boeuf", "cocotte_doufeu",
  meat("bœuf à braiser maigre en cubes") + [ing("poivrons en lanières surgelés", 700, store=PI), CAROT(300), ONION(300), ing("concentré de tomate", 40, store=GMS, pantry=True),
   ing("paprika doux", 20, store=GMS), ing("cumin", 3, store=GMS, pantry=True)],
  [("boeuf_braiser", 180), ("legume", 120), ("carotte", 50), ("oignon", 50), ("concentre", 7)],
  "1. Oignons encore surgelés et bœuf, 5 min dans la Doufeu.\n2. Hors du feu, tout le paprika (il brûle vite), cumin, concentré, poivrons, carottes, deux verres d'eau.\n3. Couvercle rempli de glaçons, 3 h à feu doux, sans surveillance.\n4. Encore meilleur le lendemain. " + BOX3,
  active=10, auto=180, yield_=3, storage=FREEZE, kids="Mesurer le paprika", starch=("pomme_de_terre", "pates_semi_completes", "riz_basmati"))
main("porc-braise-cinq-epices-champignons", "Porc braisé chinois au soja, cinq-épices et champignons", "porc", "cocotte_doufeu",
  meat("échine de porc dégraissée") + [ing("champignons émincés surgelés", 700, store=PI), CAROT(300), SOJA(60), ing("miel", 25, store=GMS, pantry=True),
   ing("gingembre frais", 20), ing("mélange cinq-épices", 4, store=GMS), ing("ail", 2, "piece")],
  [("echine", 170), ("champignon", 120), ("carotte", 50), ("soja", 10), ("miel", 4)],
  "1. Porc en gros cubes, 5 min dans la Doufeu ; jeter le gras rendu.\n2. Soja, miel, gingembre, ail, cinq-épices, un verre d'eau ; champignons et carottes encore surgelés.\n3. Couvercle rempli de glaçons, 1 h 30 à feu doux : la viande se défait à la cuillère.\n4. " + BOX3,
  active=10, auto=90, yield_=3, storage=FREEZE, kids="Râper le gingembre", starch=("quinoa", "pates_semi_completes", "riz_basmati"))
main("poulet-shawarma-chou-fleur", "Poulet shawarma et chou-fleur rôtis, sauce skyr-tahin", "poulet", "four_180",
  meat("filets de poulet") + [ing("chou-fleur en fleurettes surgelé", 1000, store=PI), ing("oignons rouges", 150), ing("skyr 0 %", 250, store=GMS), ing("tahin (purée de sésame)", 40, store=GMS),
   ing("citron", 1, "piece"), ing("cumin", 5, store=GMS, pantry=True), ing("paprika doux", 5, store=GMS, pantry=True), ing("cannelle", 2, store=GMS, pantry=True), OIL()],
  [("poulet", 155), ("legume", 200), ("oignon", 25), ("skyr", 40), ("tahin", 7), ("huile", 3)],
  "1. Poulet en lanières, chou-fleur encore surgelé et oignons : huile, cumin, paprika, cannelle, sel, le tout sur une plaque.\n2. Four 200 °C, 30 min, sans y toucher.\n3. Sauce froide : skyr, tahin, jus de citron, un trait d'eau.\n4. Un dîner + deux boîtes (frigo 3 jours), sauce à part.",
  oven=200, active=10, auto=30, yield_=3, kids="Mélanger les épices", starch=("semoule", "quinoa", "riz_basmati"))
main("souvlaki-porc-tzatziki", "Souvlaki de porc au citron et à l'origan, tzatziki", "porc", "air_fry",
  meat("filet mignon de porc") + [ing("concombre", 1, "piece"), ing("tomates cerises", 500), ing("skyr 0 %", 350, store=GMS), ing("citron", 1, "piece"), ing("menthe", 1, "piece"),
   ing("ail", 2, "piece"), ing("origan", 4, store=GMS, pantry=True), OIL(20)],
  [("porc_filet", 160), ("tomate", 100), ("salade", 60), ("skyr", 65), ("huile", 4)],
  "1. Porc en cubes de 3 cm : huile, jus de citron, origan, sel.\n2. Air Fry 200 °C, 14 min, en secouant à mi-cuisson.\n3. Tzatziki : concombre râpé et pressé, skyr, ail, menthe.\n4. Un dîner + une boîte (frigo 3 jours) : tzatziki et tomates cerises à part.",
  oven=200, active=15, auto=14, yield_=2, cold=True, crud=True, swap="Courgettes rôties à la place du concombre et des tomates crues", kids="Râper et presser le concombre", starch=("pomme_de_terre", "semoule", "riz_basmati"))
main("boulettes-suedoises-petits-pois", "Boulettes suédoises au four, petits pois et airelles", "boeuf", "four_180",
  meat("bœuf haché 5 % MG") + [ing("petits pois doux extra-fins surgelés", 800, store=PI), ONION(100), ing("flocons d'avoine", 30, store=GMS, pantry=True), ing("crème légère 15 %", 150, "ml", GMS),
   ing("bouillon de bœuf", 200, "ml", GMS, pantry=True), ing("airelles en bocal", 80, store=GMS), ing("aneth", 1, "piece")],
  [("boeuf5", 145), ("petits_pois", 130), ("oignon", 15), ("avoine", 5), ("creme15", 25), ("airelles", 12)],
  "1. Bœuf haché, oignons, flocons d'avoine, sel : rouler une trentaine de petites boulettes (aucun liant à ajouter).\n2. Four 200 °C, 18 min.\n3. Sauce : bouillon et crème, 5 min à la casserole, aneth. Petits pois 5 min à l'eau.\n4. Une cuillère d'airelles à côté : le sucré-salé fait tout. " + BOX3,
  oven=200, active=15, auto=18, yield_=3, storage=FREEZE, kids="Rouler les boulettes", starch=("pomme_de_terre", "riz_basmati"))
main("kefta-boeuf-aubergines-tomate", "Kefta de bœuf aux aubergines et à la tomate, cumin et cannelle", "boeuf", "four_180",
  meat("bœuf haché 5 % MG") + [ing("aubergines grillées surgelées", 900, store=PI), ing("tomates concassées", 600, store=GMS), ONION(100), ing("cumin", 5, store=GMS, pantry=True),
   ing("cannelle", 2, store=GMS, pantry=True), ing("coriandre", 1, "piece")],
  [("boeuf5", 170), ("legume", 180), ("tomate", 120), ("oignon", 15)],
  "1. Bœuf haché, cumin, cannelle, la moitié de la coriandre, sel : former des petits rouleaux.\n2. Dans un plat : aubergines encore surgelées, oignons, tomates concassées ; kefta par-dessus.\n3. Four 200 °C, 30 min.\n4. Reste de coriandre au moment de servir. " + BOX3,
  oven=200, active=15, auto=30, yield_=3, storage=FREEZE, kids="Former les kefta", starch=("semoule", "quinoa", "riz_basmati"))
main("poulet-piri-piri-poivrons-mais", "Poulet piri-piri doux, poivrons et maïs rôtis (Portugal)", "poulet", "four_180",
  meat("filets de poulet") + [ing("poivrons en lanières surgelés", 900, store=PI), ing("maïs doux", 200, store=GMS), ing("citron", 1, "piece"), ing("ail", 3, "piece"),
   ing("paprika fumé", 8, store=GMS, pantry=True), ing("origan", 3, store=GMS, pantry=True), OIL(20)],
  [("poulet", 160), ("legume", 160), ("mais", 35), ("citron", 8), ("huile", 5)],
  "1. Marinade : jus de citron, ail, paprika fumé, origan, huile, sel ; en enrober le poulet.\n2. Poivrons encore surgelés et maïs sur la plaque, poulet par-dessus.\n3. Four 200 °C, 30 min, sans y toucher.\n4. Piment à table. Un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=10, auto=30, yield_=3, kids="Badigeonner la marinade au pinceau", starch=("patate_douce", "pomme_de_terre", "riz_basmati"))
main("poulet-artichauts-petits-pois-menthe", "Poulet à la romaine, artichauts, petits pois et menthe", "poulet", "cocotte_doufeu",
  meat("filets de poulet") + [ing("fonds d'artichaut surgelés", 700, store=PI), ing("petits pois doux extra-fins surgelés", 300, store=PI), ing("échalotes", 3, "piece"), ing("citron", 1, "piece"),
   ing("bouillon de volaille", 250, "ml", GMS, pantry=True), ing("menthe", 1, "piece"), OIL(20)],
  [("poulet", 160), ("artichaut", 120), ("petits_pois", 50), ("oignon", 12), ("huile", 4)],
  "1. Poulet en gros morceaux et échalotes, 5 min dans la Doufeu avec l'huile.\n2. Artichauts en quartiers et petits pois encore surgelés, bouillon, jus de citron.\n3. Couvercle rempli de glaçons, 35 min à feu doux.\n4. Menthe hors du feu. Un dîner + deux boîtes (frigo 3 jours, ou congélateur).",
  active=10, auto=35, yield_=3, storage=FREEZE, kids="Remplir le couvercle de glaçons", starch=("pates_semi_completes", "pomme_de_terre", "riz_basmati"))
main("porc-panais-carottes-miel-cumin", "Filet mignon de porc, panais et carottes rôtis au miel et au cumin", "porc", "four_180",
  meat("filet mignon de porc en médaillons") + [ing("panais", 700), CAROT(400), ing("miel", 20, store=GMS, pantry=True), ing("cumin", 5, store=GMS, pantry=True), OIL(20)],
  [("porc_filet", 175), ("panais", 110), ("carotte", 70), ("miel", 3), ("huile", 5)],
  "1. Panais pelés en bâtonnets et carottes encore surgelées sur la plaque : huile, miel, cumin, sel.\n2. Four 200 °C, 15 min.\n3. Médaillons de porc par-dessus, 18 min de plus.\n4. Le panais a un petit goût de noisette sucrée. Un dîner + deux boîtes (frigo 3 jours).",
  oven=200, active=15, auto=33, yield_=3, kids="Enrober les légumes de miel, à la main", starch=("quinoa", "semoule", "riz_basmati"))
main("soupe-turque-lentilles-corail-poulet", "Soupe turque de lentilles corail et émincé de poulet au cumin", "poulet", "monsieur_cuisine",
  meat("filets de poulet") + [ing("lentilles corail", 400, store=GMS, pantry=True), CAROT(500), ONION(), ing("concentré de tomate", 40, store=GMS, pantry=True), ing("bouillon de volaille", 1200, "ml", GMS, pantry=True),
   ing("citron", 1, "piece"), ing("cumin", 5, store=GMS, pantry=True), ing("menthe", 1, "piece"), OIL()],
  [("poulet", 100), ("lentilles_corail", 150), ("carotte", 85), ("oignon", 25), ("concentre", 6), ("huile", 3)],
  "1. Oignons, carottes encore surgelées, concentré : 3 min dans le bol.\n2. Lentilles rincées, bouillon, cumin : 25 min à 100 °C, puis mixer 30 s.\n3. Pendant ce temps, poulet en lanières et cumin, 6 min à la poêle.\n4. Soupe, poulet, menthe et un trait de citron. Les lentilles remplacent le féculent. " + BOX3,
  active=15, auto=30, yield_=3, storage=FREEZE, colors=("vert",), complete=True, kids="Rincer les lentilles")

# --- Cuissons du jour : week-end, ou soir avec un peu de temps ---
main("bulgogi-boeuf-carottes-pousses-soja", "Bulgogi : bœuf coréen à la poire, carottes et pousses de soja", "boeuf", "wok_inox",
  meat("rumsteck en lanières") + [ing("poire", 1, "piece"), CAROT(500), ing("pousses de soja fraîches (haricot mungo)", 350), SOJA(60), ing("miel", 15, store=GMS, pantry=True), ing("ail", 2, "piece"),
   ing("huile de sésame", 15, "ml", GMS), ing("graines de sésame", 15, store=GMS)],
  [("rumsteck", 170), ("carotte", 100), ("pousses", 70), ("poire", 25), ("soja", 12), ("miel", 3), ("huile", 3), ("sesame", 3)],
  "1. Marinade : poire râpée, soja, miel, ail, huile de sésame ; y laisser le bœuf le temps de cuire les légumes (ou depuis le matin).\n2. Carottes 5 min au wok avec un fond d'eau, puis pousses de soja 2 min ; réserver.\n3. Wok très chaud, bœuf 3 min en deux fois.\n4. Tout réunir, graines de sésame.",
  active=20, auto=0, batch=False, kids="Râper la poire", starch=("quinoa", "pates_semi_completes", "riz_basmati"))
main("larb-poulet-menthe-citron-vert", "Larb du Laos : poulet haché, menthe et citron vert en feuilles de salade", "poulet", "wok_inox",
  meat("filets de poulet") + [ing("salade verte", 1, "piece"), ing("concombre", 1, "piece"), ing("citrons verts", 3, "piece"), ing("menthe", 2, "piece"), ing("coriandre", 1, "piece"),
   ing("échalotes", 2, "piece"), SOJA(40), ing("cacahuètes grillées sans sel", 40, store=GMS)],
  [("poulet", 160), ("salade", 130), ("oignon", 10), ("soja", 8), ("cacahuete", 8)],
  "1. Hacher le poulet cru : 5 s vitesse 5 au Monsieur Cuisine.\n2. Wok, un fond d'eau, 5 min en l'émiettant, sans huile.\n3. Hors du feu : échalotes, soja, jus des citrons verts, menthe et coriandre à pleines mains.\n4. On mange avec les doigts, dans une feuille de salade, avec concombre et cacahuètes.",
  active=15, auto=0, batch=False, storage=("frigo", 2, 0), cold=True, crud=True, swap="Carottes en rondelles vapeur à la place de la salade et du concombre", kids="Effeuiller la menthe", starch=("quinoa", "semoule", "riz_basmati"))
main("poulet-kung-pao-poivrons-cacahuetes", "Poulet kung pao doux, poivrons et cacahuètes (Chine)", "poulet", "wok_inox",
  meat("filets de poulet") + [ing("poivrons en lanières surgelés", 800, store=PI), ing("cacahuètes grillées sans sel", 60, store=GMS), SOJA(50), ing("vinaigre de cidre", 20, "ml", GMS, pantry=True),
   ing("miel", 15, store=GMS, pantry=True), ing("fécule de maïs", 10, store=GMS, pantry=True), ing("gingembre frais", 15), ing("ail", 2, "piece")],
  [("poulet", 150), ("legume", 160), ("cacahuete", 12), ("soja", 10), ("miel", 3), ("maizena", 2)],
  "1. Sauce : soja, vinaigre, miel, fécule, trois cuillères d'eau.\n2. Poulet en dés 5 min au wok très chaud ; réserver.\n3. Poivrons encore surgelés, ail et gingembre, 5 min.\n4. Remettre le poulet, la sauce 1 min, les cacahuètes. Piment à table.",
  active=20, auto=0, batch=False, kids="Mélanger la sauce", starch=("quinoa", "pates_semi_completes", "riz_basmati"))
main("bo-bun-boeuf-citronnelle", "Bo bun : bœuf à la citronnelle, vermicelles de soja et crudités", "boeuf", "wok_inox",
  meat("rumsteck en lanières") + [ing("vermicelles de soja", 280, store=GMS), ing("salade verte", 1, "piece"), ing("carottes râpées", 300), ing("concombre", 1, "piece"), ing("menthe", 1, "piece"),
   ing("citronnelle", 1, "piece"), ing("citrons verts", 2, "piece"), SOJA(60), ing("miel", 20, store=GMS, pantry=True), ing("cacahuètes grillées sans sel", 40, store=GMS)],
  [("rumsteck", 150), ("vermicelle_soja", 65), ("salade", 90), ("carotte", 60), ("soja", 12), ("miel", 4), ("cacahuete", 8)],
  "1. Vermicelles 5 min dans l'eau bouillante, rincer à l'eau froide.\n2. Sauce : jus des citrons verts, soja, miel, trois cuillères d'eau.\n3. Bœuf et citronnelle hachée, 3 min au wok très chaud.\n4. Dans un grand bol : salade, vermicelles, carottes, concombre, bœuf, menthe, cacahuètes, sauce. Assiette Athlète : 65 g de vermicelles secs, ils remplacent le féculent.",
  active=20, auto=0, yield_=1, batch=False, office=False, storage=("frigo", 2, 0), colors=("jaune",), complete=True, crud=True, swap="Courgettes en rubans, poêlées, à la place des crudités", kids="Composer son bol")
main("crevettes-saganaki-feta", "Crevettes saganaki, tomates fondantes et feta (Grèce)", "crevettes", "poele_fonte",
  shrimp() + [ing("tomates cerises", 1000), ing("feta", 100, store=GMS), ing("échalotes", 2, "piece"), ing("ail", 2, "piece"), ing("origan", 4, store=GMS, pantry=True), OIL(10)],
  [("crevettes", 165), ("tomate", 230), ("feta", 22), ("oignon", 10), ("huile", 2)],
  "1. Échalotes et ail 2 min dans l'huile.\n2. Tomates cerises et origan, 8 min : elles éclatent et font la sauce.\n3. Crevettes décongelées, 3 min.\n4. Feta émiettée par-dessus, couvrir 1 min, servir dans la poêle.",
  active=15, auto=0, yield_=1, batch=False, office=False, storage=("frigo", 2, 0), kids="Émietter la feta", starch=("pates_semi_completes", "pomme_de_terre", "riz_basmati"))
main("moules-citronnelle-gingembre", "Moules à la citronnelle et au gingembre (Vietnam)", "moules", "wok_inox",
  [ing("moules de bouchot", 3200), ing("carottes en rondelles surgelées", 500, store=PI), ing("citronnelle", 2, "piece"), ing("gingembre frais", 20), ing("échalotes", 3, "piece"),
   ing("citron vert", 1, "piece"), ing("coriandre", 1, "piece"), OIL(10)],
  [("moules", 225), ("carotte", 120), ("oignon", 15), ("huile", 2)],
  "1. Échalotes, gingembre et citronnelle écrasée, 2 min dans l'huile ; carottes encore surgelées et un verre d'eau, 5 min.\\n2. Moules triées et rincées, à couvert, feu vif, 5 min : elles sont prêtes quand elles s'ouvrent (jeter celles restées fermées).\\n3. Jus de citron vert et coriandre.\\n4. Le jus se boit à la cuillère. Portion Athlète : environ 850 g avec coquilles.",
  active=20, auto=0, yield_=1, batch=False, office=False, fixed=True, storage=("frigo", 1, 0), kids="Trier les moules", starch=("pomme_de_terre", "riz_basmati"))
main("crevettes-al-ajillo-poivrons", "Crevettes al ajillo : ail, paprika fumé et poivrons (Espagne)", "crevettes", "poele_fonte",
  shrimp() + [ing("poivrons en lanières surgelés", 900, store=PI), ing("ail", 5, "piece"), ing("paprika fumé", 5, store=GMS, pantry=True), ing("citron", 1, "piece"), ing("persil", 1, "piece"), OIL(30)],
  [("crevettes", 175), ("legume", 180), ("ail", 5), ("huile", 7)],
  "1. Poivrons encore surgelés, 8 min à la poêle fonte très chaude ; réserver.\\n2. Huile et ail 1 min à feu doux : il doit blondir, pas brunir.\\n3. Crevettes décongelées et paprika fumé, 3 min.\\n4. Poivrons, jus de citron, persil : servir dans la poêle.",
  active=15, auto=0, yield_=1, batch=False, office=False, storage=("frigo", 2, 0), kids="Hacher le persil aux ciseaux", starch=("pomme_de_terre", "semoule", "riz_basmati"))
main("poulet-caramel-gingembre-vietnamien", "Poulet au caramel léger et au gingembre, brocoli (Vietnam)", "poulet", "wok_inox",
  meat("filets de poulet") + [ing("brocoli", 900), ing("sucre", 20, store=GMS, pantry=True), SOJA(50), ing("gingembre frais", 25), ing("échalotes", 3, "piece"), ing("citron vert", 1, "piece"), OIL(10)],
  [("poulet", 160), ("brocoli", 180), ("miel", 4), ("oignon", 15), ("soja", 10), ("huile", 2)],
  "1. Brocoli 5 min au wok avec un fond d'eau, à couvert ; réserver.\\n2. Sucre et une cuillère d'eau à sec dans le wok : dès qu'il est ambré, échalotes, gingembre, puis soja et trois cuillères d'eau.\\n3. Poulet en morceaux, 7 min : la sauce devient brillante.\\n4. Brocoli, jus de citron vert.",
  active=20, auto=0, batch=False, kids="Râper le gingembre", starch=("quinoa", "semoule", "riz_basmati"))
main("salade-crevettes-mangue-concombre", "Salade thaïe de crevettes, mangue et concombre", "crevettes", "poele_fonte",
  shrimp() + [ing("mangue en cubes surgelée", 400, store=PI), ing("concombre", 2, "piece"), ing("salade verte", 1, "piece"), ing("citrons verts", 2, "piece"), ing("menthe", 1, "piece"),
   ing("coriandre", 1, "piece"), SOJA(30), ing("cacahuètes grillées sans sel", 40, store=GMS), OIL(10)],
  [("crevettes", 175), ("mangue", 80), ("salade", 150), ("soja", 6), ("cacahuete", 8), ("huile", 2)],
  "1. Crevettes décongelées, 3 min à la poêle ; laisser tiédir.\n2. Sauce : jus des citrons verts, soja, huile.\n3. Mangue, concombre en demi-rondelles, salade, herbes.\n4. Mélanger, cacahuètes concassées. Se mange tiède ou froid.",
  active=15, auto=0, yield_=1, batch=False, office=False, storage=("frigo", 2, 0), cold=True, crud=True, swap="Haricots verts vapeur à la place du concombre et de la salade", kids="Concasser les cacahuètes", starch=("quinoa", "semoule", "riz_basmati"))
main("colin-miso-gingembre-brocoli", "Colin laqué au miso et au gingembre, brocoli (Japon)", "poisson", "four_180",
  [ing("filets de colin d'Alaska", "FAM", store=PI), ing("filets de colin d'Alaska", "ATH", store=PI, scope="athlete"), ing("brocoli", 900), ing("miso blanc", 60, store=GMS),
   ing("miel", 20, store=GMS, pantry=True), SOJA(15), ing("gingembre frais", 20), ing("graines de sésame", 15, store=GMS)],
  [("colin", 205), ("brocoli", 180), ("miso", 12), ("miel", 4), ("soja", 3), ("sesame", 3)],
  "1. Laque : miso, miel, soja, gingembre râpé.\n2. Colin décongelé et bien séché dans un plat, badigeonné de laque.\n3. Four 200 °C, 12 min : la laque caramélise. Brocoli au Varoma 20 min.\n4. Graines de sésame. Le miso (pâte de soja fermentée) est salé : pas de sel ajouté.",
  oven=200, active=10, auto=12, yield_=1, batch=False, office=False, storage=("frigo", 2, 12), reheat="1 min 30 au micro-ondes", extra=varoma("Brocoli vapeur (Varoma)"), kids="Badigeonner la laque au pinceau", starch=("quinoa", "riz_basmati"))
main("gado-gado-oeufs-durs-cacahuete", "Gado-gado : œufs durs, haricots verts et lentilles, sauce cacahuète (Indonésie)", "oeuf", "monsieur_cuisine",
  [ing("œufs", 13, "piece", GMS), ing("haricots verts extra-fins surgelés", 600, store=PI), ing("pousses de soja fraîches (haricot mungo)", 250), ing("lentilles vertes", 240, store=GMS, pantry=True),
   ing("skyr 0 %", 400, store=GMS), ing("beurre de cacahuète sans sucre ajouté", 50, store=GMS), SOJA(30), ing("citron vert", 1, "piece")],
  [("oeuf", 140), ("lentilles_cuites", 120), ("legume", 120), ("pousses", 50), ("skyr", 80), ("beurre_cacahuete", 8), ("soja", 6)],
  "1. Lentilles dans 1 L d'eau chaude, haricots verts encore surgelés au Varoma : 30 min. Œufs durs : 10 min à l'eau bouillante (casserole).\n2. Sauce : beurre de cacahuète, skyr, soja, jus de citron vert, un trait d'eau.\n3. Pousses de soja crues ou 1 min à l'eau bouillante.\n4. Dresser : lentilles, haricots, pousses, œufs durs coupés en deux, sauce à part. Un dîner + une boîte, 3 jours au frais.",
  active=20, auto=30, yield_=2, fixed=True, cold=True, kids="Écaler les œufs durs", colors=("vert",), complete=True)

# --- Une sauce de plus pour les bases du batch : chimichurri (Argentine), sans cuisson ---
base("sauce-chimichurri", "Chimichurri : sauce argentine persil, origan et vinaigre (base)", "sauce", "blender",
  [ing("persil", 4, "piece"), ing("ail", 3, "piece"), ing("origan", 5, store=GMS, pantry=True), ing("vinaigre de cidre", 60, "ml", GMS, pantry=True), ing("échalotes", 2, "piece"),
   ing("huile d'olive", 100, "ml", GMS, pantry=True)],
  [("legume", 80), ("ail", 15), ("oignon", 50), ("vinaigre", 60), ("huile", 92)], 300,
  "1. Persil, ail, échalotes, origan : mixer par à-coups, garder du grain.\n2. Vinaigre, huile, sel, un trait d'eau.\n3. Repos 1 h : meilleur le lendemain.\n4. Petit pot, 5 jours au frais ; toujours ajouté hors du feu.", active=5, auto=0, storage=("frigo", 5, 0))
TITLES["sauce-chimichurri"] = "chimichurri"
assembly("poulet-chimichurri-legumes-rotis", "Poulet au chimichurri et légumes rôtis (Argentine)", "poulet", "poele_fonte", P, "base-legumes-rotis-four", "sauce-chimichurri", 25,
  "1. Légumes rôtis 3 min à la poêle.\n2. Poulet tranché, 3 min à couvert avec une cuillère d'eau.\n3. Chimichurri sur l'assiette, hors du feu.\n4. Boîte bureau : la sauce dans un petit pot à part.", starch=("pomme_de_terre", "quinoa", "riz_basmati"))

# --- Petits-déjeuners et collations ---
solo("menemen-oeufs-tomate-poivron", "Menemen : œufs brouillés turcs, tomate et poivron, pain complet et skyr", "petit_dejeuner", "oeuf",
  [ing("skyr 0 %", 200, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("tomates", 150, scope="athlete"), ing("poivrons en lanières surgelés", 60, store=PI, scope="athlete"),
   ing("pain complet", 50, store=GMS, scope="athlete"), ing("paprika doux", 1, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 200), ("oeuf", 110), ("tomate", 150), ("legume", 60), ("pain_complet", 50)],
  "1. Poivrons encore surgelés et tomates en dés, 5 min à la poêle avec le paprika.\n2. Œufs battus, 2 min à feu doux : ils restent moelleux.\n3. À saucer avec le pain complet ; skyr à côté.", colors=("vert", "jaune"), office=False, appliance="poele_fonte", active=10, egg=EGG, cold=False)
solo("tartines-levantines-oeufs-durs-concombre", "Tartines du Levant : œufs durs, skyr au citron, tomate et zaatar", "petit_dejeuner", "oeuf",
  [ing("skyr 0 %", 200, store=GMS, scope="athlete"), ing("œufs", 2, "piece", GMS, "athlete"), ing("pain complet", 70, store=GMS, scope="athlete"), ing("tomates", 100, scope="athlete"),
   ing("zaatar", 3, store=GMS, scope="athlete"), ing("citron", 1, "piece", scope="athlete")],
  [("skyr", 200), ("oeuf", 110), ("pain_complet", 70), ("tomate", 100)],
  "1. Œufs durs : 10 min dans l'eau bouillante (se cuisent par 6, 4 jours au frais).\n2. Skyr, un filet de citron, sel : à étaler sur le pain.\n3. Œufs durs et tomate en rondelles, zaatar (thym, sésame, sumac).\n4. Au bureau : tout à part, on monte les tartines sur place.", colors=("vert", "jaune"), active=5, auto=10, egg=EGG)
solo("bircher-pomme-noisettes-cannelle", "Bircher suisse : avoine, pomme râpée, noisettes et cannelle", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 330, store=GMS, scope="athlete"), ing("flocons d'avoine", 40, store=GMS, scope="athlete"), ing("pomme", 1, "piece", scope="athlete"), ing("noisettes", 10, store=GMS, scope="athlete"),
   ing("cannelle", 1, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 330), ("avoine", 40), ("pomme", 100), ("noisette", 10)],
  "1. La veille : skyr, avoine, pomme râpée avec la peau, cannelle, un trait d'eau.\n2. Une nuit au réfrigérateur : l'avoine gonfle, la pomme sucre.\n3. Noisettes concassées le matin.", colors=("vert", "jaune"))
solo("skyr-mangue-coco-citron-vert", "Skyr tropical : mangue, coco et citron vert", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 330, store=GMS, scope="athlete"), ing("mangue en cubes surgelée", 130, store=PI, scope="athlete"), ing("flocons d'avoine", 35, store=GMS, scope="athlete"),
   ing("noix de coco râpée", 8, store=GMS, scope="athlete"), ing("citron vert", 1, "piece", scope="athlete")],
  [("skyr", 330), ("mangue", 130), ("avoine", 35), ("coco", 8)],
  "1. Mangue surgelée sur le skyr la veille : elle décongèle et parfume.\n2. Le matin : avoine, coco, zeste et jus de citron vert.\n3. Se transporte au bureau.", colors=("vert", "jaune"))
solo("semoule-lait-fleur-oranger-pistaches", "Semoule au lait à la fleur d'oranger, orange et pistaches", "petit_dejeuner", "whey",
  [ing("whey nature", 25, store=WEB, scope="athlete"), ing("semoule fine", 50, store=GMS, scope="athlete"), ing("lait demi-écrémé", 250, "ml", GMS, "athlete"), ing("orange", 1, "piece", scope="athlete"),
   ing("pistaches sans sel", 10, store=GMS, scope="athlete"), ing("miel", 10, store=GMS, scope="athlete", pantry=True), ing("eau de fleur d'oranger", 5, "ml", GMS, "athlete")],
  [("whey", 25), ("semoule_crue", 50), ("lait", 250), ("orange", 130), ("pistache", 10), ("miel", 10)],
  "1. Lait et semoule 4 min à feu doux en remuant (ou 2 min 30 au micro-ondes, remuer à mi-temps).\n2. Hors du feu : whey nature, miel, fleur d'oranger.\n3. Orange en morceaux et pistaches. Se mange chaud ou froid, au bureau aussi.", colors=("jaune", "rouge"), appliance="poele_fonte", active=8, cold=True)
solo("cottage-ananas-menthe", "Cottage cheese, ananas et menthe", "collation", "skyr",
  [ing("cottage cheese", 310, store=GMS, scope="athlete"), ing("ananas au naturel en morceaux", 130, store=GMS, scope="athlete"), ing("menthe", 1, "piece", scope="athlete")],
  [("cottage", 310), ("ananas", 130)], "1. Cottage cheese dans une boîte.\n2. Ananas égoutté, menthe, un tour de poivre si tu aimes.\n3. Se transporte au bureau.", colors=("vert", "jaune"))
solo("skyr-dattes-beurre-cacahuete", "Skyr, pomme et beurre de cacahuète", "collation", "skyr",
  [ing("skyr 0 %", 350, store=GMS, scope="athlete"), ing("pomme", 1, "piece", scope="athlete"), ing("beurre de cacahuète sans sucre ajouté", 15, store=GMS, scope="athlete")],
  [("skyr", 350), ("pomme", 130), ("beurre_cacahuete", 15)], "1. Skyr dans une boîte.\n2. Pomme en dés, beurre de cacahuète en filet.\n3. Une pincée de sel.", colors=("vert", "jaune"))
solo("skyr-orange-cannelle-pistaches", "Skyr à l'orange, cannelle et pistaches", "collation", "skyr",
  [ing("skyr 0 %", 370, store=GMS, scope="athlete"), ing("orange", 1, "piece", scope="athlete"), ing("pistaches sans sel", 12, store=GMS, scope="athlete"), ing("cannelle", 1, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 370), ("orange", 130), ("pistache", 12)], "1. Orange pelée en rondelles, cannelle (le dessert marocain).\n2. Sur le skyr, avec les pistaches.\n3. Se transporte au bureau.")

seed = json.load(open(sys.argv[1]))
keep = [r for r in seed["recipes"]]
slugs = {r["slug"] for r in keep}
out = keep + [r for r in R if r["slug"] not in slugs]
json.dump({"version": 1, "recipes": out}, open(sys.argv[2], "w"), ensure_ascii=False, indent=1)
for r in R:
    m = r["macros_athlete"]
    if r.get("kind") == "base":
        print(f'base  {r["base_type"][:5]:5} /100g P{m["protein_g"]:>5} G{m["carbs_g"]:>5} L{m["fat_g"]:>5}  {r["title"][:60]}')
        continue
    print(f'{r["slots"][0][:5]:5} {"/".join(c[0] for c in r["allowed_colors"]):5} P{m["protein_g"]:>3} G{m["carbs_g"]:>3} L{m["fat_g"]:>3} leu{m["leucine_g"]:>4}  {r["title"][:60]}')
