import Link from "next/link";

const ICON = {
  jour: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  menu: <><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M3 9h18M8 2v4M16 2v4" /></>,
  courses: <><path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H7" /><circle cx="9.5" cy="19" r="1.5" /><circle cx="17" cy="19" r="1.5" /></>,
  batch: <><path d="M4 11h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" /><path d="M2 11h20M9 4c0 1.5 1 1.5 1 3M14 4c0 1.5 1 1.5 1 3" /></>,
  frigo: <><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M6 10h12M9 5.5v2M9 13v3" /></>,
  recettes: <><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M9 9h6M9 13h6" /></>,
} as const;

const TABS = [
  { href: "/", label: "Jour", icon: "jour" },
  { href: "/menu", label: "Menu", icon: "menu" },
  { href: "/frigo", label: "Frigo", icon: "frigo" },
  { href: "/courses", label: "Courses", icon: "courses" },
  { href: "/batch", label: "Batch", icon: "batch" },
  { href: "/recettes", label: "Recettes", icon: "recettes" },
] as const;

/** Barre d'onglets fixe en bas : navigation au pouce sur iPhone. */
const WEEK_TABS: readonly string[] = ["/menu", "/frigo", "/courses", "/batch"];

/** `week` : semaine affichée, gardée en passant de Menu à Frigo, Courses ou Batch. */
export function BottomNav({ active, week }: { active: (typeof TABS)[number]["href"]; week?: string }) {
  return (
    <nav
      aria-label="Navigation principale"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-zinc-200 bg-white/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="mx-auto grid max-w-2xl grid-cols-6">
        {TABS.map((t) => {
          const on = active === t.href;
          return (
            <li key={t.href}>
              <Link
                href={week && WEEK_TABS.includes(t.href) ? `${t.href}?w=${week}` : t.href}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${on ? "font-semibold text-zinc-900 dark:text-white" : "text-zinc-500"}`}
              >
                <span className={`flex h-7 w-11 items-center justify-center rounded-full ${on ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : ""}`}>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    {ICON[t.icon]}
                  </svg>
                </span>
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
