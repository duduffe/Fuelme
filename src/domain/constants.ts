import type { DayColor, MealSlot, SessionTiming } from "./types";
import type { HHMM } from "./time";

/** Toutes les constantes métier en un seul endroit (source : SPEC_V1 §2 + arbitrages validés). */

export const COLOR_RULES = {
  /** Jaune dès 50 TSS cardio (inclus). */
  jauneMinTss: 50,
  /** Rouge strictement au-dessus de 115 TSS cardio. */
  rougeAboveTss: 115,
  /** Rouge strictement au-dessus de 2 h de cardio cumulé (hors vélotaf / musculation / mouvement). */
  rougeAboveDurationMin: 120,
  /**
   * Musculation d'au moins 30 min : le jour passe au moins en Jaune (Athlète, 12 décembre 2026 : « je ne veux
   * pas avoir de jour sous les 30 » kcal/kg de masse maigre). Son TSS reste exclu du TSS cardio.
   */
  strengthJauneMinMin: 30,
} as const;

/** Mots-clés d'intensité, HIIT compris (son tampon du matin porte 30 g de glucides ; la couleur du jour ne regarde que le cardio) (titre + description, insensible à la casse et aux accents, mots entiers). */
export const INTENSITY_RE = /\b(vo2(?:\s?max)?|seuils?|vma|pma|tempo|sweet\s?spot|z4|z5|hiit)\b/i;
/** Négations neutralisées avant la recherche (« Endurance sans Z4 » n'est pas intense). */
export const NEGATION_RE = /\b(sans|pas de|hors|aucune?)\s+\S+/g;

/** Estimation du TSS quand intervals.icu n'en fournit pas (badge « TSS estimé »). */
export const TSS_ESTIMATE_PER_HOUR = { endurance: 50, intense: 65 } as const;

export const COMMUTE_RULES = {
  titleRe: /\b(v[eé]lo\s?taf|commute)\b/i,
  maxDurationMin: 35,
  /** Départ habituel du vélotaf aller (tampon anti-cortisol). */
  outbound: "07:15" as HHMM,
  /** Créneaux de détection (jour de Bureau, vélo ≤ 35 min sans intensité). */
  morningWindow: ["06:15", "08:15"] as const,
  /** Le retour peut suivre une séance du soir (ex. natation 18h15) : jusqu'à 20h30. */
  eveningWindow: ["17:00", "20:30"] as const,
  /** Durée du vélotaf retour (5 km, côte D+ 57 m). */
  inboundDurationMin: 25,
} as const;

/** Brick saisi en deux séances : course démarrant au plus 30 min après la fin réelle du vélo. */
export const BRICK_RULES = { maxTransitionMin: 30, titleRe: /\b(brick|enchainement|enchaine)\b/i } as const;

/** Séance de fin de journée un jour de Bureau : vélotaf retour APRÈS la séance. */
export const EVENING_OFFICE_SESSION = {
  startWindow: ["17:00", "19:30"] as const,
  /** Dîner au plus tôt fin de séance + 45 min (vestiaires + 25 min de vélotaf retour). */
  dinnerAfterEndMin: 45,
} as const;

/** Vélo / HT puis natation rapprochés : pas de repas solide entre les deux. */
export const RIDE_SWIM_CHAIN = {
  maxGapMin: 45,
  bridge: "Pont énergétique liquide : glucides fluides / gel, zéro gras ni fibres",
} as const;

/** Collation tombant pendant une séance : avancée avant le début. */
export const PRE_SESSION_SNACK_LEAD_MIN = 30;

/**
 * Longue séance du matin : si le petit-déjeuner, repoussé après la séance, tombait à moins de 2 h du
 * déjeuner, il est AVANCÉ avant la séance (1 h 30 avant le départ, jamais avant 05h30) : la séance est
 * faite nourrie, les 4 prises restent espacées. Départ trop matinal pour cela : il reste après la
 * séance (tampon avant) et c'est le déjeuner qui recule pour garder 2 h d'écart.
 */
export const BREAKFAST_BEFORE_SESSION = { leadMin: 90, earliest: "05:30", minGapBeforeLunchMin: 120 } as const;

