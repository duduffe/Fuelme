import { withBase } from "@/basePath";
import { Card } from "@/components/ui";
import type { ConnectionKey, ConnectionStatus } from "@/server/connections";
import { saveConnectionsAction } from "./actions";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950";

const GROUPS: { title: string; help: string; keys: { key: ConnectionKey; placeholder: string }[] }[] = [
  {
    title: "intervals.icu",
    help: "Réglages intervals.icu → Paramètres développeur : clé API et identifiant athlète.",
    keys: [
      { key: "INTERVALS_API_KEY", placeholder: "coller la clé API" },
      { key: "INTERVALS_ATHLETE_ID", placeholder: "i123456" },
    ],
  },
  {
    title: "Agendas (liens secrets iCal)",
    help: "Google Agenda → Paramètres de l'agenda → « Adresse secrète au format iCal ».",
    keys: [
      { key: "ATHLETE_ICAL_URL", placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics" },
      { key: "PARTNER_ICAL_URL", placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics" },
    ],
  },
  {
    title: "Telegram",
    help: "Créer le bot avec @BotFather, coller son jeton, enregistrer, puis écrire /start au bot : l'identifiant de la conversation est proposé ici.",
    keys: [
      { key: "TELEGRAM_BOT_TOKEN", placeholder: "123456:ABC… (BotFather)" },
      { key: "TELEGRAM_ATHLETE_CHAT_ID", placeholder: "écrire au bot puis coller l'identifiant proposé" },
      { key: "TELEGRAM_CONJOINT_CHAT_ID", placeholder: "idem, depuis le téléphone du conjoint" },
    ],
  },
  {
    title: "Garmin Connect (facultatif)",
    help: "Pour lire ton cycle et écarter du suivi les pesées en rétention d'eau. Site Garmin Connect → Paramètres → Clé API personnelle → Créer une clé (1 an). Elle n'est affichée qu'une fois ; à renouveler à l'expiration.",
    keys: [{ key: "GARMIN_PERSONAL_API_KEY", placeholder: "coller la clé personnelle" }],
  },
  {
    title: "Withings (facultatif)",
    help: "Pour importer chaque jour ton poids et ta composition (masse grasse, muscle, eau, os). Sur developer.withings.com → Dashboard, crée une application « Public API » avec l'adresse de retour indiquée ci-dessous, colle ici son Client ID et son secret, enregistre, puis autorise l'accès.",
    keys: [
      { key: "WITHINGS_CLIENT_ID", placeholder: "Client ID" },
      { key: "WITHINGS_CLIENT_SECRET", placeholder: "Secret" },
    ],
  },
  {
    title: "Todoist (facultatif)",
    help: "Todoist → Paramètres → Intégrations → Développeur : jeton d'API. Identifiant du projet : fin de l'adresse du projet « Courses ».",
    keys: [
      { key: "TODOIST_API_TOKEN", placeholder: "coller le jeton d'API" },
      { key: "TODOIST_PROJECT_ID", placeholder: "identifiant du projet" },
    ],
  },
];

const SOURCE: Record<ConnectionStatus["source"], string> = {
  interface: "Configuré ici",
  env: "Repris de l'ancienne configuration",
  aucune: "Non configuré",
  illisible: "Illisible (clé secrète changée) : à ressaisir",
};

/** Connexions : on colle un jeton, il est chiffré sur le serveur et n'est jamais réaffiché. */
export function Connections({ status, unknownChat, garminNote, withings }: { status: ConnectionStatus[]; unknownChat: { id: string; name: string; time: string } | null; garminNote?: string | null; withings?: { callbackUrl: string; ready: boolean; authorized: boolean; note: string | null } }) {
  const byKey = new Map(status.map((s) => [s.key, s]));
  return (
    <form action={saveConnectionsAction} id="connexions" className="flex scroll-mt-16 flex-col gap-4" autoComplete="off">
      <Card>
        <h2 className="font-semibold">Connexions</h2>
        <p className="text-sm text-zinc-500">
          Les jetons sont chiffrés sur le serveur et ne sont jamais réaffichés. Champ vide = inchangé. Tout se règle ici, sans fichier à modifier sur le serveur.
        </p>
        {GROUPS.map((g) => (
          <div key={g.title} className="mt-4">
            <h3 className="text-sm font-semibold">{g.title}</h3>
            <p className="text-xs text-zinc-500">{g.help}</p>
            {g.keys.map(({ key, placeholder }) => {
              const s = byKey.get(key)!;
              return (
                <div key={key} className="mt-2">
                  <label className="flex flex-col gap-1 text-sm">
                    {s.label}
                    <input type="password" name={key} placeholder={placeholder} autoComplete="new-password" autoCapitalize="off" spellCheck={false} className={input} />
                  </label>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-zinc-500">
                    <span>
                      {SOURCE[s.source]}
                      {s.hint && <span className="ml-1 tabular-nums">({s.hint})</span>}
                    </span>
                    {s.source === "interface" && (
                      <label className="flex min-h-11 items-center gap-2">
                        <input type="checkbox" name={`clear_${key}`} className="h-5 w-5" /> Effacer
                      </label>
                    )}
                  </div>
                  {key === "WITHINGS_CLIENT_SECRET" && withings && (
                    <div className="mt-1 text-xs text-zinc-500">
                      <p>
                        Adresse de retour à déclarer chez Withings : <strong className="select-all break-all">{withings.callbackUrl}</strong>
                      </p>
                      {withings.note && <p className="mt-1">{withings.note}</p>}
                      {withings.ready && (
                        <a href={withBase("/api/withings/connect")} className="mt-2 flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 text-sm font-semibold text-zinc-900 dark:border-zinc-700 dark:text-zinc-100">
                          {withings.authorized ? "Redonner l'autorisation Withings" : "Autoriser l'accès à Withings"}
                        </a>
                      )}
                    </div>
                  )}
                  {key === "GARMIN_PERSONAL_API_KEY" && garminNote && <p className="mt-1 text-xs text-zinc-500">{garminNote}</p>}
                  {key === "TELEGRAM_ATHLETE_CHAT_ID" && unknownChat && (
                    <p className="mt-1 rounded-xl bg-sky-50 p-2 text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-100">
                      Message reçu à {unknownChat.time} de <strong>{unknownChat.name || "inconnu"}</strong> (conversation non autorisée) :{" "}
                      <strong className="select-all tabular-nums">{unknownChat.id}</strong>. À coller ci-dessus (ou dans le champ du conjoint){" "}
                      <strong>seulement si c&apos;est bien toi</strong> : cette personne recevra tes notifications. Proposé pendant 15 min.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        <button type="submit" className="mt-4 min-h-12 w-full rounded-2xl bg-zinc-900 font-semibold text-white active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-900">
          Enregistrer les connexions
        </button>
        <p className="mt-2 text-xs text-zinc-500">Synchros, agendas et bot Telegram redémarrent tout seuls après l&apos;enregistrement.</p>
      </Card>
    </form>
  );
}
