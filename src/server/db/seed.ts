import { readFileSync } from "node:fs";
import { RecipeFileSchema } from "@/domain/recipe.schema";
import { eq } from "drizzle-orm";
import type { Db } from "./client";
import { baseReferenceIssues, catalogEntry, type CatalogEntry } from "@/domain/bases";
import { countRecipes, recipeToRow, rowToRecipe } from "./recipes";
import { recipes } from "./schema";
import { getSetting, setSetting } from "./settings";

export type SeedResult = { status: "inserted"; count: number } | { status: "skipped"; reason: string };

/**
 * Charge `seed_recipes.json` si — et seulement si — la table `recipes` est vide.
 * Validation Zod complète AVANT toute écriture ; insertion atomique.
 */
export function loadSeedIfEmpty(db: Db, seedPath: string): SeedResult {
  const existing = countRecipes(db);
  if (existing > 0) return { status: "skipped", reason: `${existing} recette(s) déjà en base` };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(seedPath, "utf8"));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { status: "skipped", reason: `fichier absent : ${seedPath}` };
    throw new Error(`seed_recipes.json illisible : ${(e as Error).message}`);
  }

  const parsed = RecipeFileSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 20)
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`seed_recipes.json invalide (${parsed.error.issues.length} erreur(s)) :\n${details}`);
  }

  db.transaction((tx) => {
    for (const r of parsed.data) tx.insert(recipes).values(recipeToRow(r)).run();
  });
  return { status: "inserted", count: parsed.data.length };
}

export type CatalogSyncResult = { status: "added"; slugs: string[] } | { status: "skipped"; reason: string };

/**
 * Mise à jour de l'application : ajoute les recettes du catalogue de départ que cette base n'a encore
 * jamais reçues (`seed_catalog_seen`). Rien n'est remplacé, et une recette supprimée par l'Athlète ne
 * revient pas : chaque slug n'est proposé qu'une fois. Un catalogue illisible n'empêche pas de démarrer.
 */
export function addNewCatalogRecipes(db: Db, seedPath: string): CatalogSyncResult {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(seedPath, "utf8"));
  } catch (e) {
    return { status: "skipped", reason: (e as NodeJS.ErrnoException).code === "ENOENT" ? `fichier absent : ${seedPath}` : "catalogue illisible" };
  }
  const parsed = RecipeFileSchema.safeParse(raw);
  if (!parsed.success) return { status: "skipped", reason: `catalogue invalide (${parsed.error.issues.length} erreur(s))` };
  const seen = new Set(getSetting(db, "seed_catalog_seen"));
  const have = new Set(db.select({ slug: recipes.slug }).from(recipes).all().map((r) => r.slug));
  const candidates = parsed.data.filter((r) => !seen.has(r.slug) && !have.has(r.slug));
  // Références croisées : un plat dont la base manque (supprimée par l'Athlète) ou est devenue « Sans
  // conjoint » n'est pas ajouté (il reste proposable à l'import, avec le message d'erreur).
  const catalog = new Map<string, CatalogEntry>(db.select().from(recipes).all().map((row) => [row.slug, catalogEntry(rowToRecipe(row))]));
  for (const r of candidates) if (r.kind === "base") catalog.set(r.slug, catalogEntry(r));
  const fresh = candidates.filter((r) => baseReferenceIssues(r, catalog).length === 0);
  const all = [...new Set([...seen, ...parsed.data.map((r) => r.slug)])].sort();
  if (fresh.length === 0 && all.length === seen.size) return { status: "skipped", reason: "catalogue déjà à jour" };
  db.transaction((tx) => {
    for (const r of fresh) tx.insert(recipes).values(recipeToRow(r)).run();
  });
  setSetting(db, "seed_catalog_seen", all);
  return fresh.length > 0 ? { status: "added", slugs: fresh.map((r) => r.slug) } : { status: "skipped", reason: "catalogue déjà à jour" };
}

/**
 * Corrections du catalogue de départ à reporter sur une base déjà installée. Une fiche n'est remplacée
 * par sa version du catalogue que si l'Athlète ne l'a jamais modifiée (`updated_at` = `created_at`) ;
 * une fiche modifiée ou supprimée n'est pas touchée (sauf `forceIfIngredient` : fiche modifiée qui contient
 * encore un ingrédient banni). Chaque correction ne passe qu'une fois.
 */