/** Le mouvement quotidien (15–20 min) n'entre pas dans le TSS cardio. */
export const MOVEMENT_RULES = {
  runMaxMin: 25,
  walkMaxMin: 45,
  /** Détection automatique « mouvement fait » : activité Run/Walk ≥ 12 min. */
  detectionMinMin: 12,
  hrvWindowDays: 7,
  hrvMinPoints: 4,
} as const;

export const J1_RULES = {
  intenseBefore: "10:00" as HHMM,
  longCardioAboveMin: 90,
  /** Un zap de la séance de demain APRÈS cette heure ne modifie plus le dîner de ce soir. */
  zapCutoff: "19:00" as HHMM,
} as const;

/** Heure présumée d'une séance sans heure, quand l'Athlète a choisi un moment (Matin / Midi / Soir). */
export const UNTIMED_START: Record<SessionTiming, HHMM> = { matin: "06:00", midi: "12:15", soir: "18:00" };
/**
 * Séance sans heure et sans moment choisi : 10h30 (Athlète, 11 décembre 2026 : « quand une séance n'a pas
 * d'horaire, ne pas considérer que je la fais à 6h du matin, surtout un week-end. Considérer 10h30 »).
 */
export const UNTIMED_DEFAULT_START: HHMM = "10:30";
/**
 * Séance sans heure un jour de Bureau (Athlète, 11 décembre 2026 : « si je suis au bureau, tu passes à 12h30
 * les lundi et mardi et à 7h45 le jeudi »). Clé : jour ISO (1 = lundi). Les autres jours : 10h30.
 */
export const OFFICE_UNTIMED_START: Partial<Record<number, HHMM>> = { 1: "12:30", 2: "12:30", 4: "07:45" };

export interface GramTarget {
  value: number;
  range: readonly [number, number];
}

/** Féculents Lego cuits, déjeuner ET dîner uniquement. */
export const STARCH_PER_MEAL: Record<DayColor, GramTarget> = {
  vert: { value: 90, range: [80, 100] },
  jaune: { value: 220, range: [200, 240] },
  rouge: { value: 300, range: [280, 320] },
};

/** Glucides d'assiette / jour (hors glucides d'effort, comptés à part). */
export const DAILY_PLATE_CARBS: Record<DayColor, readonly [number, number]> = {
  vert: [120, 145],
  jaune: [215, 250],
  rouge: [295, 325],
};

export const PROTEIN = {
  /**
   * Quatre prises par jour à 40 g de protéines, chacune au-dessus du seuil de leucine, espacées d'environ 4 h
   * (Athlète, 12 décembre 2026 : « ma cible est à 40 g justement pour passer ce leucine trigger […] il me faut
   * 4 de ces leucine trigger par jour, espacés de 4 h »). La collation est donc une prise complète, comme un repas.
   */
  dailyRange: [150, 180] as const,
  mainMeal: { value: 40, range: [35, 45] } as GramTarget,
  collation: { value: 40, range: [35, 45] } as GramTarget,
  /** Tampon anti-cortisol (protocole périménopause) : 15 g. */
  buffer: { value: 15, range: [15, 15] } as GramTarget,
  /** Shaker post-effort : réglable de 30 à 40 g, 40 g par défaut (≥ 3 g de leucine). */
  postEffort: { value: 40, range: [30, 40] } as GramTarget,
  shakerSetting: { min: 30, max: 40, default: 40 },
  /** Seuil de leucine par prise : bas de la fourchette de l'Athlète (3,2 à 3,7 g), compté sur le repas complet. */
  leucineMinG: 3.2,
  /** Leucine apportée au minimum par le féculent Lego servi à côté d'un plat (140 g de pommes de terre, dose d'un Jour Vert). */
  legoStarchLeucineG: 0.15,
} as const;

/** Part de glucides dans les féculents cuits (≈ riz, pâtes, pommes de terre). */
export const COOKED_STARCH_CARB_RATIO = 0.28;

