"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { saveRecipeAction, type RecipeFormState } from "@/app/recettes/actions";
import { APPLIANCES, BASE_TYPES, EGG_STATUS, eggTermInRecipe, OVEN_APPLIANCES, PROTEINS, SOS_KINDS, STARCHES, STORES, STORE_LABELS, UNITS } from "@/domain/recipe.schema";
import { readablePath } from "@/domain/recipeImport";
import { quickRecipe, type KnownIngredients, type QuickRecipeGuess } from "@/domain/quickRecipe";
import { DAY_COLORS, MEAL_SLOTS } from "@/domain/types";
import { richeProfile } from "@/domain/riche";
import { APPLIANCE_LABEL, applianceWithTemp, BASE_TYPE_LABEL, EGG_LABEL, PROTEIN_LABEL, SLOT_LABEL, SOS_LABEL, STARCH_LABEL } from "./labels";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Record<string, any>;

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950";
const chipCls = (on: boolean) =>
  `min-h-10 rounded-full px-3 text-sm ${on ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"}`;

const slugify = (s: string) =>
  s.toLowerCase().replace(/œ/g, "oe").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

const num = (v: string) => (v.trim() === "" ? null : Number(v));

function Field({ label, error, children, hint }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && !error && <span className="text-xs text-zinc-500">{hint}</span>}
      {error && <span className="text-xs text-rouge">{error}</span>}
    </label>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <legend className="px-1 font-semibold">{title}</legend>
      {hint && <p className="-mt-2 text-xs text-zinc-500">{hint}</p>}
      {children}
    </fieldset>
  );
}

/** Section repliée par défaut ; ouverte d'office quand elle contient une erreur. */
function Fold({ title, summary, open, children }: { title: string; summary?: string; open: boolean; children: React.ReactNode }) {
  return (
    <details open={open || undefined} className="group rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 font-semibold">
        <span>
          {title}
          {summary && <span className="block text-xs font-normal text-zinc-500">{summary}</span>}
        </span>
        <span aria-hidden className="text-zinc-400 transition group-open:rotate-90">›</span>
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

function Chips<T extends string>({ options, value, onChange, label }: { options: readonly T[]; value: T[]; onChange: (v: T[]) => void; label: (o: T) => string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button type="button" key={o} aria-pressed={value.includes(o)} className={chipCls(value.includes(o))}
          onClick={() => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o])}>
          {label(o)}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
      {label}
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 accent-zinc-900" />
    </label>
  );
}

export interface BaseOption {
  slug: string;
  title: string;
}

const fmtDraftDate = (ms: number) =>
  new Date(ms).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Saisie rapide : ingrédients et étapes en texte libre, la fiche est remplie par des règles fixes puis relue. */
