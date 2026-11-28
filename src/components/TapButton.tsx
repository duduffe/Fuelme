"use client";

import { useFormStatus } from "react-dom";

/** Bouton de formulaire « 1 tap » : grande cible tactile + retour visuel pendant l'envoi. */
export function TapButton({
  children,
  className = "",
  name,
  value,
  ariaLabel,
  pressed,
}: {
  children: React.ReactNode;
  className?: string;
  name?: string;
  value?: string;
  ariaLabel?: string;
  pressed?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      disabled={pending}
      className={`min-h-11 touch-manipulation select-none rounded-xl px-3 text-sm font-medium transition active:scale-95 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}