export const FAT = {
  /** Cadre Riché : total stable 70–80 g/j, y compris les jours d'allègement (rattrapage au dîner). */
  normalDailyRange: [70, 80] as const,
  lowFatMealMaxG: 12,
  /** Repas principaux du même jour dans les 6 h précédant la grosse séance. */
  lowFatWindowMin: 360,
  /** Grosse séance avant cette heure = « matinale » → le dîner de la veille est aussi allégé. */
  morningBefore: "10:00" as HHMM,
} as const;

export const INTRA_FUELING = {
  aboveDurationMin: 60,
  /** Séance cardio intense : fueling dès 45 min. */
  intenseFromMin: 45,
  carbsPerHour: [40, 60] as const,
  sodiumMgPerL: [500, 750] as const,
} as const;


/**
 * Produits de marque de l'Athlète (étiquettes relevées sur Open Food Facts, 12 décembre 2026) :
 * Clear Whey ESN Isoclear ≈ 82 g de protéines pour 100 g de poudre ; HiPRO à boire (bouteille de 300 g, 8,3 g de protéines
 * et 5,4 g de glucides pour 100 g) : 25 g de protéines par bouteille, 12,5 g et 8 g de glucides par demi-bouteille ; skyr nature ≈ 10 g pour 100 g.
 */
/** Nom (début) de l'ingrédient « laitage en dessert de l'Athlète » ajouté par le catalogue pour compléter la leucine. */
export const DAIRY_DESSERT_PREFIX = "skyr 0 % ou yaourt";
export const CLEAR_WHEY_PROTEIN_RATIO = 0.82;
export const HIPRO_BOTTLE = { weightG: 300, proteinG: 25, carbsG: 16 } as const;
/** Grammes de poudre Clear Whey à peser pour une dose de protéines. */
export const clearWheyPowderG = (proteinG: number) => Math.round(proteinG / CLEAR_WHEY_PROTEIN_RATIO);

export const PRE_EFFORT_BUFFER = {
  leadMin: 15,
  /** Musculation, vélotaf, mouvement du matin : protéines seules. */
  light: { carbsG: 0, content: "15 g de protéines : 18 g de Clear Whey (ou ½ HiPRO à boire), sans glucides" },
  /** Cardio (vélo / HT, course, natation, Brick) ou séance intense : + 30 g de glucides. */
  cardio: { carbsG: 30, content: "15 g de protéines (18 g de Clear Whey) + 30 g de glucides (½ banane + compote, ou boisson)" },
} as const;

/**
 * Séance de fin de journée un jour de Bureau (17h30–19h00, ex. natation 18h00 le jeudi, départ 16h30) :
 * collation avancée à début − 2 h, au plus tard 16h00 (prise au bureau, digérée avant l'eau),
 * jamais avant déjeuner + 2 h 30.
 */
export const EVENING_SESSION_SNACK = {
  startWindow: ["17:30", "19:00"] as const,
  leadMin: 120,
  latest: "16:00" as HHMM,
  minAfterLunchMin: 150,
} as const;

export type CommuteMode = "velotaf" | "voiture";

/** Mode Déplacement : repas hors maison. */
export const TRAVEL = {
  title: "Mode Déplacement",
  kit: "Kit nomade : Clear Whey (doses pré-pesées) + compotes sans sucre ajouté + shaker",
  anchors: "Au restaurant, règle des 3 Ancreurs : protéines d'abord, puis légumes, puis glucides",
} as const;

/** Mini-tampon entre deux repas : séance ≥ 3 h après la dernière prise. */
export const PRE_SESSION_BUFFER = {
  minGapMin: 180,
  /** Pris 30–45 min avant la séance. */
  leadMin: 40,
  light: { carbsG: 0, content: "15 g de protéines seules (18 g de Clear Whey ou 150 g de skyr)" },
  cardio: { carbsG: 15, content: "15 g de protéines + 1 compote sans sucre ajouté (≈ 15–20 g de glucides)" },
} as const;

