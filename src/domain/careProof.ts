/**
 * Preuves : « j'ai pris soin de moi ». Une touche suffit, le reste est facultatif. Jamais de calories, de poids ni de
 * jugement, et rien n'est compté comme manqué : l'absence de preuve ne se lit nulle part. Sans effet sur les séries.
 */
export const SESSION_PROOFS = {
  fait: "Fait",
  commence: "Au moins commencé",
  arrete: "Arrêtée pour prendre soin de moi",
} as const;
export type SessionProof = keyof typeof SESSION_PROOFS;

export const FOOD_PROOFS = {
  autour: "J'ai mangé autour de ma séance",
  prepare: "J'ai préparé un repas",
  faim: "J'ai écouté ma faim",
} as const;
export type FoodProof = keyof typeof FOOD_PROOFS;

export type ProofDetail = SessionProof | FoodProof;
export const isSessionProof = (k: string): k is SessionProof => Object.hasOwn(SESSION_PROOFS, k);
export const isFoodProof = (k: string): k is FoodProof => Object.hasOwn(FOOD_PROOFS, k);

/** Longueur totale des mots gardés pour un jour (un message Telegram en montre plusieurs). */
export const PROOF_NOTE_MAX = 300;

export interface CareProof {
  date: string;
  session: SessionProof | null;
  /** Titre de la séance au moment de la réponse : il reste lisible si la séance disparaît d'intervals.icu. */
  sessionTitle: string | null;
  food: FoodProof[];
  note: string | null;
}

/** Une réponse par séance (la même touche la retire) ; plusieurs gestes possibles pour la nourriture. */
export function toggleDetail(p: CareProof, detail: ProofDetail, sessionTitle: string | null): CareProof {
  if (isSessionProof(detail)) return p.session === detail ? { ...p, session: null, sessionTitle: null } : { ...p, session: detail, sessionTitle };
  const food = new Set(p.food);
  if (!food.delete(detail)) food.add(detail);
  return { ...p, food: (Object.keys(FOOD_PROOFS) as FoodProof[]).filter((k) => food.has(k)) };
}

/** Ajoute une ligne à celles du jour ; `null` si l'ensemble devient trop long (rien n'est coupé en silence). */
export function addNote(note: string | null, line: string): string | null {
  const next = [note, line.trim().replace(/\s+/g, " ")].filter(Boolean).join("\n");
  return next.length > PROOF_NOTE_MAX ? null : next;
}

/** Ce que la preuve dit, une ligne par chose. Sans précision : la phrase de départ. */
export function proofLines(p: CareProof): string[] {
  const lines = [
    ...(p.session ? [`${p.sessionTitle ?? "Séance"} : ${SESSION_PROOFS[p.session].toLowerCase()}`] : []),
    ...p.food.map((k) => FOOD_PROOFS[k]),
    ...(p.note ? p.note.split("\n").map((l) => `« ${l} »`) : []),
  ];
  return lines.length ? lines : ["J'avais dit que je le ferais, et je l'ai fait."];
}

/** Rien de précisé : la preuve peut être retirée d'une touche, sans perdre de mots. */
export const isBare = (p: CareProof) => !p.session && p.food.length === 0 && !p.note;