export const CATALOG_FIXES: readonly { id: string; slugs: readonly string[]; forceIfIngredient?: RegExp }[] = [
  {
    // Décembre 2026 : whey nature (plus de vanille), plus de blancs d'œufs en brique (introuvables en
    // grande surface), plus d'oignon rouge cru en double des oignons surgelés.
    id: "2026-12-whey-nature-sans-blancs-en-brique",
    slugs: [
      "overnight-oats-cacao", "pancakes-proteines-avoine-skyr", "porridge-proteine-banane", "smoothie-bowl-banane-granola", "shake-recup-lait-banane",
      "omelette-jambon-champignons-pain-complet", "oeufs-brouilles-tomate-galettes-de-riz", "omelette-roulee-courgette-patate-douce",
      "wrap-omelette-dinde", "muffins-omelette-jambon-courgette", "burger-bowl-boeuf",
    ],
    // « Reprends les recettes sans ça » (Athlète, 11 décembre 2026) : une fiche du catalogue qui contient
    // encore des blancs d'œufs en brique est remplacée même si elle a été modifiée.
    forceIfIngredient: /blancs? d.(oe|œ)ufs?/i,
  },
  {
    // Décembre 2026 : durées recoupées avec les temps du Monsieur Cuisine Connect (montée en vapeur comprise),
    // bases vapeur ramenées à une fournée de Varoma, lentilles et œufs durs comptés dans les plats aux œufs.
    id: "2026-12-durees-vapeur-fournees-2",
    slugs: [
      "base-legumes-vapeur-fondants", "base-legumes-wok-precuits", "poulet-airfry-paprika-citron", "emince-dinde-moutarde-champignons",
      "escalopes-dinde-citron-capres", "aiguillettes-poulet-miel-moutarde-brocoli", "colin-gratine-moutarde-champignons", "colin-beurre-citron-persil",
      "salade-lentilles-oeufs-durs-skyr", "gratin-oeufs-durs-brocoli-lentilles", "oeufs-durs-provencale-haricots-blancs", "omelette-champignons-lentilles",
    ],
  },
  {
    // Décembre 2026 : « je ne suis pas fan de dinde » — sept plats passent au poulet (l'identifiant de la fiche,
    // qui contient encore « dinde », ne change pas pour ne pas créer de doublon) ; base vapeur à 10 + 40 min.
    id: "2026-12-poulet-a-la-place-de-la-dinde",
    slugs: [
      "blanquette-dinde-legere", "escalopes-dinde-citron-capres", "poelee-dinde-courgettes-tomates-cerises", "dinde-tomate-basilic-ratatouille",
      "dinde-miel-moutarde-legumes-vapeur", "bowl-dinde-legumes-vapeur-skyr-citron", "bowl-dinde-legumes-rotis-pesto", "base-legumes-vapeur-fondants",
    ],
  },
  {
    // 12 décembre 2026 : valeurs nutritionnelles recalées sur Ciqual (ANSES) et sur les étiquettes des produits de
    // marque (wraps Old El Paso nature de 58 g, pire cas) ; portions ajustées quand la protéine ou le féculent change ;
    // toutes les prises, collations comprises, à 35–45 g de protéines et ≥ 3,2 g de leucine sur le repas complet (laitage en dessert de l'Athlète si besoin).
    id: "2026-12-macros-ciqual-etiquettes",
    slugs: [
      "muffins-sales-jambon-brocoli", "poulet-airfry-paprika-citron", "boeuf-saute-wok-poivrons", "emince-dinde-moutarde-champignons", "crevettes-ail-persil-courgettes",
      "bolognaise-boeuf-5", "chili-doux-boeuf-haricots", "poulet-basquaise-doufeu", "boulettes-dinde-sauce-tomate", "papillote-poulet-citron-courgettes",
      "moules-marinieres-legeres", "saute-porc-gingembre-carottes", "burger-bowl-boeuf", "bowl-dinde-lentilles-legumes-rotis", "effiloche-poulet-tomate-doufeu",
      "roti-dinde-basse-temp-herbes", "plaque-poulet-legumes-rotis", "boeuf-carottes-doufeu", "mijote-dinde-champignons-monsieur-cuisine",
      "emince-porc-tomate-poivrons-monsieur-cuisine", "roti-porc-pommes-oignons-four", "plaque-porc-paprika-legumes-rotis", "mijote-porc-carottes-thym-four",
      "boulettes-boeuf-four-sauce-tomate", "poelee-boeuf-hache-haricots-verts-tomate", "hachis-parmentier-patate-douce", "pizza-familiale-skyr-jambon",
      "wraps-poulet-crudites", "base-legumes-vapeur-fondants", "sauce-tomate-basilic", "sauce-champignons-creme-legere", "sauce-moutarde-ancienne",
      "sauce-teriyaki-maison", "sauce-aigre-douce-ananas", "sauce-barbecue-maison", "sauce-poivrons-paprika-fume", "poulet-tomate-basilic-legumes-vapeur",
      "dinde-sauce-champignons-legumes-vapeur", "dinde-citron-herbes-legumes-vapeur", "porc-effiloche-barbecue-legumes-vapeur", "porc-aigre-doux-ananas-legumes-wok",
      "poulet-poivrons-paprika-legumes-vapeur", "dinde-moutarde-ancienne-legumes-vapeur", "poulet-provencale-legumes-vapeur", "bowl-poulet-pesto-legumes-vapeur",
      "fromage-blanc-pomme-avoine-amandes", "tartines-jambon-fromage-blanc-pomme", "skyr-compote-amandes", "galettes-riz-cottage-jambon", "wrap-dinde-fromage-frais",
      "fromage-blanc-banane-granola", "shake-recup-lait-banane", "omelette-jambon-champignons-pain-complet", "oeufs-brouilles-tomate-galettes-de-riz",
      "omelette-roulee-courgette-patate-douce", "boite-oeufs-durs-dinde-pain-complet", "wrap-omelette-dinde", "muffins-omelette-jambon-courgette",
      "pain-perdu-proteine-banane", "oeufs-durs-dinde-galettes-de-riz", "dinde-banane-galettes-de-riz", "base-legumes-rotis-four", "sauce-soja-gingembre-citron",
      "boulettes-dinde-tomate-basilic-legumes-vapeur", "boulettes-dinde-poivrons-paprika-ratatouille", "boulettes-dinde-champignons-legumes-vapeur",
      "boulettes-dinde-provencale-legumes-rotis", "boulettes-dinde-teriyaki-legumes-wok", "poulet-miel-moutarde-legumes-rotis", "poulet-soja-gingembre-legumes-wok",
      "poulet-ratatouille-citron-herbes", "bowl-poulet-legumes-rotis-skyr-citron", "poulet-champignons-legumes-vapeur", "poulet-moutarde-ancienne-legumes-rotis",
      "dinde-tomate-basilic-ratatouille", "dinde-miel-moutarde-legumes-vapeur", "dinde-soja-gingembre-legumes-wok", "bowl-dinde-legumes-vapeur-skyr-citron",
      "dinde-provencale-legumes-rotis", "bowl-dinde-legumes-rotis-pesto", "dinde-poivrons-paprika-legumes-vapeur", "dinde-tomate-basilic-legumes-vapeur",
      "boulettes-dinde-tomate-basilic-ratatouille", "chili-dinde-haricots-rouges", "poulet-lentilles-carottes-doufeu", "bolognaise-dinde-lentilles-corail",
      "blanquette-dinde-legere", "poulet-chasseur-champignons-tomate", "poulet-citron-olives-doufeu", "poelee-dinde-petits-pois-carottes",
      "crevettes-haricots-blancs-tomate", "crevettes-brocoli-soja-gingembre", "escalopes-dinde-citron-capres", "aiguillettes-poulet-miel-moutarde-brocoli",
      "poulet-saute-pois-gourmands-gingembre", "poelee-dinde-courgettes-tomates-cerises", "salade-lentilles-oeufs-durs-skyr", "gratin-oeufs-durs-brocoli-lentilles",
      "oeufs-durs-provencale-haricots-blancs", "shakshuka-haricots-blancs", "frittata-courgettes-cottage", "omelette-champignons-lentilles",
      "colin-provencale-tomate-olives", "colin-gratine-moutarde-champignons", "colin-beurre-citron-persil",
    ],
  },
  {
    // 12 décembre 2026, repère OMS sur la viande transformée : deux petits-déjeuners aux œufs sans blanc de dinde en
    // tranches (skyr, cottage cheese) ; porridge et pain perdu un peu moins sucrés (jours Rouges dans la cible).
    id: "2026-12-charcuterie-oms",
    slugs: ["boite-oeufs-durs-dinde-pain-complet", "wrap-omelette-dinde", "porridge-proteine-banane", "pain-perdu-proteine-banane"],
  },
  {
    // 12 décembre 2026, « je ne veux pas saturer du riz » : sur ces fiches, le riz passe en dernière option de féculent
    // (pommes de terre, pâtes, quinoa, semoule ou patate douce servis à la place). Seul le féculent change.
    id: "2026-12-moins-de-riz",
    slugs: [
      "poulet-airfry-paprika-citron", "boeuf-saute-wok-poivrons", "crevettes-ail-persil-courgettes", "chili-doux-boeuf-haricots",
      "poulet-basquaise-doufeu", "papillote-poulet-citron-courgettes", "saute-porc-gingembre-carottes", "effiloche-poulet-tomate-doufeu",
      "plaque-poulet-legumes-rotis", "mijote-dinde-champignons-monsieur-cuisine", "emince-porc-tomate-poivrons-monsieur-cuisine",
      "roti-porc-pommes-oignons-four", "plaque-porc-paprika-legumes-rotis", "mijote-porc-carottes-thym-four", "boulettes-boeuf-four-sauce-tomate",
      "poelee-boeuf-hache-haricots-verts-tomate", "poulet-tomate-basilic-legumes-vapeur", "poulet-teriyaki-legumes-wok",
      "dinde-sauce-champignons-legumes-vapeur", "dinde-citron-herbes-legumes-vapeur", "porc-effiloche-barbecue-legumes-vapeur",
      "porc-aigre-doux-ananas-legumes-wok", "poulet-poivrons-paprika-legumes-vapeur", "dinde-moutarde-ancienne-legumes-vapeur",
      "poulet-provencale-legumes-vapeur", "bowl-poulet-pesto-legumes-vapeur", "boulettes-dinde-poivrons-paprika-ratatouille",
      "boulettes-dinde-champignons-legumes-vapeur", "boulettes-dinde-teriyaki-legumes-wok", "poulet-miel-moutarde-legumes-rotis",
      "poulet-soja-gingembre-legumes-wok", "poulet-ratatouille-citron-herbes", "poulet-champignons-legumes-vapeur",
      "dinde-tomate-basilic-ratatouille", "dinde-miel-moutarde-legumes-vapeur", "dinde-soja-gingembre-legumes-wok",
      "bowl-dinde-legumes-vapeur-skyr-citron", "dinde-provencale-legumes-rotis", "dinde-poivrons-paprika-legumes-vapeur",
      "dinde-tomate-basilic-legumes-vapeur", "boulettes-dinde-tomate-basilic-ratatouille", "chili-dinde-haricots-rouges",
      "poulet-lentilles-carottes-doufeu", "blanquette-dinde-legere", "poulet-citron-olives-doufeu", "poelee-dinde-petits-pois-carottes",
      "crevettes-haricots-blancs-tomate", "crevettes-brocoli-soja-gingembre", "aiguillettes-poulet-miel-moutarde-brocoli",
      "poulet-saute-pois-gourmands-gingembre", "colin-provencale-tomate-olives",
    ],
  },
  {
    // 12 décembre 2026 : plats complets aux légumineuses (27 à 35 g de glucides, sans féculent à côté) réservés aux
    // Jours Verts ; un Jour Jaune, ils laissaient la journée 35 g sous sa cible de glucides.
    id: "2026-12-plats-complets-jours-verts",
    slugs: ["salade-lentilles-oeufs-durs-skyr", "gratin-oeufs-durs-brocoli-lentilles", "oeufs-durs-provencale-haricots-blancs", "shakshuka-haricots-blancs", "omelette-champignons-lentilles"],
  },
  {
    // 24 décembre 2026, « je n'ai plus de décision à prendre » : une consigne garde la première façon de faire écrite sur
    // la fiche ; pour les pousses de soja, c'était « crues ».
    id: "2026-12-pousses-de-soja-cuites",
    slugs: ["gado-gado-oeufs-durs-cacahuete"],
  },
  {
    // 24 décembre 2026 : trois fiches dont les étapes étaient collées en un seul bloc.
    id: "2026-12-etapes-separees",
    slugs: ["moules-citronnelle-gingembre", "crevettes-al-ajillo-poivrons", "poulet-caramel-gingembre-vietnamien"],
  },
  {
    // 24 décembre 2026 : le batch se suit une étape à la fois. Ces fiches laissaient un choix (« sans peau si… »), oubliaient
    // un appareil (« vapeur 10 min ») ou lançaient un gratin avant que ses lentilles soient cuites.
    id: "2026-12-batch-etape-par-etape",
    slugs: [
      "andouillettes-four-lentilles-carottes", "barres-maison-avoine-cacao-skyr", "base-boulettes-dinde-four", "base-legumes-vapeur-fondants",
      "base-legumes-wok-precuits", "bolognaise-boeuf-5", "boulettes-boeuf-herbes-courgettes-roties", "boulettes-dinde-sauce-tomate",
      "boulettes-suedoises-petits-pois", "bowl-dinde-lentilles-legumes-rotis", "gado-gado-oeufs-durs-cacahuete", "gratin-jambon-brocoli-skyr",
      "gratin-oeufs-durs-brocoli-lentilles", "gratin-quenelles-jambon-brocoli", "hachis-parmentier-patate-douce", "kefta-boeuf-aubergines-tomate",
      "oeufs-durs-provencale-haricots-blancs", "poulet-georgien-tomates-coriandre", "poulet-piri-piri-poivrons-mais", "poulet-shawarma-chou-fleur",
      "roti-boeuf-four-haricots-verts", "roti-dinde-basse-temp-herbes", "salade-poulet-betterave-mache", "sauce-aigre-douce-ananas",
      "sauce-champignons-creme-legere", "sauce-moutarde-ancienne", "sauce-poivrons-paprika-fume", "sauce-soja-gingembre-citron", "sauce-teriyaki-maison",
      "soupe-turque-lentilles-corail-poulet", "souvlaki-porc-tzatziki", "tajine-poulet-butternut-pruneaux", "veloute-butternut-emince-poulet",
    ],
  },
  {
    // 24 décembre 2026 : ses deux wraps sont son féculent ; il n'y a rien à cuire ni à emporter avec.
    id: "2026-12-secours-bureau-complet",
    slugs: ["sos-secours-bureau"],
  },
  {
    // 24 décembre 2026 : un plat déjà cuit se mange chaud ou froid, jamais « au choix ». Les deux minutes de micro-ondes
    // d'un plat d'assemblage valent pour une assiette ; « 150 g de sauce soja » était la sauce du batch, pas la bouteille.
    id: "2026-12-chaud-ou-froid",
    slugs: [
      "aiguillettes-poulet-miel-moutarde-brocoli", "base-boulettes-dinde-four", "base-legumes-rotis-four", "base-legumes-wok-precuits", "bircher-pomme-noisettes-cannelle",
      "boeuf-saute-wok-poivrons", "boeuf-stroganoff-leger-champignons", "boite-oeufs-durs-dinde-pain-complet", "boulettes-dinde-champignons-legumes-vapeur",
      "boulettes-dinde-poivrons-paprika-ratatouille", "boulettes-dinde-provencale-legumes-rotis", "boulettes-dinde-tomate-basilic-legumes-vapeur",
      "boulettes-dinde-tomate-basilic-ratatouille", "bowl-dinde-legumes-rotis-pesto", "bowl-dinde-legumes-vapeur-skyr-citron",
      "bowl-dinde-lentilles-legumes-rotis", "bowl-poulet-legumes-rotis-skyr-citron", "bowl-poulet-pesto-legumes-vapeur", "bulgogi-boeuf-carottes-pousses-soja",
      "burger-bowl-boeuf", "burger-bowl-dinde", "colin-beurre-citron-persil", "colin-gratine-moutarde-champignons", "colin-miso-gingembre-brocoli",
      "colin-provencale-tomate-olives", "cottage-ananas-menthe", "cottage-poire-noix", "crevettes-ail-persil-courgettes",
      "crevettes-al-ajillo-poivrons", "crevettes-citron-courgettes-petits-pois", "crevettes-fenouil-tomate-wok", "crevettes-saganaki-feta", "dinde-banane-galettes-de-riz", "dinde-citron-herbes-legumes-vapeur", "dinde-miel-moutarde-legumes-vapeur",
      "dinde-moutarde-ancienne-legumes-vapeur", "dinde-poivrons-paprika-legumes-vapeur", "dinde-provencale-legumes-rotis",
      "dinde-sauce-champignons-legumes-vapeur", "dinde-soja-gingembre-legumes-wok", "dinde-tomate-basilic-legumes-vapeur", "dinde-tomate-basilic-ratatouille",
      "emince-dinde-moutarde-champignons", "escalopes-dinde-citron-capres", "filet-mignon-basse-temp-moutarde", "frittata-courgettes-cottage",
      "fromage-blanc-banane-granola", "fromage-blanc-barre-proteinee-pomme", "fromage-blanc-cacao-whey-poire", "fromage-blanc-pomme-avoine-amandes",
      "galettes-riz-cottage-jambon", "moules-marinieres-legeres", "muffins-omelette-jambon-courgette", "muffins-sales-jambon-brocoli",
      "oeufs-durs-dinde-galettes-de-riz", "oeufs-durs-skyr-tomates-cerises", "omelette-champignons-lentilles", "overnight-oats-cacao",
      "pizza-familiale-skyr-jambon", "porc-effiloche-barbecue-legumes-vapeur", "porridge-proteine-banane", "poulet-caramel-gingembre-vietnamien",
      "poulet-champignons-legumes-vapeur", "poulet-chimichurri-legumes-rotis", "poulet-kung-pao-poivrons-cacahuetes", "poulet-miel-moutarde-legumes-rotis",
      "poulet-moutarde-ancienne-legumes-rotis", "poulet-provencale-legumes-vapeur", "poulet-ratatouille-citron-herbes", "poulet-soja-gingembre-legumes-wok",
      "poulet-teriyaki-legumes-wok", "poulet-tomate-basilic-legumes-vapeur", "roti-boeuf-four-haricots-verts", "roti-dinde-basse-temp-herbes",
      "roti-porc-four-carottes-moutarde", "salade-crevettes-mangue-concombre", "sauce-skyr-citron-ciboulette", "sauce-soja-gingembre-citron",
      "saute-porc-gingembre-carottes", "semoule-lait-fleur-oranger-pistaches", "shake-recup-lait-banane", "shaker-barre-proteinee-banane",
      "skyr-barre-proteinee", "skyr-bowl-avoine-fruits-rouges", "skyr-compote-amandes", "skyr-dattes-beurre-cacahuete", "skyr-mangue-coco-citron-vert",
      "skyr-orange-cannelle-pistaches", "smoothie-bowl-banane-granola", "sos-kit-placard-5min", "soupe-legumes-brique-escalopes-dinde-citron", "souvlaki-porc-tzatziki",
      "tartines-jambon-fromage-blanc-pomme", "tartines-levantines-oeufs-durs-concombre", "wrap-dinde-fromage-frais", "wrap-omelette-dinde",
    ],
  },
  {
    // 29 décembre 2026, « je suis pas très fruits secs » : plus aucun fruit séché (dattes, pruneaux ; muesli, qui en contient
    // presque toujours). Les identifiants des fiches ne changent pas. Une fiche modifiée qui en contient encore est remplacée.
    id: "2026-12-sans-fruits-seches",
    slugs: ["tajine-poulet-butternut-pruneaux", "skyr-dattes-beurre-cacahuete", "smoothie-bowl-banane-granola", "fromage-blanc-banane-granola"],
    forceIfIngredient: /dattes|pruneaux|muesli sans sucres ajoutés/i,
  },
];