function QuickFill({ known, startOpen, onFill }: { known: KnownIngredients; startOpen: boolean; onFill: (g: QuickRecipeGuess, steps: string) => void }) {
  const [ingredients, setIngredients] = useState("");
  const [steps, setSteps] = useState("");
  const [done, setDone] = useState<QuickRecipeGuess | null>(null);
  const [open, setOpen] = useState(startOpen);
  const c = done?.cooking;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-2xl border-2 border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 font-semibold">
        <span>
          ⚡ Saisie rapide
          <span className="block text-xs font-normal text-zinc-600 dark:text-zinc-400">Tape ou colle la recette : la fiche se remplit toute seule, tu vérifies.</span>
        </span>
        <span aria-hidden className="text-zinc-400">{open ? "▾" : "›"}</span>
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">
        <Field label="Ingrédients, un par ligne" hint="Quantités pour toute la famille. Sel et épices : sans quantité.">
          <textarea rows={6} className={`${input} py-2`} placeholder={"600 g de filets de poulet\n2 courgettes\n1 c. à soupe d'huile d'olive\nsel, poivre"} value={ingredients} onChange={(e) => setIngredients(e.target.value)} />
        </Field>
        <Field label="Étapes, une par ligne" hint="Avec les durées et l'appareil : « Four 200 °C, 25 min ».">
          <textarea rows={5} className={`${input} py-2`} placeholder={"Couper les courgettes.\nFour 200 °C, 25 min.\nServir avec le riz."} value={steps} onChange={(e) => setSteps(e.target.value)} />
        </Field>
        <button type="button" disabled={!ingredients.trim() && !steps.trim()}
          className="min-h-12 rounded-2xl bg-sky-700 font-semibold text-white active:scale-[0.98] disabled:opacity-50"
          onClick={() => { const g = quickRecipe(ingredients, steps, known); setDone(g); onFill(g, steps); }}>
          Remplir la fiche
        </button>
        {done && (
          <div role="status" className="rounded-xl bg-white p-3 text-sm dark:bg-zinc-900">
            <p className="font-semibold">Fiche remplie, à vérifier ci-dessous :</p>
            <ul className="mt-1 list-disc pl-5">
              <li>{done.ingredients.length} ingrédient{done.ingredients.length > 1 ? "s" : ""}, magasin choisi d'après tes habitudes</li>
              {c && <li>{applianceWithTemp(c.appliance, c.oven_temp_c)} · je m'en occupe {c.prep_active_min} min{c.temps_cuisson_autonome_min ? ` · cuit tout seul ${c.temps_cuisson_autonome_min} min` : ""}</li>}
              {done.protein_main && <li>Protéine principale : {PROTEIN_LABEL[done.protein_main]}</li>}
            </ul>
            {done.unsure.length > 0 && <p className="mt-2 text-amber-800 dark:text-amber-300">Quantité à préciser : {done.unsure.join(", ")}.</p>}
            <p className="mt-2 text-zinc-600 dark:text-zinc-400">Il reste à donner le titre et les protéines, glucides et lipides de ta part.</p>
          </div>
        )}
      </div>
    </details>
  );
}

