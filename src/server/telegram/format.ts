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
