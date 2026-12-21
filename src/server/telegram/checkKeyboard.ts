import type { CheckItem, CheckState } from "@/domain/checklist";
import type { IsoDate } from "@/domain/time";
import type { InlineButton, InlineKeyboard } from "./format";

const MARK: Record<CheckState, string> = { todo: "☐", done: "✅", other: "🔀", skipped: "❌" };
/** `chk:<on|off|alt|skip>:<date>:<clé>`. Le bouton porte l'action voulue : un double appui ne défait rien. */
export const CHECK_RE = /^chk:(on|off|alt|skip):(\d{4}-\d{2}-\d{2}):([a-z_]+(?:#[2-9])?)$/;

export const checkButton = (date: IsoDate, c: CheckItem): InlineButton => ({
  text: `${MARK[c.state]} ${c.label}`,
  callback_data: `chk:${c.state === "done" || c.state === "other" ? "off" : "on"}:${date}:${c.key}`,
});

/** Cases à cocher, deux par ligne. */
export function checkRows(date: IsoDate, items: readonly CheckItem[]): InlineButton[][] {
  const rows: InlineButton[][] = [];
  items.forEach((c, k) => (k % 2 === 0 ? rows.push([checkButton(date, c)]) : rows.at(-1)!.push(checkButton(date, c))));
  return rows;
}

/** Remet à jour les cases d'un message déjà envoyé, sans toucher à ses autres boutons ni à leur place. */
export function refreshChecks(rows: readonly (readonly { text: string; callback_data?: string }[])[], date: IsoDate, items: readonly CheckItem[]): InlineKeyboard {
  const byKey = new Map(items.map((c) => [c.key, c]));
  return {
    inline_keyboard: rows.map((row) =>
      row.flatMap((b): InlineButton[] => {
        if (b.callback_data === undefined) return [];
        const m = CHECK_RE.exec(b.callback_data);
        const item = m && m[1] !== "alt" && m[1] !== "skip" && m[2] === date ? byKey.get(m[3]!) : undefined;
        return [item ? checkButton(date, item) : { text: b.text, callback_data: b.callback_data }];
      }),
    ),
  };
}

/** Rappel d'une prise zappée : rien n'est enregistré, un seul bouton permet de se raviser. */
export const skippedKeyboard = (date: IsoDate, key: string): InlineKeyboard => ({
  inline_keyboard: [[{ text: "❌ Zappé (appuie si tu l'as pris finalement)", callback_data: `chk:on:${date}:${key}` }]],
});
