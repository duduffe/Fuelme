# Génère le catalogue de départ : macros de la part Athlète CALCULÉES depuis une table de composition
# Usage : python3 scripts/generate-seed-catalog.py src/test-fixtures/seed-minimal.json seed_recipes.json
# (valeurs usuelles pour 100 g, proches de la table CIQUAL ; viandes pesées crues).
import json, sys
C = {  # protéines, glucides, lipides pour 100 g
 "poulet": (23, 0, 1.5), "dinde": (24, 0, 1.5), "boeuf5": (21, 0, 5), "rumsteck": (22, 0, 4), "porc_filet": (21.5, 0, 3.5),
 "porc_echine_maigre": (20, 0, 7), "boeuf_braiser": (21, 0, 5.5), "jambon": (20, 1, 3), "blanc_dinde_tranche": (21, 1, 1.5), "crevettes": (21, 0, 1), "moules": (19, 5, 3.5),
 "skyr": (10, 4, 0.2), "fb0": (8, 4, 0.2), "cottage": (12, 3, 4), "whey": (85, 3, 1), "lait": (3.3, 4.8, 1.6),
 "avoine": (13, 59, 7), "muesli": (10, 60, 8), "pain_complet": (9, 45, 2), "wrap": (9, 48, 6), "galette_riz": (8, 80, 3),
 "farine": (10, 72, 1), "pate_pizza": (8, 48, 3), "banane": (1, 20, 0.3), "fruits_rouges": (1, 7, 0.3), "pomme": (0.3, 12, 0.2),
 "compote": (0.3, 12, 0.2), "miel": (0, 80, 0), "amandes": (21, 9, 53), "huile": (0, 0, 100), "legume": (2.5, 4, 0.3),
 "tomate": (1, 3, 0.2), "coulis": (1.5, 6, 0.3), "carotte": (0.8, 7, 0.2), "champignon": (3, 1, 0.3), "oignon": (1.2, 7, 0.1),
 "emmental": (28, 0, 29), "mozzarella": (18, 2, 19), "parmesan": (36, 0, 28), "creme15": (2.5, 4, 15), "haricots_rouges": (8.5, 14, 0.5),
 "mais": (3, 17, 1.5), "soja": (8, 8, 0), "moutarde": (6, 3, 10), "oeuf": (12.5, 0.7, 10), "cacao": (20, 12, 20), "patate_douce": (1.6, 18, 0.1),
 "fromage_frais_leger": (8, 3, 8), "vin_blanc": (0, 1, 0), "citron": (0.5, 3, 0.2), "salade": (1.3, 1.5, 0.2), "rien": (0, 0, 0),
}
LEU = {"whey": 0.105, "skyr": 0.095, "fb0": 0.095, "cottage": 0.095, "lait": 0.095}
ALL = ["vert", "jaune", "rouge"]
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
def ing(name, q, unit="g", store="grand_frais", scope="famille", pantry=False):
    d = {"name": name, "quantity": q, "unit": unit, "store": store, "scope": scope}
    if pantry: d["pantry"] = True
    return d

def main(slug, title, protein, appliance, ings, portion, steps, *, oven=None, active=15, auto=20, yield_=2, office=True, starch=("riz_basmati",),
         slots=("diner", "dejeuner"), crud=False, swap=None, kids=None, storage=("frigo", 3, 0), reheat="2 min 30 au micro-ondes, couvert",
         complete=False, lego="Féculent pesé à part selon la couleur du jour", extra=None, cold=False, colors=ALL, batch=True):
    if slug != "moules-marinieres-legeres": portion = tune(portion, 39)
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
    R.append(r)

def solo(slug, title, slot, protein, ings, portion, steps, *, colors=ALL, office=True, appliance="aucun", active=5, auto=0, yield_=1, weekly=3,
         batch=False, egg=None, cold=True, oven=None, storage=None):
    target = 39 if slot == "petit_dejeuner" else 32
    if yield_ == 1:
        portion = tune(portion, target)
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
varoma = lambda label: [{"label": label, "appliance": "monsieur_cuisine", "prep_active_min": 5, "temps_cuisson_autonome_min": 20}]

