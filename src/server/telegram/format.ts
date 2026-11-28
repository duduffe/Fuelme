/** Échappement HTML pour parse_mode « HTML » de Telegram. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface InlineButton {
  text: string;
  callback_data: string;
}
export interface InlineKeyboard {
  inline_keyboard: InlineButton[][];
}

export interface OutgoingMessage {
  text: string;
  keyboard?: InlineKeyboard;
}

export const COLOR_EMOJI = { vert: "🟢", jaune: "🟡", rouge: "🔴" } as const;
export const COLOR_NAME = { vert: "Jour Vert", jaune: "Jour Jaune", rouge: "Jour Rouge" } as const;

/** Limite Telegram : 4096 caractères par message (marge pour les entités HTML). */
export const MAX_MESSAGE_CHARS = 4000;

/**
 * Découpe un texte HTML en messages ≤ 4000 caractères, aux paragraphes puis aux lignes
 * (nos balises ne chevauchent jamais une ligne) ; une ligne trop longue est coupée à un espace.
 */
export function splitMessage(text: string, max = MAX_MESSAGE_CHARS): string[] {
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  for (const line of text.split("\n")) {
    if (line.length <= max) pieces.push(line);
    else {
      let rest = line;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(" ", max);
        if (cut < max / 2) cut = max;
        // Ne jamais couper au milieu d'une entité (&amp;…).
        const amp = rest.lastIndexOf("&", cut);
        if (amp > cut - 8 && rest.indexOf(";", amp) >= cut) cut = amp;
        pieces.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
      }
      pieces.push(rest);
    }
  }
  const out: string[] = [];
  let cur = "";
  for (const p of pieces) {
    const next = cur ? `${cur}\n${p}` : p;
    if (next.length > max && cur) {
      out.push(cur);
      cur = p;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** Tronque sans couper un emoji (paires de substitution). */
export function truncate(s: string, n: number): string {
  const chars = Array.from(s);
  return chars.length <= n ? s : `${chars.slice(0, n - 1).join("")}…`;
}