export type CatalogFixResult = { updated: string[]; kept: string[] };

export function applyCatalogFixes(db: Db, seedPath: string, fixes: typeof CATALOG_FIXES = CATALOG_FIXES): CatalogFixResult {
  const done = new Set(getSetting(db, "seed_catalog_fixes"));
  const todo = fixes.filter((f) => !done.has(f.id));
  const out: CatalogFixResult = { updated: [], kept: [] };
  if (todo.length === 0) return out;
  let parsed;
  try {
    parsed = RecipeFileSchema.safeParse(JSON.parse(readFileSync(seedPath, "utf8")));
  } catch {
    return out; // catalogue absent ou illisible : on réessaiera au prochain démarrage
  }
  if (!parsed.success) return out;
  const bySlug = new Map(parsed.data.map((r) => [r.slug, r]));
  db.transaction((tx) => {
    const force = new Map<string, RegExp>();
    for (const f of todo) if (f.forceIfIngredient) for (const slug of f.slugs) force.set(slug, f.forceIfIngredient);
    for (const slug of new Set(todo.flatMap((f) => f.slugs))) {
      const fresh = bySlug.get(slug);
      const row = tx.select().from(recipes).where(eq(recipes.slug, slug)).get();
      if (!fresh || !row) continue;
      const forced = force.has(slug) && rowToRecipe(row).ingredients.some((i) => force.get(slug)!.test(i.name));
      if (row.updatedAt !== row.createdAt && !forced) {
        out.kept.push(slug);
        continue;
      }
      // La fiche reste « jamais modifiée » : `updated_at` n'est pas avancé.
      tx.update(recipes).set(recipeToRow(fresh)).where(eq(recipes.id, row.id)).run();
      out.updated.push(slug);
    }
  });
  setSetting(db, "seed_catalog_fixes", [...done, ...todo.map((f) => f.id)].sort());
  return out;
}