# ---------------- Déjeuners / dîners (famille + supplément athlète ; dîner J → boîte J+1) ----------------
main("poulet-airfry-paprika-citron", "Poulet Air Fry paprika-citron, brocoli vapeur", "poulet", "air_fry",
  [ing("filets de poulet", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("brocoli", 800), ing("citron", 1, "piece"),
   ing("paprika doux", 5, store=GMS, pantry=True), ing("huile d'olive", 20, "ml", GMS, pantry=True)],
  [("poulet", 170), ("legume", 200), ("huile", 5)],
  "1. Mariner le poulet 10 min : paprika, jus de citron, huile, sel.\n2. Air Fry 200 °C, 16 à 18 min en retournant à mi-cuisson.\n3. Brocoli au Varoma 15 min.\n4. Trancher, répartir, mettre en boîtes.",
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
main("poulet-basquaise-doufeu", "Poulet basquaise à la Doufeu", "poulet", "cocotte_doufeu",
  [ing("hauts de cuisse de poulet sans peau", "FAM", store=FC), ing("filets de poulet", "ATH", store=FC, scope="athlete"), ing("poivrons", 600), ing("tomates concassées", 600, store=GMS),
   ing("oignons", 200), ing("huile d'olive", 15, "ml", GMS, pantry=True)],
  [("poulet", 175), ("legume", 150), ("tomate", 150), ("oignon", 40), ("huile", 6)],
  "1. Dorer le poulet dans la Doufeu.\n2. Ajouter oignons et poivrons émincés, puis les tomates.\n3. Couvercle rempli de glaçons, 1 h 15 à feu doux.\n4. Désosser si besoin avant de mettre en boîtes.",
  active=20, auto=75, yield_=3, storage=("congelateur", 60, 12), kids="Couper les poivrons en lanières (couteau à bout rond)", starch=("riz_basmati", "pomme_de_terre"))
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
  [ing("moules de bouchot", 3000, store=GF), ing("moules décortiquées cuites", 30, store=PI, scope="athlete"), ing("échalotes", 4, "piece"), ing("vin blanc sec", 150, "ml", GMS),
   ing("persil", 1, "piece"), ing("salade verte", 1, "piece")],
  [("moules", 195), ("oignon", 30), ("vin_blanc", 30), ("salade", 60)],
  "1. Gratter et rincer les moules.\n2. Échalotes + vin blanc au Monsieur Cuisine, puis moules au Varoma 12 min.\n3. Persil haché, servir aussitôt.\n4. Ne se garde pas : dîner du jour uniquement.",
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
   ing("cornichons", 100, store=GMS, pantry=True), ing("oignons rouges", 100), ing("emmental râpé", 60, store=GMS)],
  [("boeuf5", 165), ("tomate", 120), ("salade", 60), ("oignon", 20), ("emmental", 12)],
  "1. Cuire les steaks à la poêle fonte, 3 min par face.\n2. Dresser les bols : salade, tomates, oignon rouge, cornichons.\n3. Émietter le steak chaud, emmental.\n4. Sauce : skyr + moutarde (facultatif).",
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
# Plats complets (féculent inclus) — 2 créneaux par semaine au plus
main("hachis-parmentier-patate-douce", "Hachis parmentier léger à la patate douce", "boeuf", "four_180",
  [ing("steak haché 5 %", "FAM", store=FC), ing("steak haché 5 %", "ATH", store=FC, scope="athlete"), ing("patate douce", 1200), ing("oignons", 150),
   ing("lait demi-écrémé", 100, "ml", GMS), ing("emmental râpé", 60, store=GMS)],
  [("boeuf5", 165), ("patate_douce", 240), ("oignon", 30), ("lait", 20), ("emmental", 12)],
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
   ing("whey vanille", 10, store=GMS, scope="athlete"), ing("cacao non sucré", 5, store=GMS, scope="athlete", pantry=True)],
  [("skyr", 220), ("avoine", 45), ("lait", 100), ("whey", 10), ("cacao", 5)],
  "1. La veille : mélanger tous les ingrédients dans un bocal.\n2. Une nuit au réfrigérateur.\n3. À emporter tel quel.", colors=("vert", "jaune"))
solo("pancakes-proteines-avoine-skyr", "Pancakes protéinés avoine-skyr", "petit_dejeuner", "skyr",
  [ing("flocons d'avoine", 180, store=GMS, scope="athlete"), ing("skyr 0 %", 600, store=GMS, scope="athlete"), ing("œufs", 4, "piece", GMS, "athlete"),
   ing("whey vanille", 60, store=GMS, scope="athlete"), ing("levure chimique", 1, "piece", GMS, "athlete", pantry=True)],
  [("avoine", 45), ("skyr", 150), ("oeuf", 55), ("whey", 12), ("fruits_rouges", 80)],
  "1. Mixer avoine, 300 g de skyr, œufs, whey, levure (pâte à pancakes).\n2. Cuire 12 pancakes à la poêle fonte, 2 min par face.\n3. Par portion : 3 pancakes + 75 g de skyr + fruits rouges.\n4. Se congèlent par 3 ; 1 min au grille-pain.",
  colors=("vert", "jaune"), appliance="poele_fonte", active=25, yield_=4, weekly=4, batch=True, cold=False, storage=("congelateur", 30, 0))