export function RecipeForm({ initial, id, bases = [], known }: { initial: Draft; id?: number; bases?: readonly BaseOption[]; known?: KnownIngredients }) {
  const [d, setD] = useState<Draft>({ kind: "plat", base_type: null, base_yield_g: null, ...initial });
  // Brouillon gardé sur l'appareil (jamais appliqué sans accord) : effacé à l'enregistrement.
  const draftKey = `fuelme:recette:${id ?? "nouvelle"}`;
  const firstDraft = useRef(d);
  const [saved, setSaved] = useState<{ at: number; d: Draft } | null>(null);
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(draftKey) ?? "null");
      if (raw && typeof raw.at === "number" && raw.d && Array.isArray(raw.d.ingredients) && raw.d.macros_athlete && raw.d.lego) setSaved(raw);
    } catch { /* stockage indisponible ou brouillon illisible */ }
  }, [draftKey]);
  const dropDraft = () => {
    setSaved(null);
    try { localStorage.removeItem(draftKey); } catch { /* rien */ }
  };
  const isBase = d.kind === "base";
  const choices = bases.filter((b) => b.slug !== d.slug);
  const setKind = (kind: "plat" | "base") =>
    set(
      kind === "base"
        ? { kind, slots: [], is_sos: false, sos_kind: null, office_friendly: false, starch_included: false, batch_cooking: true,
            base_type: d.base_type ?? "proteine", base_yield_g: d.base_yield_g ?? 800,
            lego: { starch_options: [], instructions: "" }, storage: d.storage ?? { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 },
            ingredients: d.ingredients.map((i: Draft) => ({ ...i, base: null })) }
        : { kind, slots: d.slots.length ? d.slots : ["diner"], base_type: null, base_yield_g: null,
            lego: d.lego.starch_options.length ? d.lego : { ...d.lego, starch_options: ["riz_basmati"] } },
    );
  const [slugTouched, setSlugTouched] = useState(Boolean(id));
  const [state, action, pending] = useActionState<RecipeFormState, FormData>(saveRecipeAction, null);
  const errors = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of state?.issues ?? []) if (!m.has(i.path)) m.set(i.path, i.message);
    return m;
  }, [state]);
  const err = (path: string) => errors.get(path);
  const set = (patch: Draft) => setD((x) => ({ ...x, ...patch }));
  // Profil Riché déduit (sans le choix de la fiche) : affiché comme valeur par défaut.
  const autoDigestion = richeProfile({ slug: d.slug ?? "", title: d.title ?? "", protein_main: d.protein_main, appliance: d.appliance, extra_tasks: d.extra_tasks, ingredients: d.ingredients ?? [] });
  const setIn = (key: string, patch: Draft) => setD((x) => ({ ...x, [key]: { ...(x[key] ?? {}), ...patch } }));
  const setRow = (key: "ingredients" | "extra_tasks", i: number, patch: Draft) =>
    setD((x) => ({ ...x, [key]: x[key].map((r: Draft, k: number) => (k === i ? { ...r, ...patch } : r)) }));

  // Œufs détectés en direct : la fiche passe en « Sans conjoint » (jamais l'inverse automatiquement).
  const eggTerm = eggTermInRecipe(d);
  useEffect(() => {
    if (eggTerm && d.egg_status !== "athlete_seule") set({ egg_status: "athlete_seule" });
  }, [eggTerm, d.egg_status]);
  useEffect(() => {
    if (d === firstDraft.current) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ at: Date.now(), d })); } catch { /* rien */ }
  }, [d, state, draftKey]);
  const errorBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state?.issues.length) errorBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [state]);
  const hasErr = (...prefixes: string[]) => [...errors.keys()].some((k) => prefixes.some((p) => k === p || k.startsWith(`${p}.`)));
  const isOven = OVEN_APPLIANCES.includes(d.appliance) || d.oven_temp_c != null;
  const lastStore = (d.ingredients.findLast?.((i: Draft) => !i.base)?.store as string | undefined) ?? "grand_frais";

  return (
    <form action={action} className="flex flex-col gap-4" onSubmit={() => { try { localStorage.removeItem(draftKey); } catch { /* rien */ } }}>
      <input type="hidden" name="payload" value={JSON.stringify(d)} />
      {id && <input type="hidden" name="id" value={id} />}

      {saved && (
        <div role="status" className="flex flex-col gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
          <p>Brouillon non enregistré du {fmtDraftDate(saved.at)}{saved.d.title ? ` : « ${saved.d.title} »` : ""}.</p>
          <div className="flex gap-2">
            <button type="button" className={chipCls(true)} onClick={() => { setD(saved.d); setSlugTouched(true); setSaved(null); }}>Reprendre</button>
            <button type="button" className={chipCls(false)} onClick={dropDraft}>Effacer</button>
          </div>
        </div>
      )}

      {!id && (
        <QuickFill known={known ?? {}} startOpen={!d.title && !d.steps_md}
          onFill={(g, steps) => {
            setSaved(null);
            set({
              ...(g.ingredients.length ? { ingredients: g.ingredients.map((i) => ({ ...i, scope: "famille", base: null })) } : {}),
              ...(steps.trim() ? { steps_md: steps.trim() } : {}),
              ...(g.protein_main ? { protein_main: g.protein_main } : {}),
              ...(g.cooking ?? {}),
            });
          }} />
      )}

      <Section title="La recette">
        <Field label="Titre" error={err("title")}>
          <input className={input} value={d.title} required placeholder="Ex. Poulet rôti aux carottes" onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })} />
        </Field>
        <div role="group" aria-label="Type de recette" className="flex flex-col gap-1 text-sm">
          <div className="flex gap-1">
            <button type="button" aria-pressed={!isBase} className={chipCls(!isBase)} onClick={() => setKind("plat")}>Un plat</button>
            <button type="button" aria-pressed={isBase} className={chipCls(isBase)} onClick={() => setKind("base")}>Une base du batch</button>
          </div>
          <span className="text-xs text-zinc-500">
            {isBase ? "Préparée le dimanche (protéine cuite nature, légumes, sauce), jamais servie seule : les plats l'utilisent en grammes cuits." : "Un plat servi à un repas du menu."}
          </span>
          {err("kind") && <span className="text-xs text-rouge">{err("kind")}</span>}
        </div>
        {isBase ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Type de base" error={err("base_type")}>
              <select className={input} value={d.base_type ?? "proteine"} onChange={(e) => set({ base_type: e.target.value })}>
                {BASE_TYPES.map((t) => <option key={t} value={t}>{BASE_TYPE_LABEL[t]}</option>)}
              </select>
            </Field>
            <Field label="Poids cuit obtenu (g)" error={err("base_yield_g")} hint="Avec les ingrédients ci-dessous">
              <input type="number" inputMode="numeric" className={input} value={d.base_yield_g ?? ""} onChange={(e) => set({ base_yield_g: num(e.target.value) })} />
            </Field>
          </div>
        ) : (
          <Field label="À quels repas ?" error={err("slots")}>
            <Chips options={MEAL_SLOTS} value={d.slots} onChange={(v) => set({ slots: v })} label={(o) => SLOT_LABEL[o]} />
          </Field>
        )}
      </Section>

      <Section title="Ingrédients" hint={isBase ? "Pour une fournée." : "Pour une préparation : toute la famille, plus mes boîtes si la recette en fait."}>
        {err("ingredients") && <p className="text-xs text-rouge">{err("ingredients")}</p>}
        {d.ingredients.map((ing: Draft, i: number) => {
          const rowErr = (k: string) => err(`ingredients.${i}.${k}`);
          const detailErr = !!(rowErr("base") || rowErr("scope") || rowErr("store"));
          const summary = ing.base
            ? `Base du batch : ${choices.find((b) => b.slug === ing.base)?.title ?? ing.base} (g cuits)`
            : [STORE_LABELS[ing.store as keyof typeof STORE_LABELS] ?? ing.store, ing.scope === "athlete" ? "supplément pour moi" : "toute la famille", ing.pantry ? "déjà au placard" : null].filter(Boolean).join(" · ");
          return (
            <div key={i} className="flex flex-col gap-1 rounded-xl bg-zinc-50 p-2 dark:bg-zinc-950">
              <div className="grid grid-cols-[1fr_2.75rem] items-center gap-1">
                {ing.base ? (
                  <select className={`${input} px-2`} aria-label="Base du batch" value={ing.base}
                    onChange={(e) => {
                      const b = choices.find((x) => x.slug === e.target.value);
                      setRow("ingredients", i, b ? { base: b.slug, name: b.title.replace(/\s*\(base\)$/i, ""), unit: "g", pantry: false } : { base: null });
                    }}>
                    {!choices.some((b) => b.slug === ing.base) && <option value={ing.base}>{ing.base}</option>}
                    {choices.map((b) => <option key={b.slug} value={b.slug}>🥡 {b.title}</option>)}
                    <option value="">À acheter (pas une base)</option>
                  </select>
                ) : (
                  <input className={`${input} px-2`} placeholder="Ingrédient (ex. carottes)" aria-label="Nom de l'ingrédient" value={ing.name} onChange={(e) => setRow("ingredients", i, { name: e.target.value })} />
                )}
                <button type="button" aria-label={`Retirer ${ing.name || "l'ingrédient"}`} className="min-h-11 text-xl text-rouge" onClick={() => set({ ingredients: d.ingredients.filter((_: unknown, k: number) => k !== i) })}>×</button>
              </div>
              <div className="grid grid-cols-[6rem_7rem] gap-1">
                <input type="number" inputMode="decimal" step="any" aria-label={ing.base ? "Grammes cuits" : "Quantité"} placeholder={ing.base ? "g cuits" : "Quantité"} className={`${input} px-2`} value={ing.quantity ?? ""} onChange={(e) => setRow("ingredients", i, { quantity: num(e.target.value) })} />
                <select className={`${input} px-1`} aria-label="Unité" value={ing.unit} disabled={!!ing.base} onChange={(e) => setRow("ingredients", i, { unit: e.target.value })}>
                  {UNITS.map((u) => <option key={u} value={u}>{u === "piece" ? "pièce(s)" : u}</option>)}
                </select>
              </div>
              {(["name", "quantity", "unit"] as const).map((k) => rowErr(k) && <p key={k} className="text-xs text-rouge">{rowErr(k)}</p>)}
              <details open={detailErr || undefined}>
                <summary className="flex min-h-9 cursor-pointer items-center text-xs text-zinc-500">{summary} · modifier</summary>
                <div className="mt-1 flex flex-col gap-2">
                  {!isBase && choices.length > 0 && !ing.base && (
                    <select className={input} aria-label="Acheté ou pris sur une base du batch" value={ing.base ?? ""}
                      onChange={(e) => {
                        const b = choices.find((x) => x.slug === e.target.value);
                        setRow("ingredients", i, b ? { base: b.slug, name: b.title.replace(/\s*\(base\)$/i, ""), unit: "g", pantry: false } : { base: null });
                      }}>
                      <option value="">À acheter</option>
                      {choices.map((b) => <option key={b.slug} value={b.slug}>Pris sur la base : {b.title}</option>)}
                    </select>
                  )}
                  {rowErr("base") && <p className="text-xs text-rouge">{rowErr("base")}</p>}
                  {!ing.base && (
                    <select className={input} aria-label="Magasin" value={ing.store} onChange={(e) => setRow("ingredients", i, { store: e.target.value })}>
                      {STORES.map((s) => <option key={s} value={s}>Acheté chez {STORE_LABELS[s]}</option>)}
                    </select>
                  )}
                  <select className={input} aria-label="Pour qui" value={ing.scope} onChange={(e) => setRow("ingredients", i, { scope: e.target.value })}>
                    <option value="famille">Pour toute la famille</option>
                    <option value="athlete">Supplément pour moi seule</option>
                  </select>
                  {rowErr("scope") && <p className="text-xs text-rouge">{rowErr("scope")}</p>}
                  {!ing.base && (
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" className="h-5 w-5" checked={ing.pantry} onChange={(e) => setRow("ingredients", i, { pantry: e.target.checked })} />
                      Toujours au placard (pas sur la liste de courses)
                    </label>
                  )}
                </div>
              </details>
            </div>
          );
        })}
        <button type="button" className={chipCls(false)} onClick={() => set({ ingredients: [...d.ingredients, { name: "", quantity: null, unit: "g", store: lastStore, scope: "famille", pantry: false, base: null }] })}>
          + Ingrédient
        </button>
        {!isBase && choices.length > 0 && (
          <button type="button" className={chipCls(false)}
            onClick={() => { const b = choices[0]!; set({ ingredients: [...d.ingredients, { name: b.title.replace(/\s*\(base\)$/i, ""), quantity: null, unit: "g", store: lastStore, scope: "famille", pantry: false, base: b.slug }] }); }}>
            🥡 Utiliser une base du batch
          </button>
        )}
        {!isBase && choices.length > 0 && <p className="text-xs text-zinc-500">Une base = déjà cuite le dimanche (poulet nature, légumes, sauce) : indique les grammes cuits, rien à racheter.</p>}
      </Section>

      <Section title="Étapes">
        <Field label="Comment la faire" error={err("steps_md")} hint="Une étape par ligne, avec les durées et températures (« Four 180 °C, 35 min »).">
          <textarea rows={6} className={`${input} py-2`} placeholder={"1. Couper les légumes.\n2. Enfourner 35 min à 180 °C.\n3. Servir avec le riz."} value={d.steps_md} onChange={(e) => set({ steps_md: e.target.value })} />
        </Field>
      </Section>

      <Section title="Temps et appareil">
        <Field label="Appareil principal" error={err("appliance")}>
          <select className={input} value={d.appliance} onChange={(e) => set({ appliance: e.target.value })}>
            {APPLIANCES.map((a) => <option key={a} value={a}>{APPLIANCE_LABEL[a]}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Je m'en occupe (min)" error={err("prep_active_min")} hint="Éplucher, couper, surveiller">
            <input type="number" inputMode="numeric" className={input} value={d.prep_active_min ?? ""} onChange={(e) => set({ prep_active_min: num(e.target.value) })} />
          </Field>
          <Field label="Cuit tout seul (min)" error={err("temps_cuisson_autonome_min")} hint="Four, cocotte… sans surveiller">
            <input type="number" inputMode="numeric" className={input} value={d.temps_cuisson_autonome_min ?? ""} onChange={(e) => set({ temps_cuisson_autonome_min: num(e.target.value) })} />
          </Field>
        </div>
        {isOven && (
          <Field label="Température du four (°C)" error={err("oven_temp_c")}>
            <input type="number" inputMode="numeric" className={input} value={d.oven_temp_c ?? ""} onChange={(e) => set({ oven_temp_c: num(e.target.value) })} />
          </Field>
        )}
        {!isBase && (
          <Toggle label="Cuisinée le dimanche au batch (sinon : le soir même ou la veille)" checked={d.batch_cooking} onChange={(v) => set({ batch_cooking: v })} />
        )}
      </Section>

      <Section title="Nutrition et allergie" hint={isBase ? "Pour 100 g cuits (repère ; les macros d'un plat restent celles de sa fiche)." : "Ma part, sans le féculent servi à côté (ajouté selon la couleur du jour)."}>
        <div className="grid grid-cols-3 gap-2">
          {(["protein_g", "carbs_g", "fat_g"] as const).map((k) => (
            <Field key={k} label={{ protein_g: "Protéines (g)", carbs_g: "Glucides (g)", fat_g: "Lipides (g)" }[k]} error={err(`macros_athlete.${k}`)}>
              <input type="number" inputMode="decimal" step="0.1" className={input} value={d.macros_athlete[k] ?? ""} onChange={(e) => setIn("macros_athlete", { [k]: num(e.target.value) })} />
            </Field>
          ))}
        </div>
        <Field label="Protéine principale" error={err("protein_main")} hint="Pour alterner les viandes dans la semaine">
          <select className={input} value={d.protein_main} onChange={(e) => set({ protein_main: e.target.value })}>
            {PROTEINS.map((p) => <option key={p} value={p}>{PROTEIN_LABEL[p]}</option>)}
          </select>
        </Field>
        <Field label="Œufs (allergie de ton conjoint)" error={err("egg_status")}>
          <select className={input} value={d.egg_status} onChange={(e) => set({ egg_status: e.target.value })}>
            {EGG_STATUS.map((s) => <option key={s} value={s} disabled={!!eggTerm && s !== "athlete_seule"}>{EGG_LABEL[s]}</option>)}
          </select>
        </Field>
        {eggTerm && <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">🥚 Contient « {eggTerm} » : jamais servie à ton conjoint.</p>}
      </Section>

      {!isBase && (
        <Fold title="Quand la servir" summary="Couleurs du jour, boîte bureau, parts" open={hasErr("allowed_colors", "office_friendly", "sos_kind", "weekly_max", "servings_famille", "yield_athlete_meals")}>
          <Field label="Jours où elle convient" error={err("allowed_colors")} hint="Vert = repos ou séance légère, Rouge = grosse séance">
            <Chips options={DAY_COLORS} value={d.allowed_colors} onChange={(v) => set({ allowed_colors: v })} label={(o) => o[0]!.toUpperCase() + o.slice(1)} />
          </Field>
          <Toggle label="Peut partir en boîte au bureau (se transporte, passe au micro-ondes)" checked={d.office_friendly} onChange={(v) => set({ office_friendly: v })} />
          {err("office_friendly") && <p className="text-xs text-rouge">{err("office_friendly")}</p>}
          <Toggle label="Se mange froid" checked={d.eaten_cold} onChange={(v) => set({ eaten_cold: v })} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Parts pour la famille" error={err("servings_famille")}>
              <input type="number" inputMode="numeric" className={input} value={d.servings_famille ?? ""} onChange={(e) => set({ servings_famille: num(e.target.value) })} />
            </Field>
            <Field label="Mes repas par préparation" error={err("yield_athlete_meals")} hint="1 = le repas seul ; 3 = + 2 boîtes">
              <input type="number" inputMode="numeric" className={input} value={d.yield_athlete_meals ?? ""} onChange={(e) => set({ yield_athlete_meals: num(e.target.value) })} />
            </Field>
          </div>
          {(d.slots.includes("petit_dejeuner") || d.slots.includes("collation")) && (
            <Field label="Au plus combien de fois par semaine (vide = 3)" error={err("weekly_max")}>
              <input type="number" min={1} max={7} className={input} value={d.weekly_max ?? ""} onChange={(e) => set({ weekly_max: e.target.value === "" ? null : Number(e.target.value) })} />
            </Field>
          )}
          <Toggle label="Fiche SOS (repas de secours)" checked={d.is_sos} onChange={(v) => set({ is_sos: v, sos_kind: v ? (d.sos_kind ?? "placard_5min") : null })} />
          {d.is_sos && (
            <Field label="Type de SOS" error={err("sos_kind")}>
              <select className={input} value={d.sos_kind ?? ""} onChange={(e) => set({ sos_kind: e.target.value })}>
                {SOS_KINDS.map((k) => <option key={k} value={k}>{SOS_LABEL[k]}</option>)}
              </select>
            </Field>
          )}
        </Fold>
      )}

      {!isBase && (
        <Fold title="Féculent servi à côté" summary={d.starch_included ? "Plat complet" : d.lego.starch_options.map((o: keyof typeof STARCH_LABEL) => STARCH_LABEL[o]).join(", ") || "À choisir"} open={hasErr("lego", "starch_included", "crudites", "cooked_veg_swap")}>
          <Toggle label="Plat complet (féculent déjà dedans : pizza, wraps, galettes…)" checked={d.starch_included} onChange={(v) => set({ starch_included: v })} />
          <Field label={d.starch_included ? "Féculents possibles (facultatif)" : "Féculents possibles"} error={err("lego.starch_options")}>
            <Chips options={STARCHES} value={d.lego.starch_options} onChange={(v) => setIn("lego", { starch_options: v })} label={(o) => STARCH_LABEL[o]} />
          </Field>
          <Field label={d.starch_included ? "Portion (ex. 2 parts de pizza)" : "Comment servir le féculent (facultatif)"} error={err("lego.instructions")}>
            <input className={input} value={d.lego.instructions} onChange={(e) => setIn("lego", { instructions: e.target.value })} />
          </Field>
          <Toggle label="Contient des crudités" checked={d.crudites} onChange={(v) => set({ crudites: v })} />
          {d.crudites && (
            <Field label="Légumes cuits à la place (veille de grosse séance)" error={err("cooked_veg_swap")}>
              <input className={input} value={d.cooked_veg_swap ?? ""} onChange={(e) => set({ cooked_veg_swap: e.target.value || null })} />
            </Field>
          )}
        </Fold>
      )}

      <Fold title="Conservation et réchauffage" summary={d.storage ? `${{ frigo: "Frigo", sous_vide: "Sous vide", congelateur: "Congélateur" }[d.storage.mode as string] ?? ""} · ${d.storage.keeps_days ?? "?"} j` : "Non renseignée"} open={hasErr("storage", "reheat_steps")}>
        <Field label="Où la garder" error={err("storage")}>
          <select className={input} value={d.storage?.mode ?? ""} onChange={(e) => set({ storage: e.target.value ? { keeps_days: 3, thaw_lead_h: 0, ...(d.storage ?? {}), mode: e.target.value } : null })}>
            <option value="">Non renseignée</option>
            <option value="frigo">Frigo</option>
            <option value="sous_vide">Sous vide</option>
            <option value="congelateur">Congélateur</option>
          </select>
        </Field>
        {d.storage && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Se garde (jours)" error={err("storage.keeps_days")}>
              <input type="number" inputMode="numeric" className={input} value={d.storage.keeps_days ?? ""} onChange={(e) => setIn("storage", { keeps_days: num(e.target.value) })} />
            </Field>
            <Field label="À sortir du congélateur (h avant)" error={err("storage.thaw_lead_h")}>
              <input type="number" inputMode="numeric" className={input} value={d.storage.thaw_lead_h ?? ""} onChange={(e) => setIn("storage", { thaw_lead_h: num(e.target.value) })} />
            </Field>
          </div>
        )}
        <Field label="Comment la réchauffer" error={err("reheat_steps")} hint="Affiché aussi à ton conjoint">
          <input className={input} value={d.reheat_steps ?? ""} placeholder="Ex. 2 min 30 au micro-ondes, couvert" onChange={(e) => set({ reheat_steps: e.target.value || null })} />
        </Field>
      </Fold>

      <Fold title="Avancé" summary="Identifiant, digestion, cuissons en plus, atelier enfants" open={hasErr("slug", "digestion", "extra_tasks", "kids_task", "macros_athlete.kcal", "macros_athlete.leucine_g")}>
        <Field label="Identifiant (pour l'import / export)" error={err("slug")} hint="Créé à partir du titre">
          <input className={input} value={d.slug} onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value }); }} />
        </Field>
        <Field label="Avant une séance dure" error={err("digestion")}>
          <select className={input} value={d.digestion ?? ""} onChange={(e) => set({ digestion: e.target.value || null })}>
            <option value="">Automatique : {autoDigestion.digestion === "douce" ? "digestion douce" : `standard (${autoDigestion.reasons.join(", ")})`}</option>
            <option value="douce">Digestion douce (légumes très cuits, pelés)</option>
            <option value="standard">Standard (pas avant une séance dure)</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="kcal (facultatif)" error={err("macros_athlete.kcal")}>
            <input type="number" inputMode="decimal" className={input} value={d.macros_athlete.kcal ?? ""} onChange={(e) => setIn("macros_athlete", { kcal: num(e.target.value) ?? undefined })} />
          </Field>
          <Field label="Leucine (g, facultatif)" error={err("macros_athlete.leucine_g")}>
            <input type="number" inputMode="decimal" step="0.1" className={input} value={d.macros_athlete.leucine_g ?? ""} onChange={(e) => setIn("macros_athlete", { leucine_g: num(e.target.value) ?? undefined })} />
          </Field>
        </div>
        <p className="text-sm font-medium">Cuissons en plus pendant le batch</p>
        <p className="-mt-2 text-xs text-zinc-500">Ex. légumes au Varoma pendant que le plat mijote : le batch les planifie.</p>
        {d.extra_tasks.map((t: Draft, i: number) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950">
            <Field label={`Cuisson ${i + 1}`} error={err(`extra_tasks.${i}.label`)}>
              <input className={input} value={t.label} onChange={(e) => setRow("extra_tasks", i, { label: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <select className={input} value={t.appliance} onChange={(e) => setRow("extra_tasks", i, { appliance: e.target.value })} aria-label="Appareil">
                {APPLIANCES.map((a) => <option key={a} value={a}>{APPLIANCE_LABEL[a]}</option>)}
              </select>
              <input type="number" inputMode="numeric" placeholder="Four °C" aria-label="Four (°C)" className={input} value={t.oven_temp_c ?? ""} onChange={(e) => setRow("extra_tasks", i, { oven_temp_c: num(e.target.value) })} />
              <input type="number" inputMode="numeric" placeholder="Je m'en occupe (min)" aria-label="Je m'en occupe (min)" className={input} value={t.prep_active_min ?? ""} onChange={(e) => setRow("extra_tasks", i, { prep_active_min: num(e.target.value) })} />
              <input type="number" inputMode="numeric" placeholder="Cuit tout seul (min)" aria-label="Cuit tout seul (min)" className={input} value={t.temps_cuisson_autonome_min ?? ""} onChange={(e) => setRow("extra_tasks", i, { temps_cuisson_autonome_min: num(e.target.value) })} />
            </div>
            {err(`extra_tasks.${i}.oven_temp_c`) && <p className="text-xs text-rouge">{err(`extra_tasks.${i}.oven_temp_c`)}</p>}
            <button type="button" className="min-h-11 self-end text-sm text-rouge" onClick={() => set({ extra_tasks: d.extra_tasks.filter((_: unknown, k: number) => k !== i) })}>Retirer</button>
          </div>
        ))}
        {d.extra_tasks.length < 4 && (
          <button type="button" className={chipCls(false)} onClick={() => set({ extra_tasks: [...d.extra_tasks, { label: "", appliance: "monsieur_cuisine", oven_temp_c: null, prep_active_min: 5, temps_cuisson_autonome_min: 20 }] })}>
            + Cuisson en plus
          </button>
        )}
        <Field label="Atelier enfants (facultatif)" error={err("kids_task")}>
          <input className={input} value={d.kids_task ?? ""} onChange={(e) => set({ kids_task: e.target.value || null })} />
        </Field>
      </Fold>

      {state?.issues.length ? (
        <div ref={errorBox} role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">
          <p className="font-semibold">{state.issues.length === 1 ? "Une chose à corriger" : `${state.issues.length} choses à corriger`} (sections ouvertes ci-dessus) :</p>
          <ul className="mt-1 list-disc pl-5">
            {state.issues.slice(0, 8).map((i, k) => <li key={k}>{i.path ? `${readablePath(i.path)} : ` : ""}{i.message}</li>)}
          </ul>
        </div>
      ) : null}

      <button type="submit" disabled={pending} className="sticky bottom-20 min-h-12 rounded-2xl bg-zinc-900 font-semibold text-white shadow-lg active:scale-[0.98] disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900">
        {pending ? "Enregistrement…" : "Enregistrer la recette"}
      </button>
    </form>
  );
}