/**
 * Objectif du batch : « pas grave si c'est 2 h 15 au lieu de 2 h » (Athlète, 11 décembre 2026). Un objectif
 * enregistré à l'ancienne valeur par défaut (120 min) passe à 135, une seule fois ; toute autre valeur est gardée.
 */
export const BATCH_GOAL_MIGRATION_ID = "2026-12-objectif-batch-135";
export function migrateBatchGoal(db: Db): boolean {
  const done = getSetting(db, "seed_catalog_fixes");
  if (done.includes(BATCH_GOAL_MIGRATION_ID)) return false;
  const changed = getSetting(db, "batch_work_max_min") === 120;
  if (changed) setSetting(db, "batch_work_max_min", 135);
  setSetting(db, "seed_catalog_fixes", [...done, BATCH_GOAL_MIGRATION_ID].sort());
  return changed;
}

/**
 * Heures réelles du petit-déjeuner (Athlète, 12 décembre 2026 : 7 h 50 à la maison, 8 h 20 au Bureau). Des horaires
 * enregistrés dans les Réglages aux anciennes valeurs par défaut (7 h 30 et 8 h 30) passent aux nouvelles, une seule
 * fois ; toute autre heure choisie est gardée. Sans cela, un simple enregistrement des Réglages figeait l'ancienne heure.
 */
