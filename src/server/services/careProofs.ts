import { and, desc, eq, gte, lt, lte } from "drizzle-orm";
import { addNote, isBare, toggleDetail, type CareProof, type ProofDetail } from "@/domain/careProof";
import type { DayPlan } from "@/domain/dayPlan";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { careProofs } from "../db/schema";

/** Aujourd'hui, ou hier : le message du soir se lit parfois après minuit. */
export const provable = (date: IsoDate, now: LocalNow) => date === now.date || date === addDays(now.date, -1);

const columns = { date: careProofs.date, session: careProofs.session, sessionTitle: careProofs.sessionTitle, food: careProofs.food, note: careProofs.note };

export const getProof = (db: Db, date: IsoDate): CareProof | null => db.select(columns).from(careProofs).where(eq(careProofs.date, date)).get() ?? null;

/** Titre des séances du jour, `null` s'il n'y en a pas ou si elles sont annulées : la question ne se pose pas. */
export function sessionTitleOf(plan: Pick<DayPlan, "sessions">): string | null {
  const own = plan.sessions.filter((e) => e.category !== "commute" && e.category !== "skipped");
  return own.length ? own.map((e) => e.workout.title).join(" et ") : null;
}

function save(db: Db, p: CareProof): CareProof {
  const set = { session: p.session, sessionTitle: p.sessionTitle, food: p.food, note: p.note, updatedAt: new Date().toISOString() };
  db.insert(careProofs).values({ date: p.date, ...set }).onConflictDoUpdate({ target: careProofs.date, set }).run();
  return p;
}

/** La touche « J'ai pris soin de moi » : ne remplace jamais une preuve déjà notée. */
export const addProof = (db: Db, date: IsoDate): CareProof =>
  save(db, getProof(db, date) ?? { date, session: null, sessionTitle: null, food: [], note: null });

export function toggleProof(db: Db, date: IsoDate, detail: ProofDetail, sessionTitle: string | null): CareProof {
  return save(db, toggleDetail(addProof(db, date), detail, sessionTitle));
}

/** Touchée par erreur : retirée, sauf si elle porte déjà une précision ou des mots. */
export function removeBareProof(db: Db, date: IsoDate): boolean {
  const p = getProof(db, date);
  if (p && !isBare(p)) return false;
  db.delete(careProofs).where(eq(careProofs.date, date)).run();
  return true;
}

/** Ligne libre : elle rejoint la preuve touchée en dernier, aujourd'hui ou hier. */
export function noteProof(db: Db, line: string, now: LocalNow): { ok: true; proof: CareProof } | { ok: false; reason: "none" | "long" } {
  const last = db.select(columns).from(careProofs)
    .where(and(gte(careProofs.date, addDays(now.date, -1)), lte(careProofs.date, now.date)))
    .orderBy(desc(careProofs.updatedAt), desc(careProofs.date)).get();
  if (!last) return { ok: false, reason: "none" };
  const note = addNote(last.note, line);
  return note === null ? { ok: false, reason: "long" } : { ok: true, proof: save(db, { ...last, note }) };
}

export function clearNote(db: Db, date: IsoDate): void {
  const p = getProof(db, date);
  if (p) save(db, { ...p, note: null });
}

/** Les plus récentes d'abord ; `before` : la suite, et `more` s'il en reste. */
export function listProofs(db: Db, before: IsoDate | null = null, size = 7): { proofs: CareProof[]; more: boolean } {
  const rows = db.select(columns).from(careProofs).where(before ? lt(careProofs.date, before) : undefined).orderBy(desc(careProofs.date)).limit(size + 1).all();
  return { proofs: rows.slice(0, size), more: rows.length > size };
}