export const POST_EFFORT = {
  /** Prise protéique dans les 30–45 min après l'effort. */
  windowMaxMin: 45,
  /** Un repas principal apportant au moins la dose du shaker, servi dans les 30 min, couvre la fenêtre. */
  mealCoversWithinMin: 30,
  /**
   * Un repas à 40 g pris dans l'heure qui suit la séance la couvre, sans shaker en plus (Athlète, 12 décembre 2026 :
   * « Le repas sert de récupération » ; d'abord le petit-déjeuner après le HIIT du jeudi, puis tous les repas).
   * Exception : séance du soir un jour de Bureau (shaker aux vestiaires, puis vélotaf retour) : 30 min (`mealCoversWithinMin`).
   */
  breakfastCoversWithinMin: 60,
  shakerOffsetMin: 15,
  content: "Shaker Clear Whey (prise rapide liquide)",
} as const;

/**
 * Espacement des quatre prises à 40 g de protéines : 4 h visées, 3 h au moins, 5 h au plus (Athlète, 12 décembre 2026).
 * La collation se cale chaque jour entre le déjeuner et le dîner ; le dîner peut reculer d'une heure au plus.
 */
export const INTAKE_SPACING = { minMin: 180, targetMin: 240, maxMin: 300, dinnerPushMaxMin: 60 } as const;

export type MealSchedule = Record<MealSlot, HHMM>;

/** Week-end hors Bureau : réveil vers 9h30 (Athlète, 11 décembre 2026), petit-déjeuner à 9h30. */
export const WEEKEND_BREAKFAST: HHMM = "09:30";

/**
 * Exceptions du petit-déjeuner par jour ISO (Athlète, 12 décembre 2026) : à la maison vers 7h50 « sauf le mercredi
 * plutôt à 8h30 » ; au Bureau vers 8h20 « sauf le jeudi, après le HIIT de 20 min du matin, vers 9h ».
 */
export const BREAKFAST_BY_WEEKDAY: { office: Partial<Record<number, HHMM>>; remote: Partial<Record<number, HHMM>> } = {
  office: { 4: "09:00" },
  remote: { 3: "08:30" },
};

export const MEAL_SCHEDULE: { office: MealSchedule; remote: MealSchedule } = {
  office: { petit_dejeuner: "08:20", dejeuner: "12:30", collation: "17:00", diner: "19:30" },
  remote: { petit_dejeuner: "07:50", dejeuner: "12:30", collation: "16:30", diner: "19:30" },
};

/** Créneaux à préparer en mode « boîte bureau » un jour de Bureau. */
export const OFFICE_SLOTS: readonly MealSlot[] = ["petit_dejeuner", "dejeuner", "collation"];

/**
 * Boîte bureau sans boîte disponible : un plat du batch fournit au plus UNE portion en plus de son
 * rendement (la préparation est agrandie au prorata, courses comprises), jamais une cuisson du jour.
 */
export const OFFICE_EXTRA_BOX = 1;

/**
 * Féculents Lego batch-cookés (phase 2) : rendement cuit / cru, appareil, durée et enseigne.
 * Pommes de terre et patate douce : poids cuit ≈ poids cru.
 */
/**
 * `carbRatio` : glucides par gramme cuit. La dose du plan (90 / 160 / 220 g) est une dose de pâtes
 * (0,28) ; pommes de terre vapeur (≈ 0,18) et patate douce rôtie (≈ 0,20) se pèsent plus lourd pour le même
 * apport (`starchPortionG`), comme les lentilles cuites (0,16, Ciqual). Quinoa (0,28) et semoule (0,31) : comptés
 * comme le riz. Le riz basmati cuit est à 0,33 (Ciqual) : il se pèse plus léger que les pâtes (80 / 190 / 250 g), demande de l'Athlète du 12 décembre 2026.
 * `kcalPer100Cooked` : valeurs Ciqual (riz basmati 148, pâtes 150 à 167, quinoa 149, lentilles 125, semoule 164, pomme de terre 76 à 81).
 */
