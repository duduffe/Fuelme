"use client";

import { useState } from "react";

/** Copie un texte dans le presse-papiers (repli : sélection dans une zone de texte, iOS sans permission). */
export function CopyButton({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fallback">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("ok");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("fallback");
    }
  };
  return (
    <div className={`flex flex-col gap-2 ${state === "fallback" ? "col-span-2" : ""}`}>
      <button type="button" onClick={copy} disabled={!text} className={`min-h-11 rounded-xl px-3 text-sm font-medium active:scale-95 disabled:opacity-50 ${className}`}>
        {state === "ok" ? "✓ Copié" : label}
      </button>
      {state === "fallback" && (
        <textarea readOnly value={text} rows={6} onFocus={(e) => e.currentTarget.select()} autoFocus
          className="rounded-xl border border-zinc-300 bg-white p-2 text-xs dark:border-zinc-700 dark:bg-zinc-950" aria-label="Liste à copier" />
      )}
    </div>
  );
}
