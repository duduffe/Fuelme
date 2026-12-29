import { formatRewards } from "@/domain/motivation";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MEAL_SLOTS } from "@/domain/types";
import { Card } from "@/components/ui";
import { LEAVE_RULES } from "@/domain/leave";
import { getSetting } from "@/server/db/settings";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { localNow } from "@/server/guard";
import { CYCLE_RULES, nextPeriodStart } from "@/domain/cycle";
import { headers } from "next/headers";
import { publicOrigin, withingsRedirectUri } from "@/server/withings/oauth";
import { lutealFor } from "@/server/plan";
import { addDays } from "@/domain/time";
import { EASING_BY, EASING_LABEL } from "@/domain/velocity";
import { GOAL_LABEL } from "@/domain/goal";
import { nextSeasonMaintenance } from "@/domain/season";
import { logoutAction } from "../actions";
import { saveSettingsAction } from "./actions";
import { Connections } from "./Connections";
import { Security } from "./Security";
import { pinSources } from "@/server/auth/pins";
import { getEnv } from "@/server/env";
import { connectionStatus, getConfig } from "@/server/connections";
import { toLocalNow } from "@/server/clock";
import { lastUnknownChat } from "@/server/scheduler";

export const dynamic = "force-dynamic";

const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const SLOT_LABEL = { petit_dejeuner: "Petit-déjeuner", dejeuner: "Déjeuner", collation: "Collation", diner: "Dîner" } as const;
const input = "min-h-11 rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";

