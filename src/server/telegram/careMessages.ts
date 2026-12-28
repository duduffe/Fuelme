import { FOOD_PROOFS, isBare, proofLines, SESSION_PROOFS, type CareProof, type ProofDetail } from "@/domain/careProof";
import type { IsoDate } from "@/domain/time";
import { esc, type InlineButton, type OutgoingMessage } from "./format";
import { dayLabel } from "./messages";

/** `care:<add|del|line|unnote>:<date>` et `care:set:<date>:<précision>`. */
export const CARE_RE = /^care:(add|del|line|unnote):(\d{4}-\d{2}-\d{2})$/;
export const CARE_SET_RE = /^care:set:(\d{4}-\d{2}-\d{2}):(fait|commence|arrete|autour|prepare|faim)$/;
export const CARE_MORE_RE = /^proofs:(\d{4}-\d{2}-\d{2})$/;

/** Dans le message de 20 h. */
export const CARE_ASK = "💛 Un petit geste pour toi aujourd'hui ? Même tout petit, il compte.";
export const CARE_WRITE = "Écris ta ligne ici, avec tes mots. Elle rejoint ta preuve.";

/** Un seul bouton tant que rien n'est noté ; ensuite les précisions, toutes facultatives. */
export function careRows(date: IsoDate, proof: CareProof | null, hasSession: boolean): InlineButton[][] {
  if (!proof) return [[{ text: "💛 J'ai pris soin de moi", callback_data: `care:add:${date}` }]];
  const on = (k: ProofDetail) => proof.session === k || (proof.food as string[]).includes(k);
  const b = (k: ProofDetail, label: string): InlineButton => ({ text: `${on(k) ? "✓ " : ""}${label}`, callback_data: `care:set:${date}:${k}` });
  return [
    [{ text: "💛 C'est noté. Si tu veux, précise :", callback_data: "noop" }],
    ...(hasSession || proof.session ? [[b("fait", `Séance : ${SESSION_PROOFS.fait.toLowerCase()}`), b("commence", SESSION_PROOFS.commence)], [b("arrete", SESSION_PROOFS.arrete)]] : []),
    ...(hasSession || on("autour") ? [[b("autour", FOOD_PROOFS.autour)]] : []),
    [b("prepare", FOOD_PROOFS.prepare)],
    [b("faim", FOOD_PROOFS.faim)],
    [{ text: "✍️ Écrire une ligne", callback_data: `care:line:${date}` }, ...(isBare(proof) ? [{ text: "Annuler", callback_data: `care:del:${date}` }] : [])],
  ];
}

/** Remplace les boutons des preuves, à leur place, sans toucher aux autres boutons du message. */
export function refreshCare(rows: readonly (readonly InlineButton[])[], next: InlineButton[][]): InlineButton[][] {
  const mine = (row: readonly InlineButton[]) => row.some((b) => b.callback_data.startsWith("care:") || b.text.startsWith("💛"));
  const at = rows.findIndex(mine);
  const others = rows.filter((r) => !mine(r)).map((r) => [...r]);
  return at < 0 ? [...others, ...next] : [...others.slice(0, at), ...next, ...others.slice(at)];
}

const proofText = (p: CareProof) => [`<b>${dayLabel(p.date)}</b>`, ...proofLines(p).map(esc)].join("\n");

/** /preuves : à relire un jour de doute. Seulement ce qui a été noté, jamais les jours sans rien. */
export function proofsMessage({ proofs, more }: { proofs: readonly CareProof[]; more: boolean }, today: InlineButton[][]): OutgoingMessage {
  const rows = [...today, ...(more ? [[{ text: "Les plus anciennes", callback_data: `proofs:${proofs.at(-1)!.date}` }]] : [])];
  return {
    text: ["💛 <b>Tes preuves</b>", ...(proofs.length ? proofs.map(proofText) : ["Elles se gardent ici. La première peut être toute petite."])].join("\n\n"),
    ...(rows.length ? { keyboard: { inline_keyboard: rows } } : {}),
  };
}

export const noteSavedMessage = (p: CareProof): OutgoingMessage => ({
  text: `💛 C'est gardé.\n\n${proofText(p)}`,
  keyboard: { inline_keyboard: [[{ text: "Retirer mes lignes", callback_data: `care:unnote:${p.date}` }]] },
});