export const STARCH_INFO = {
  // Durées « tout compris » : mise à ébullition de l'eau ou montée en vapeur + cuisson (vérifié en décembre 2026 :
  // la recette officielle du riz au Monsieur Cuisine cuit 200 g à la fois dans le panier, en 2 × 15 min ; le riz
  // de la semaine (souvent 600 à 800 g crus) se cuit donc en une fois à la casserole).
  riz_basmati: { label: "Riz basmati", cookedPerRaw: 2.5, appliance: "plaque_induction", cookMin: 25, store: "gms", kcalPer100Cooked: 148, carbRatio: 0.33 },
  pates_semi_completes: { label: "Pâtes semi-complètes", cookedPerRaw: 2.3, appliance: "plaque_induction", cookMin: 20, store: "gms", kcalPer100Cooked: 150, carbRatio: 0.28 },
  // Quinoa à la casserole (comme le riz) : le bol du Monsieur Cuisine reste libre pour les plats du batch.
  quinoa: { label: "Quinoa", cookedPerRaw: 2.7, appliance: "plaque_induction", cookMin: 25, store: "gms", kcalPer100Cooked: 149, carbRatio: 0.28 },
  lentilles: { label: "Lentilles", cookedPerRaw: 2.5, appliance: "monsieur_cuisine", cookMin: 35, store: "gms", kcalPer100Cooked: 125, carbRatio: 0.16 },
  semoule: { label: "Semoule", cookedPerRaw: 2.5, appliance: "plaque_induction", cookMin: 10, store: "gms", kcalPer100Cooked: 164, carbRatio: 0.28 },
  // Varoma : 800 g de pommes de terre en quartiers par fournée (tableau vapeur du robot), ~10 min de montée en vapeur + 20 min.
  pomme_de_terre: { label: "Pommes de terre (vapeur)", cookedPerRaw: 1, appliance: "monsieur_cuisine_varoma", cookMin: 30, roundCookedG: 800, store: "grand_frais", kcalPer100Cooked: 80, carbRatio: 0.18 },
  patate_douce: { label: "Patate douce (rôtie)", cookedPerRaw: 1, appliance: "air_fry", cookMin: 25, store: "grand_frais", kcalPer100Cooked: 85, carbRatio: 0.2 },
} as const;

/** Disponibilité énergétique (EA) : indicateur de tendance 7 jours, jamais une alerte quotidienne. */
export const EA_RULES = {
  /** kcal / kg de masse maigre / jour. */
  lowBelow: 30,
  optimalFrom: 45,
  windowDays: 7,
  /** Une journée compte si au moins 3 des 4 prises principales sont validées. */
  minLoggedMeals: 3,
  minCompleteDays: 3,
  /** Estimation d'une prise sans recette (ou « Hors-plan »). */
  defaultKcal: { petit_dejeuner: 450, dejeuner: 650, collation: 280, diner: 650, tampon: 90, tampon_seance: 90, shaker: 120, pont: 100 },
  portionFactor: { valide: 1, portion_plus: 1.2, portion_moins: 0.8, hors_plan: 1 },
  /** Dépense estimée si l'activité n'a pas de calories. */
  kcalPerMinFallback: 7,
  /** Fueling intra-effort estimé (bas de la fourchette 40–60 g/h, hypothèse prudente). */
  fuelingCarbsPerHour: 40,
} as const;

/** Début présumé du mouvement quotidien selon le créneau choisi (rappel Telegram 30 min avant). */
export const MOVEMENT_SLOT_START = {
  /** Télétravail : terminé 30 min avant le petit-déjeuner (20 min de mouvement). */
  matin: { after: "petit_dejeuner", offsetMin: -50 },
  /** Course vers 12h15 : début 15 min avant le déjeuner, rappel 45 min avant le déjeuner. */
  avant_dejeuner: { after: "dejeuner", offsetMin: -15 },
  apres_dejeuner: { after: "dejeuner", offsetMin: 30 },
  fin_journee: { after: "collation", offsetMin: 60 },
  apres_diner: { after: "diner", offsetMin: 45 },
} as const;

/** Jour de Bureau, créneau Matin : mouvement AVANT le départ en vélotaf (07h15), rappel à 06h30. */
export const OFFICE_MORNING_MOVEMENT = { start: "06:40" as HHMM, reminder: "06:30" as HHMM } as const;

export const NOTIFICATION_RULES = {
  movementReminderLeadMin: 30,
  /** Après une coupure, une notification manquée n'est rattrapée que si elle a moins de 2 h de retard. */
  maxCatchUpMin: 120,
} as const;
