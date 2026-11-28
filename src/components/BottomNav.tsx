import Link from "next/link";

const TABS = [
  { href: "/", label: "Jour", icon: "◉" },
  { href: "/menu", label: "Menu", icon: "▦" },
  { href: "/courses", label: "Courses", icon: "✓" },
  { href: "/batch", label: "Batch", icon: "⏱" },
  { href: "/recettes", label: "Recettes", icon: "☰" },
] as const;

/** Barre d'onglets fixe en bas : navigation au pouce sur iPhone. */
export function BottomNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-zinc-200 bg-white/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="mx-auto grid max-w-2xl grid-cols-5">
        {TABS.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active === t.href ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center text-xs ${active === t.href ? "font-semibold text-zinc-900 dark:text-white" : "text-zinc-500"}`}
            >
              <span className="text-lg leading-none">{t.icon}</span>
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