const SECTIONS = [
  { id: "connexions", label: "🔌 Connexions" },
  { id: "bureau", label: "Bureau" },
  { id: "horaires", label: "Horaires" },
  { id: "notifications", label: "Notifications" },
  { id: "batch", label: "Batch" },
  { id: "motivation", label: "Motivation" },
  { id: "objectif", label: "Objectif" },
  { id: "effort", label: "Effort" },
  { id: "foyer", label: "Foyer" },
  { id: "cycle", label: "Cycle" },
  { id: "conjoint", label: "Conjoint" },
  { id: "securite", label: "PIN" },
] as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; connexions?: string; bienvenue?: string; pins?: string; withings?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const { error, saved, connexions, bienvenue, pins, withings: withingsDone } = await searchParams;
  const db = getDb();
  const office = getSetting(db, "office_default_weekdays");
  const schedules = { office: getSetting(db, "meal_schedule_office"), remote: getSetting(db, "meal_schedule_remote") };
  const readOnly = role !== "athlete";
  const partnerSync = getSetting(db, "partner_sync_status");
  const athleteSync = getSetting(db, "athlete_sync_status");
  const today = localNow().date;
  const luteal = lutealFor(db, today);
  const forcedAt = getSetting(db, "luteal_forced_at");
  const household = getSetting(db, "household");
  const evening = getSetting(db, "evening_kitchen");
  const goal = getSetting(db, "body_goal");
  const season = getSetting(db, "season_plan");
  const creatine = getSetting(db, "creatine_reminder");
  // Conversation inconnue proposée seulement tant qu'elle n'est pas déjà enregistrée.
  const cfg = getConfig(db);
  const seen = lastUnknownChat();
  const garmin = getSetting(db, "garmin_cycle");
  const garminNext = garmin?.cycle ? nextPeriodStart(garmin.cycle, today) : null;
  const garminNote = !garmin
    ? null
    : garmin.error
      ? `Dernière lecture du cycle en échec : ${garmin.error}.`
      : garmin.cycle
        ? `Cycle lu : ${garmin.cycle.cycleLengthDays} jours, dernières règles le ${garmin.cycle.startDate}${garminNext ? `, prochaines prévues vers le ${garminNext}` : ""}. Rétention d'eau supposée pendant les règles et les ${CYCLE_RULES.beforePeriodDays} jours d'avant.`
        : null;
  const wStatus = getSetting(db, "withings_sync_status");
  const withings = {
    callbackUrl: withingsRedirectUri(publicOrigin(await headers(), "https://ton-adresse-fuelme")),
    ready: !!cfg.WITHINGS_CLIENT_ID && !!cfg.WITHINGS_CLIENT_SECRET,
    authorized: !!cfg.WITHINGS_REFRESH_TOKEN,
    note: !cfg.WITHINGS_REFRESH_TOKEN
      ? cfg.WITHINGS_CLIENT_ID && cfg.WITHINGS_CLIENT_SECRET ? "Autorisation à donner : bouton ci-dessous." : null
      : wStatus
        ? wStatus.ok ? `Autorisé. Dernière lecture : ${wStatus.message}.` : `Dernière lecture en échec : ${wStatus.message}.${wStatus.reauthorize ? " Redonne l'autorisation." : ""}`
        : "Autorisé.",
  };
  const pendingChat =
    seen && seen.id !== cfg.TELEGRAM_ATHLETE_CHAT_ID && seen.id !== cfg.TELEGRAM_CONJOINT_CHAT_ID
      ? { id: seen.id, name: seen.name, time: toLocalNow(new Date(seen.at), cfg.APP_TIMEZONE).time }
      : null;

  return (
    <div className="flex flex-col gap-4 pb-8">
    <form action={saveSettingsAction} className="flex flex-col gap-4">
      <header className="flex items-center gap-2">
        <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">Réglages</h1>
      </header>
      {/* Accès direct aux rubriques : la page est longue, on y va en 1 tap. */}
      <nav aria-label="Rubriques" className="sticky top-0 z-10 -mx-4 flex gap-2 overflow-x-auto bg-zinc-50/95 px-4 py-2 backdrop-blur dark:bg-zinc-950/95">
        {SECTIONS.filter((x) => x.id !== "securite" || (!readOnly && getEnv().AUTH_MODE === "pin")).map((x) => (
          <a key={x.id} href={`#${x.id}`} className="flex min-h-9 shrink-0 items-center rounded-full bg-white px-3 text-sm font-medium shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">{x.label}</a>
        ))}
      </nav>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">{error}</p>}
      {connexions !== undefined && (
        <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
          {Number(connexions) > 0 ? "Connexions enregistrées : synchros et bot redémarrés." : "Aucune connexion modifiée."}
        </p>
      )}
      {withingsDone === "ok" && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">Withings autorisé : tes pesées sont importées dans le Suivi.</p>}
      {pins && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">PIN modifiés.</p>}
      {bienvenue && (
        <Card className="border-sky-300 bg-sky-50 dark:bg-sky-950">
          <h2 className="font-semibold">Bienvenue ! Ton accès est créé.</h2>
          <p className="mt-1 text-sm">Trois étapes pour finir l&apos;installation, toutes depuis cette page :</p>
          <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5 text-sm">
            <li><a href="#connexions" className="font-medium text-sky-700 underline dark:text-sky-300">Brancher les connexions</a> : intervals.icu, agendas (liens iCal), Telegram, Todoist.</li>
            <li><Link href="/recettes/import" className="font-medium text-sky-700 underline dark:text-sky-300">Importer mes recettes (fichier JSON)</Link> — ou les saisir une à une dans Recettes.</li>
            <li>Vérifier les réglages ci-dessous (jours de Bureau, horaires, foyer, fuseau horaire), puis générer le menu.</li>
          </ol>
        </Card>
      )}
      {saved && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">Réglages enregistrés.</p>}

      <fieldset disabled={readOnly} className="contents">
        <Card id="general">
          <h2 className="font-semibold">Général</h2>
          <Link href="/seances" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">
            Mes heures de séance <span aria-hidden>›</span>
          </Link>
          <fieldset className="mt-3">
            <legend className="text-sm">Qui allège mes séances après une mauvaise nuit ?</legend>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {EASING_BY.map((value) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-zinc-100 px-2 text-center text-sm has-[:checked]:bg-violet-600 has-[:checked]:text-white dark:bg-zinc-800">
                  <input type="radio" name="session_easing" value={value} defaultChecked={getSetting(db, "session_easing") === value} className="sr-only" />
                  {EASING_LABEL[value]}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              Avec Velocity, Fuelme suit sa décision et adapte tes repas. S&apos;il n&apos;a rien dit 45 min avant la séance, Fuelme s&apos;en charge.
            </p>
          </fieldset>
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Fuseau horaire (règles, notifications, agendas)
            <input name="app_timezone" defaultValue={cfg.APP_TIMEZONE} placeholder="Europe/Paris" autoCapitalize="off" spellCheck={false} className={input} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">Nom IANA, ex. Europe/Paris. Vide = Europe/Paris.</p>
        </Card>

        <Card id="bureau">
          <h2 className="font-semibold">Jours de Bureau par défaut</h2>
          <p className="text-sm text-zinc-500">Modifiable jour par jour depuis le tableau de bord (prioritaire sur l'agenda).</p>
          <div className="mt-3 grid grid-cols-7 gap-1">
            {DAYS.map((label, i) => (
              <label key={label} className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl bg-zinc-100 text-sm has-[:checked]:bg-sky-600 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="checkbox" name="office" value={i + 1} defaultChecked={office.includes(i + 1)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <h3 className="mt-4 text-sm font-semibold">Transport par défaut les jours de Bureau</h3>
          <p className="text-xs text-zinc-500">Coché = 🚗 Voiture, sinon 🚲 Vélotaf. Basculable jour par jour en 1 tap.</p>
          <div className="mt-2 grid grid-cols-7 gap-1">
            {DAYS.map((label, i) => (
              <label key={label} className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl bg-zinc-100 text-sm has-[:checked]:bg-zinc-700 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="checkbox" name="car" value={i + 1} defaultChecked={getSetting(db, "car_default_weekdays").includes(i + 1)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <h3 className="mt-4 text-sm font-semibold">Depuis mon agenda (facultatif)</h3>
          <p className="text-xs text-zinc-500">
            Événement journée entière contenant le mot-clé, ou événement dont le titre est exactement le mot-clé. Plusieurs le même jour : Télétravail, puis Déplacement, puis Bureau. « Congés », « RTT » ou « Vacances » s&apos;affichent 🏖 Congés : un jour à la maison qui commence plus tard.
          </p>
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Télétravail / Maison
            <textarea name="athlete_remote_keywords" rows={2} defaultValue={getSetting(db, "athlete_remote_keywords").join(", ")} className={`${input} py-2`} />
          </label>
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Déplacement (repas hors maison, kit nomade)
            <textarea name="athlete_travel_keywords" rows={1} defaultValue={getSetting(db, "athlete_travel_keywords").join(", ")} className={`${input} py-2`} />
          </label>
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Bureau (titre exact, rarement utile : Bureau est le défaut en semaine)
            <textarea name="athlete_office_keywords" rows={1} defaultValue={getSetting(db, "athlete_office_keywords").join(", ")} className={`${input} py-2`} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            {athleteSync ? `Dernière synchro de mon agenda : ${athleteSync.ok ? athleteSync.message : `échec — ${athleteSync.message}`}` : "Agenda : coller le lien secret iCal dans « Connexions » ci-dessous, sinon jours par défaut."}
          </p>
        </Card>

        {(["office", "remote"] as const).map((kind) => (
          <Card key={kind} id={kind === "office" ? "horaires" : undefined}>
            <h2 className="font-semibold">Horaires des prises — {kind === "office" ? "Bureau" : "Télétravail"}</h2>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {MEAL_SLOTS.map((s) => (
                <label key={s} className="flex flex-col gap-1 text-sm">
                  {SLOT_LABEL[s]}
                  <input type="time" name={`${kind}_${s}`} defaultValue={schedules[kind][s]} required className={input} />
                </label>
              ))}
            </div>
          </Card>
        ))}

        <Card id="conges">
          <h2 className="font-semibold">Jours de congés</h2>
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Petit-déjeuner
            <input type="time" name="leave_breakfast" defaultValue={getSetting(db, "leave_breakfast")} min={LEAVE_RULES.earliest} max={LEAVE_RULES.latest} required className={input} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            Toujours en premier : une séance prévue avant, ou dans l&apos;heure qui suit, passe une heure après. Les autres repas suivent les horaires de Télétravail.
          </p>
        </Card>

        <Card id="notifications">
          <h2 className="font-semibold">Notifications Telegram</h2>
          <p className="text-sm text-zinc-500">Un message par consigne, à son heure. Aucun pendant une séance.</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {(
              [
                ["notify_athlete_morning", "Réveil, jours de bureau"],
                ["notify_conjoint", "Carte du Conjoint"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1 text-sm">
                {label}
                <input type="time" name={key} defaultValue={getSetting(db, key)} required className={input} />
              </label>
            ))}
          </div>
          <label className="mt-3 flex items-center justify-between gap-3 text-sm">
            <span>Départ en séance : minutes avant l&apos;heure</span>
            <input type="number" name="session_go_min" min={0} max={30} step={1} defaultValue={getSetting(db, "session_go_min")} required className={`${input} w-24`} />
          </label>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Bilan de la semaine
              <select name="weekly_summary_day" defaultValue={getSetting(db, "weekly_summary_day")} className={input}>
                {DAYS.map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Heure
              <input type="time" name="weekly_summary_time" defaultValue={getSetting(db, "weekly_summary_time")} required className={input} />
            </label>
          </div>
        </Card>

        <Card id="batch">
          <h2 className="font-semibold">Batch-cooking</h2>
          <p className="text-sm text-zinc-500">
            Le menu choisit ses plats pour que la séance de batch (la veille du lundi) ne te demande pas plus de travail que cet objectif. Les cuissons
            peuvent finir seules après. Le reste de la semaine : restes en boîtes, et cuissons du jour le week-end.
          </p>
          <label className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
            Travail maximal pendant le batch (minutes)
            <input type="number" name="batch_work_max_min" min={45} max={300} step={15} defaultValue={getSetting(db, "batch_work_max_min")} required className={`${input} w-24 text-right`} />
          </label>
        </Card>

        <Card id="motivation">
          <h2 className="font-semibold">Motivation</h2>
          <p className="text-sm text-zinc-500">Séries de réussites, plaisirs à gagner et mantras.</p>
          <label className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
            Un mantra au départ de chaque séance
            <input type="checkbox" name="mantras_enabled" defaultChecked={getSetting(db, "mantras_enabled")} className="h-6 w-6" />
          </label>
          <p className="mt-3 text-sm font-semibold">Mes objectifs de la semaine</p>
          {(
            [
              ["completeDays", "Journées à 4 prises (sur 7)"],
              ["weighIns", "Pesées (3 au moins pour une moyenne fiable)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="mt-2 flex items-center justify-between gap-3 text-sm">
              <span>{label}</span>
              <input type="number" name={`week_${key}`} min={1} max={7} defaultValue={getSetting(db, "week_targets")[key]} required className={`${input} w-24`} />
            </label>
          ))}
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Vêtement repère, essayé une fois par mois
            <input type="text" name="garment_label" minLength={2} maxLength={60} required defaultValue={getSetting(db, "garment").label} className={input} />
          </label>
          <label className="mt-4 flex flex-col gap-1 text-sm">
            <span className="font-semibold">Minuteur de cuisine : nom du raccourci iPhone (facultatif)</span>
            <input type="text" name="iphone_timer_shortcut" maxLength={60} defaultValue={getSetting(db, "iphone_timer_shortcut")} placeholder="Minuteur FuelMe" className={input} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            Une page web ne peut pas lancer seule le minuteur de l&apos;iPhone. À faire une fois : app Raccourcis → « + » → action
            « Démarrer le minuteur » → durée : « Entrée du raccourci », en minutes → nomme-le comme ci-dessus. Ensuite, le bouton ⏱ d&apos;une
            étape lance le vrai minuteur. Sans raccourci : message Telegram à la fin du minuteur, même écran verrouillé.
          </p>
          <label className="mt-4 flex flex-col gap-1 text-sm">
            <span className="font-semibold">Mes plaisirs à gagner (une ligne par palier : « jours : plaisir »)</span>
            <textarea name="streak_rewards" rows={7} defaultValue={formatRewards(getSetting(db, "streak_rewards"))}
              placeholder="7 : Une soirée film" className={`${input} py-2`} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            Gagnés avec la série « Repas » : les 4 prises validées chaque jour. La série « Sport » est comptée à part.
            Un jour manqué par semaine est pardonné, et les repas libres du plan comptent comme des prises validées.
            La consigne du soir annonce le plaisir en jeu ; Telegram te félicite une fois le palier atteint.
          </p>
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Mes mantras (un par ligne)
            <textarea name="custom_mantras" rows={4} defaultValue={getSetting(db, "custom_mantras").join("\n")}
              placeholder="Mon travail me permet de m'entraîner pour un Ironman." className={`${input} py-2`} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            Tes mantras passent un jour sur deux le matin et avant les séances ; les autres jours, l&apos;appli pioche dans sa liste
            (boulot, séance, poids de forme, nutrition, récupération, Ironman) selon la journée.
          </p>
        </Card>

        <Card id="objectif">
          <h2 className="font-semibold">Objectif et phase de saison</h2>
          <div className="mt-2 grid grid-cols-2 gap-1">
            {(["affiner", "entretien"] as const).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-zinc-100 px-2 text-center text-sm has-[:checked]:bg-violet-600 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="radio" name="goal_mode" value={value} defaultChecked={goal.mode === value} className="sr-only" />
                {GOAL_LABEL[value]}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            M&apos;affiner : déficit surtout les Jours Verts (−450 kcal), petit les jours de musculation (−100 à −150 kcal), aucun les jours
            d&apos;endurance, la veille d&apos;une grosse séance ni les Jours Rouges ; environ 1 kg par mois. Entretien ou grosse charge : pas de
            déficit, Vert +20 g et Jaune +30 g de glucides.
            {goal.mode === "affiner" && <> Pause automatique : compétition dans les 7 jours, garde-fou récupération, énergie disponible basse sur 7 jours,
            perte de plus de 0,5 % par semaine ; semaine d&apos;entretien le {nextSeasonMaintenance(season, goal, today).split("-").reverse().join("/")}, puis toutes les 8 semaines.</>}
          </p>
          <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <h3 className="text-sm font-semibold">Semaines légères</h3>
            {[...getSetting(db, "light_weeks"), ""].map((monday, i) => (
              <label key={monday || "new"} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                {monday ? `Semaine ${i + 1}, à partir du` : "Ajouter une semaine"}
                <input type="date" name="light_week" defaultValue={monday} className={`${input} w-40`} />
              </label>
            ))}
            <p className="mt-1 text-xs text-zinc-500">
              Du lundi au dimanche, un jour de musculation sans vélotaf reste Vert : moins de féculents, plus de déficit. Efface une date pour retirer la semaine.
              Ces dates viennent de ton plan Velocity : change-les ici si le plan bouge.
            </p>
          </div>
          <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-semibold">
              Plan jusqu&apos;à la course
              <input type="checkbox" name="season_enabled" defaultChecked={season.enabled} className="h-6 w-6" />
            </label>
            {([["start", "Début du plan"], ["launch", "Début du lancement (14 jours)"], ["lossUntil", "Dernier jour de perte de poids"], ["race", "Jour de la course"]] as const).map(([k, label]) => (
              <label key={k} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                {label}
                <input type="date" name={`season_${k}`} defaultValue={season[k]} required className={`${input} w-40`} />
              </label>
            ))}
            <p className="mt-1 text-xs text-zinc-500">
              Pendant la perte : un peu moins de féculents les jours faciles, 2 repas libres par semaine dont 1 copieux (1 pendant le lancement).
              Du lendemain de la perte jusqu&apos;à 15 jours après la course : aucun déficit.
            </p>
          </div>
          <label className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
            Rappel quotidien de créatine
            <input type="checkbox" name="creatine_enabled" defaultChecked={creatine.enabled} className="h-6 w-6" />
          </label>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            Dose (g, 3 à 5)
            <input type="number" name="creatine_dose_g" min={3} max={5} step={0.5} defaultValue={creatine.doseG} required className={`${input} w-24`} />
          </label>
          <p className="text-xs text-zinc-500">
            Utile avec la musculation (muscle), pas d&apos;effet démontré sur l&apos;os. Prévoir 1 à 2 kg d&apos;eau sur la balance au début. Ce n&apos;est pas un avis médical.
          </p>
        </Card>

        <Card id="effort">
          <h2 className="font-semibold">Protocole autour de l'effort</h2>
          <label className="mt-2 flex min-h-11 items-center justify-between gap-3 text-sm">
            Shaker post-effort (g de protéines, 30–40)
            <input type="number" name="shaker_protein_g" min={30} max={40} step={1} defaultValue={getSetting(db, "shaker_protein_g")} required className={`${input} w-24`} />
          </label>
          <p className="text-xs text-zinc-500">
            Tampon avant une séance à jeun : 30 g de glucides avant toute séance placée avant le petit-déjeuner (rien avant le vélotaf ni le mouvement du matin).
            Le shaker est une protéine d'effort, en plus de la cible de 160–175 g des plats. Pas de shaker quand un repas suit dans les 2 h.
          </p>
        </Card>

        <Card id="foyer">
          <h2 className="font-semibold">Foyer (quantités des courses)</h2>
          <div className="mt-2 grid grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Adultes
              <input type="number" name="household_adults" min={1} max={6} defaultValue={household.adults} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Enfants
              <input type="number" name="household_children" min={0} max={8} defaultValue={household.children} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Part enfant
              <input type="number" name="household_child_portion" min={0.3} max={1.2} step={0.1} defaultValue={household.childPortion} required className={input} />
            </label>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Viande : autre adulte
              <input type="number" name="household_adult_meat" min={0.3} max={1.2} step={0.05} defaultValue={household.adultMeatPortion} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Viande : enfant
              <input type="number" name="household_child_meat" min={0.2} max={1.2} step={0.05} defaultValue={household.childMeatPortion} required className={input} />
            </label>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            En fraction de ton assiette (environ 170 g de viande crue pour 40 g de protéines) : 1 = la même portion que toi, 0,5 ≈ 85 g crus (65 à 70 g cuits) pour un enfant de 10 ans.
          </p>
          <p className="mt-3 text-sm">Enfants à la maison le midi</p>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {DAYS.map((label, i) => (
              <label key={label} className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl bg-zinc-100 text-sm has-[:checked]:bg-sky-600 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="checkbox" name="children_lunch" value={i + 1} defaultChecked={household.childrenLunchWeekdays.includes(i + 1)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            Part famille des recettes ajustée selon les présents (conjoint d'après sa présence, enfants au dîner et les midis cochés, indépendamment de Bureau / Télétravail).
            Supplément athlète et féculents Lego inchangés.
          </p>
          <Link href="/invites" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">
            👥 Invités (sur une période ou pour un repas)<span aria-hidden className="text-zinc-400">›</span>
          </Link>
          <Link href="/vacances" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">
            🏖 Vacances (jours sans menu, séries en pause)<span aria-hidden className="text-zinc-400">›</span>
          </Link>
          <h3 className="mt-4 font-semibold">Soirs en cuisine</h3>
          <p className="text-xs text-zinc-500">
            Tous les événements minutés de ton agenda comptent. Hors de la commune : un adulte part avant le début et rentre après la fin
            (trajet ajouté, sans repasser par la maison). Dans la commune ou sans lieu : aucun impact.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Commune du domicile
              <input type="text" name="evening_home_town" maxLength={60} defaultValue={evening.homeTown} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Trajet aller ou retour (min)
              <input type="number" name="evening_travel_min" min={0} max={90} step={5} defaultValue={evening.travelMin} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Minimum chaque soir (min)
              <input type="number" name="evening_base_min" min={5} max={60} step={5} defaultValue={evening.baseMin} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Maximum compté (min)
              <input type="number" name="evening_max_min" min={15} max={180} step={5} defaultValue={evening.maxMin} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Retour du bureau (vélotaf ou voiture)
              <input type="time" name="evening_office_home_at" defaultValue={evening.officeHomeAt} required className={input} />
            </label>
          </div>
          <p className="mt-3 text-sm">Soirs sans cuisine (activités des enfants)</p>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {DAYS.map((label, i) => (
              <label key={label} className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl bg-zinc-100 text-sm has-[:checked]:bg-sky-600 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="checkbox" name="evening_no_cook" value={i + 1} defaultChecked={evening.noCookWeekdays.includes(i + 1)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Ces soirs-là, le dîner est un plat du batch ou un reste à réchauffer ; la boîte du lendemain s'assemble après le dîner (minimum du soir).
          </p>
          <label className="mt-3 flex min-h-11 items-start gap-3 text-sm">
            <input type="checkbox" name="midweek_batch" defaultChecked={getSetting(db, "midweek_batch")} className="mt-0.5 h-5 w-5" />
            <span>
              Mini-batch du mercredi soir
              <span className="block text-xs text-zinc-500">
                Seulement les semaines où le batch du dimanche dépasserait ton objectif : les protéines et les légumes des repas de jeudi à
                dimanche sont alors cuits mercredi soir.
              </span>
            </span>
          </label>
        </Card>

        <Card id="cycle">
          <h2 className="font-semibold">Cycle — phase lutéale</h2>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {(
              [
                ["auto", "Auto"],
                ["on", "Forcer actif"],
                ["off", "Forcer inactif"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-zinc-100 text-center text-sm has-[:checked]:bg-violet-600 has-[:checked]:text-white dark:bg-zinc-800">
                <input type="radio" name="luteal_mode" value={value} defaultChecked={luteal.mode === value} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            Aujourd'hui : {luteal.active ? `phase lutéale (${luteal.source === "manuel" ? "forcée" : "intervals.icu"})` : "hors phase lutéale"}.
            {luteal.mode === "on" && forcedAt && <> Retour à Auto le {addDays(forcedAt, 14).split("-").reverse().join("/")}.</>}
            {" "}Auto = phase lue dans intervals.icu (peut manquer avec un stérilet hormonal). Les jours d'entraînement : +10 g de glucides au tampon,
            +5 g au shaker s'il est réglé sous 40 g, sodium 700–1 000 mg/L (350–500 mg par bidon de 500 ml), +500 ml d'eau.
          </p>
        </Card>

        <Card id="conjoint">
          <h2 className="font-semibold">Présence du conjoint (allergie œufs)</h2>
          <p className="text-sm text-zinc-500">
            Petit-déjeuner et collation : toujours seule. Déjeuner un jour de Bureau : seule. Dîner : ensemble, sauf absence dans son agenda.
            Postes reconnus (titre entier) : matin, atelier, après-midi, nuit, formation.
            Bascule 1 tap possible sur chaque repas.
          </p>
          <label className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
            Déjeuner ensemble en télétravail (semaine)
            <input type="checkbox" name="partner_lunch_weekday" defaultChecked={getSetting(db, "partner_lunch_weekday")} className="h-6 w-6" />
          </label>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            Déjeuner ensemble le week-end
            <input type="checkbox" name="partner_lunch_weekend" defaultChecked={getSetting(db, "partner_lunch_weekend")} className="h-6 w-6" />
          </label>
          <label className="mt-2 flex flex-col gap-1 text-sm">
            Mots-clés d'absence dans son agenda (séparés par des virgules)
            <textarea name="partner_absence_keywords" rows={2} defaultValue={getSetting(db, "partner_absence_keywords").join(", ")} className={`${input} py-2`} />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            {partnerSync ? `Dernière synchro de l'agenda : ${partnerSync.ok ? partnerSync.message : `échec — ${partnerSync.message}`}` : "Agenda : coller son lien secret iCal dans « Connexions » ci-dessous."}
          </p>
        </Card>

        {!readOnly && (
          <button type="submit" className="min-h-12 rounded-2xl bg-zinc-900 font-semibold text-white active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-900">
            Enregistrer
          </button>
        )}
      </fieldset>
    </form>
    <Connections status={connectionStatus(db)} unknownChat={pendingChat} garminNote={garminNote} withings={withings} />
    {!readOnly && getEnv().AUTH_MODE === "pin" && <Security sources={pinSources(db, getEnv())} />}
    <form action={logoutAction}>
      <button type="submit" className="min-h-12 w-full rounded-2xl border border-zinc-300 font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
        Se déconnecter
      </button>
    </form>
    </div>
  );
}