export const BREAKFAST_MIGRATION_ID = "2026-12-petit-dejeuner-heures-reelles";
export function migrateBreakfastTimes(db: Db): boolean {
  const done = getSetting(db, "seed_catalog_fixes");
  if (done.includes(BREAKFAST_MIGRATION_ID)) return false;
  let changed = false;
  for (const [key, old, next] of [["meal_schedule_remote", "07:30", "07:50"], ["meal_schedule_office", "08:30", "08:20"]] as const) {
    const s = getSetting(db, key);
    if (s.petit_dejeuner !== old) continue;
    setSetting(db, key, { ...s, petit_dejeuner: next });
    changed = true;
  }
  setSetting(db, "seed_catalog_fixes", [...done, BREAKFAST_MIGRATION_ID].sort());
  return changed;
}

/**
 * Bilan de la semaine (24 décembre 2026) : à 14 h 30, il tombait pendant le batch. Enregistré à cette heure, celle par
 * défaut, il passe à 18 h, une seule fois ; toute autre heure est gardée.
 */
export const SUMMARY_MIGRATION_ID = "2026-12-bilan-18h";
export function migrateSummaryTime(db: Db): boolean {
  const done = getSetting(db, "seed_catalog_fixes");
  if (done.includes(SUMMARY_MIGRATION_ID)) return false;
  const changed = getSetting(db, "weekly_summary_time") === "14:30";
  if (changed) setSetting(db, "weekly_summary_time", "18:00");
  setSetting(db, "seed_catalog_fixes", [...done, SUMMARY_MIGRATION_ID].sort());
  return changed;
}