solo("tartines-jambon-fromage-blanc-pomme", "Tartines complètes jambon, fromage blanc et pomme", "petit_dejeuner", "jambon",
  [ing("jambon blanc supérieur dégraissé", 100, store=GMS, scope="athlete"), ing("pain complet", 80, store=GMS, scope="athlete"), ing("fromage blanc 0 %", 150, store=GMS, scope="athlete"), ing("pomme", 1, "piece", scope="athlete")],
  [("jambon", 100), ("pain_complet", 80), ("fb0", 150), ("pomme", 150)],
  "1. Tartiner le pain de fromage blanc, poser le jambon.\n2. Pomme en quartiers.\n3. Version bureau : pain et garniture séparés.", colors=("jaune", "rouge"))
solo("porridge-proteine-banane", "Porridge protéiné à la banane", "petit_dejeuner", "whey",
  [ing("whey vanille", 25, store=GMS, scope="athlete"), ing("flocons d'avoine", 70, store=GMS, scope="athlete"), ing("lait demi-écrémé", 220, "ml", GMS, "athlete"),
   ing("banane", 1, "piece", scope="athlete"), ing("miel", 10, store=GMS, scope="athlete", pantry=True)],
  [("whey", 25), ("avoine", 70), ("lait", 220), ("banane", 120), ("miel", 10)],
  "1. Avoine + lait, 2 min 30 au micro-ondes.\n2. Hors du feu, incorporer la whey (jamais avant : elle coagule).\n3. Banane en rondelles, miel.", colors=("jaune", "rouge"), cold=False)
solo("smoothie-bowl-banane-granola", "Smoothie bowl banane-fruits rouges et granola", "petit_dejeuner", "skyr",
  [ing("skyr 0 %", 220, store=GMS, scope="athlete"), ing("whey vanille", 15, store=GMS, scope="athlete"), ing("banane", 1, "piece", scope="athlete"),
   ing("fruits rouges surgelés", 100, store=PI, scope="athlete"), ing("muesli sans sucres ajoutés", 40, store=GMS, scope="athlete")],
  [("skyr", 220), ("whey", 15), ("banane", 150), ("fruits_rouges", 100), ("muesli", 40)],
  "1. Mixer skyr, whey, banane et fruits rouges au blender.\n2. Verser dans un bol, muesli par-dessus.\n3. Jour de Bureau : muesli dans un pot à part.", colors=("jaune", "rouge"), appliance="blender")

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
solo("fromage-blanc-banane-granola", "Fromage blanc, banane et granola", "collation", "skyr",
  [ing("fromage blanc 0 %", 320, store=GMS, scope="athlete"), ing("banane", 1, "piece", scope="athlete"), ing("muesli sans sucres ajoutés", 30, store=GMS, scope="athlete")],
  [("fb0", 320), ("banane", 120), ("muesli", 30)], "1. Fromage blanc dans une boîte.\n2. Banane en rondelles, muesli à part.\n3. Goûter des jours de grosse séance.", colors=("jaune", "rouge"))
solo("shake-recup-lait-banane", "Shake lait, whey et banane", "collation", "whey",
  [ing("whey vanille", 20, store=GMS, scope="athlete"), ing("lait demi-écrémé", 300, "ml", GMS, "athlete"), ing("banane", 1, "piece", scope="athlete")],
  [("whey", 20), ("lait", 300), ("banane", 110)], "1. Mixer lait, whey et banane au blender.\n2. Boire frais ; au bureau, shaker avec la banane à croquer à côté.", colors=("jaune", "rouge"), appliance="blender")

seed = json.load(open(sys.argv[1]))
keep = [r for r in seed["recipes"]]
slugs = {r["slug"] for r in keep}
out = keep + [r for r in R if r["slug"] not in slugs]
json.dump({"version": 1, "recipes": out}, open(sys.argv[2], "w"), ensure_ascii=False, indent=1)
for r in R:
    m = r["macros_athlete"]
    print(f'{r["slots"][0][:5]:5} {"/".join(c[0] for c in r["allowed_colors"]):5} P{m["protein_g"]:>3} G{m["carbs_g"]:>3} L{m["fat_g"]:>3} leu{m["leucine_g"]:>4}  {r["title"][:60]}')
