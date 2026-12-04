"use client";

import { useActionState, useMemo, useState } from "react";
import { saveRecipeAction, type RecipeFormState } from "@/app/recettes/actions";
import { APPLIANCES, BASE_TYPES, EGG_STATUS, PROTEINS, SOS_KINDS, STARCHES, STORES, STORE_LABELS, UNITS } from "@/domain/recipe.schema";
import { DAY_COLORS, MEAL_SLOTS } from "@/domain/types";
import { richeProfile } from "@/domain/riche";
import { APPLIANCE_LABEL, BASE_TYPE_LABEL, EGG_LABEL, PROTEIN_LABEL, SLOT_LABEL, SOS_LABEL, STARCH_LABEL } from "./labels";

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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <legend className="px-1 font-semibold">{title}</legend>
      {children}
    </fieldset>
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

export function RecipeForm({ initial, id, bases = [] }: { initial: Draft; id?: number; bases?: readonly BaseOption[] }) {
  const [d, setD] = useState<Draft>({ kind: "plat", base_type: null, base_yield_g: null, ...initial });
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

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="payload" value={JSON.stringify(d)} />
      {id && <input type="hidden" name="id" value={id} />}

      {state?.issues.length ? (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">
          <p className="font-semibold">{state.issues.length} erreur(s) à corriger :</p>
          <ul className="mt-1 list-disc pl-5">
            {state.issues.slice(0, 8).map((i, k) => <li key={k}>{i.path ? `${i.path} : ` : ""}{i.message}</li>)}
          </ul>
        </div>
      ) : null}

      <Section title="Identité">
        <Field label="Titre" error={err("title")}>
          <input className={input} value={d.title} required onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })} />
        </Field>
        <Field label="Identifiant (slug)" error={err("slug")} hint="Clé unique pour l'import JSON">
          <input className={input} value={d.slug} onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value }); }} />
        </Field>
        <div role="group" aria-label="Type de recette" className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Type</span>
          <div className="flex gap-1">
            <button type="button" aria-pressed={!isBase} className={chipCls(!isBase)} onClick={() => setKind("plat")}>Plat</button>
            <button type="button" aria-pressed={isBase} className={chipCls(isBase)} onClick={() => setKind("base")}>Base du batch</button>
          </div>
          <span className="text-xs text-zinc-500">
            {isBase ? "Préparée au batch (protéine cuite nature, légumes, sauce), jamais servie seule : les plats l'utilisent en grammes cuits." : "Servi sur un créneau du menu."}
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
            <Field label="Poids cuit obtenu (g)" error={err("base_yield_g")} hint="Pour les ingrédients listés plus bas">
              <input type="number" inputMode="numeric" className={input} value={d.base_yield_g ?? ""} onChange={(e) => set({ base_yield_g: num(e.target.value) })} />
            </Field>
          </div>
        ) : (
          <>
        <Field label="Créneaux" error={err("slots")}>
          <Chips options={MEAL_SLOTS} value={d.slots} onChange={(v) => set({ slots: v })} label={(o) => SLOT_LABEL[o]} />
        </Field>
        <Field label="Couleurs compatibles" error={err("allowed_colors")}>
          <Chips options={DAY_COLORS} value={d.allowed_colors} onChange={(v) => set({ allowed_colors: v })} label={(o) => o[0]!.toUpperCase() + o.slice(1)} />
        </Field>
        <Toggle label="Boîte bureau (transportable + micro-ondable)" checked={d.office_friendly} onChange={(v) => set({ office_friendly: v })} />
        {err("office_friendly") && <p className="text-xs text-rouge">{err("office_friendly")}</p>}
        <Toggle label="Se mange froid" checked={d.eaten_cold} onChange={(v) => set({ eaten_cold: v })} />
        <Toggle label="Fiche SOS Imprévu" checked={d.is_sos} onChange={(v) => set({ is_sos: v, sos_kind: v ? (d.sos_kind ?? "placard_5min") : null })} />
          </>
        )}
        {!isBase && d.is_sos && (
          <Field label="Type de SOS" error={err("sos_kind")}>
            <select className={input} value={d.sos_kind ?? ""} onChange={(e) => set({ sos_kind: e.target.value })}>
              {SOS_KINDS.map((k) => <option key={k} value={k}>{SOS_LABEL[k]}</option>)}
            </select>
          </Field>
        )}
      </Section>

      <Section title="Protéines & allergie">
        <Field label="Protéine principale (alternance)" error={err("protein_main")}>
          <select className={input} value={d.protein_main} onChange={(e) => set({ protein_main: e.target.value })}>
            {PROTEINS.map((p) => <option key={p} value={p}>{PROTEIN_LABEL[p]}</option>)}
          </select>
        </Field>
        <Field label="Œufs (allergie conjoint)" error={err("egg_status")}>
          <select className={input} value={d.egg_status} onChange={(e) => set({ egg_status: e.target.value })}>
            {EGG_STATUS.map((s) => <option key={s} value={s}>{EGG_LABEL[s]}</option>)}
          </select>
        </Field>
        <Field label="Avant une séance dure (cadre Riché)" error={err("digestion")}>
          <select className={input} value={d.digestion ?? ""} onChange={(e) => set({ digestion: e.target.value || null })}>
            <option value="">Déduite : {autoDigestion.digestion === "douce" ? "digestion douce" : `standard (${autoDigestion.reasons.join(", ")})`}</option>
            <option value="douce">Digestion douce (légumes très cuits, pelés)</option>
            <option value="standard">Standard (pas avant une séance dure)</option>
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          {(["protein_g", "carbs_g", "fat_g"] as const).map((k) => (
            <Field key={k} label={{ protein_g: "Prot. (g)", carbs_g: "Gluc. (g)", fat_g: "Lip. (g)" }[k]} error={err(`macros_athlete.${k}`)}>
              <input type="number" inputMode="decimal" step="0.1" className={input} value={d.macros_athlete[k] ?? ""} onChange={(e) => setIn("macros_athlete", { [k]: num(e.target.value) })} />
            </Field>
          ))}
          <Field label="kcal (option)" error={err("macros_athlete.kcal")}>
            <input type="number" inputMode="decimal" className={input} value={d.macros_athlete.kcal ?? ""} onChange={(e) => setIn("macros_athlete", { kcal: num(e.target.value) ?? undefined })} />
          </Field>
          <Field label="Leucine (g)" error={err("macros_athlete.leucine_g")}>
            <input type="number" inputMode="decimal" step="0.1" className={input} value={d.macros_athlete.leucine_g ?? ""} onChange={(e) => setIn("macros_athlete", { leucine_g: num(e.target.value) ?? undefined })} />
          </Field>
        </div>
        <p className="text-xs text-zinc-500">{isBase ? "Pour 100 g cuits de la base (repère ; les macros d'un plat restent celles de sa fiche)." : "Part athlète, hors féculents Lego (ajoutés selon la couleur du jour)."}</p>
      </Section>

      <Section title="Cuisson & batch-cooking">
        <Field label="Appareil principal" error={err("appliance")}>
          <select className={input} value={d.appliance} onChange={(e) => set({ appliance: e.target.value })}>
            {APPLIANCES.map((a) => <option key={a} value={a}>{APPLIANCE_LABEL[a]}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Four (°C)" error={err("oven_temp_c")}>
            <input type="number" inputMode="numeric" className={input} value={d.oven_temp_c ?? ""} onChange={(e) => set({ oven_temp_c: num(e.target.value) })} />
          </Field>
          <Field label="Actif (min)" error={err("prep_active_min")}>
            <input type="number" inputMode="numeric" className={input} value={d.prep_active_min ?? ""} onChange={(e) => set({ prep_active_min: num(e.target.value) })} />
          </Field>
          <Field label="Autonome (min)" error={err("temps_cuisson_autonome_min")}>
            <input type="number" inputMode="numeric" className={input} value={d.temps_cuisson_autonome_min ?? ""} onChange={(e) => set({ temps_cuisson_autonome_min: num(e.target.value) })} />
          </Field>
        </div>
        {d.extra_tasks.map((t: Draft, i: number) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950">
            <Field label={`Tâche secondaire ${i + 1}`} error={err(`extra_tasks.${i}.label`)}>
              <input className={input} value={t.label} onChange={(e) => setRow("extra_tasks", i, { label: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <select className={input} value={t.appliance} onChange={(e) => setRow("extra_tasks", i, { appliance: e.target.value })} aria-label="Appareil">
                {APPLIANCES.map((a) => <option key={a} value={a}>{APPLIANCE_LABEL[a]}</option>)}
              </select>
              <input type="number" placeholder="°C" aria-label="Four (°C)" className={input} value={t.oven_temp_c ?? ""} onChange={(e) => setRow("extra_tasks", i, { oven_temp_c: num(e.target.value) })} />
              <input type="number" placeholder="Actif (min)" aria-label="Actif (min)" className={input} value={t.prep_active_min ?? ""} onChange={(e) => setRow("extra_tasks", i, { prep_active_min: num(e.target.value) })} />
              <input type="number" placeholder="Autonome (min)" aria-label="Autonome (min)" className={input} value={t.temps_cuisson_autonome_min ?? ""} onChange={(e) => setRow("extra_tasks", i, { temps_cuisson_autonome_min: num(e.target.value) })} />
            </div>
            {err(`extra_tasks.${i}.oven_temp_c`) && <p className="text-xs text-rouge">{err(`extra_tasks.${i}.oven_temp_c`)}</p>}
            <button type="button" className="self-end text-sm text-rouge" onClick={() => set({ extra_tasks: d.extra_tasks.filter((_: unknown, k: number) => k !== i) })}>Retirer</button>
          </div>
        ))}
        {d.extra_tasks.length < 4 && (
          <button type="button" className={chipCls(false)} onClick={() => set({ extra_tasks: [...d.extra_tasks, { label: "", appliance: "monsieur_cuisine", oven_temp_c: null, prep_active_min: 5, temps_cuisson_autonome_min: 20 }] })}>
            + Tâche secondaire (ex. légumes au Varoma)
          </button>
        )}
        {(d.slots.includes("petit_dejeuner") || d.slots.includes("collation")) && (
          <Field label="Maximum par semaine (petit-déj. / collation ; vide = 3)" error={err("weekly_max")}>
            <input type="number" min={1} max={7} className={input} value={d.weekly_max ?? ""} onChange={(e) => set({ weekly_max: e.target.value === "" ? null : Number(e.target.value) })} />
          </Field>
        )}
        {!isBase && (
          <Toggle label="Préparé en batch-cooking (sinon : finition le soir même ou la veille)" checked={d.batch_cooking} onChange={(v) => set({ batch_cooking: v })} />
        )}
        <Field label="Atelier enfants" error={err("kids_task")}>
          <input className={input} value={d.kids_task ?? ""} onChange={(e) => set({ kids_task: e.target.value || null })} />
        </Field>
        {!isBase && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Parts famille" error={err("servings_famille")}>
            <input type="number" className={input} value={d.servings_famille ?? ""} onChange={(e) => set({ servings_famille: num(e.target.value) })} />
          </Field>
          <Field label="Repas athlète / préparation" error={err("yield_athlete_meals")}>
            <input type="number" className={input} value={d.yield_athlete_meals ?? ""} onChange={(e) => set({ yield_athlete_meals: num(e.target.value) })} />
          </Field>
        </div>
        )}
      </Section>

      <Section title="Ingrédients (quantités pour une préparation)">
        {err("ingredients") && <p className="text-xs text-rouge">{err("ingredients")}</p>}
        {d.ingredients.map((ing: Draft, i: number) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950">
            {!isBase && (choices.length > 0 || ing.base) && (
              <select className={input} aria-label="Tiré d'une base du batch" value={ing.base ?? ""}
                onChange={(e) => {
                  const b = choices.find((x) => x.slug === e.target.value);
                  setRow("ingredients", i, b ? { base: b.slug, name: b.title.replace(/\s*\(base\)$/i, ""), unit: "g", pantry: false } : { base: null });
                }}>
                <option value="">Ingrédient à acheter</option>
                {choices.map((b) => <option key={b.slug} value={b.slug}>Base : {b.title}</option>)}
              </select>
            )}
            {err(`ingredients.${i}.base`) && <p className="text-xs text-rouge">{err(`ingredients.${i}.base`)}</p>}
            <input className={input} placeholder="Nom" aria-label="Nom de l'ingrédient" value={ing.name} onChange={(e) => setRow("ingredients", i, { name: e.target.value })} />
            {err(`ingredients.${i}.name`) && <p className="text-xs text-rouge">{err(`ingredients.${i}.name`)}</p>}
            <div className="grid grid-cols-2 gap-2">
              <input type="number" inputMode="decimal" step="any" aria-label={ing.base ? "Grammes cuits" : "Quantité"} placeholder={ing.base ? "g cuits" : ""} className={input} value={ing.quantity ?? ""} onChange={(e) => setRow("ingredients", i, { quantity: num(e.target.value) })} />
              <select className={input} aria-label="Unité" value={ing.unit} disabled={!!ing.base} onChange={(e) => setRow("ingredients", i, { unit: e.target.value })}>
                {UNITS.map((u) => <option key={u} value={u}>{u === "piece" ? "pièce(s)" : u}</option>)}
              </select>
              {!ing.base && (
              <select className={input} aria-label="Enseigne" value={ing.store} onChange={(e) => setRow("ingredients", i, { store: e.target.value })}>
                {STORES.map((s) => <option key={s} value={s}>{STORE_LABELS[s]}</option>)}
              </select>
              )}
              <select className={input} aria-label="Part" value={ing.scope} onChange={(e) => setRow("ingredients", i, { scope: e.target.value })}>
                <option value="famille">Base famille</option>
                <option value="athlete">Part athlète</option>
              </select>
            </div>
            {err(`ingredients.${i}.scope`) && <p className="text-xs text-rouge">{err(`ingredients.${i}.scope`)}</p>}
            {err(`ingredients.${i}.unit`) && <p className="text-xs text-rouge">{err(`ingredients.${i}.unit`)}</p>}
            <div className="flex items-center justify-between">
              {ing.base ? (
                <span className="text-xs text-zinc-500">Grammes cuits, préparés au batch : rien à acheter ici</span>
              ) : (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ing.pantry} onChange={(e) => setRow("ingredients", i, { pantry: e.target.checked })} /> Fond de placard</label>
              )}
              <button type="button" className="text-sm text-rouge" onClick={() => set({ ingredients: d.ingredients.filter((_: unknown, k: number) => k !== i) })}>Retirer</button>
            </div>
          </div>
        ))}
        <button type="button" className={chipCls(false)} onClick={() => set({ ingredients: [...d.ingredients, { name: "", quantity: 100, unit: "g", store: "grand_frais", scope: "famille", pantry: false, base: null }] })}>
          + Ingrédient
        </button>
      </Section>

      {!isBase && (
      <Section title="Assiette Lego">
        <Toggle label="Plat complet (féculent inclus : pizza, burritos, galettes, wraps…)" checked={d.starch_included} onChange={(v) => set({ starch_included: v })} />
        <Field label={d.starch_included ? "Féculents possibles (facultatif)" : "Féculents possibles"} error={err("lego.starch_options")}>
          <Chips options={STARCHES} value={d.lego.starch_options} onChange={(v) => setIn("lego", { starch_options: v })} label={(o) => STARCH_LABEL[o]} />
        </Field>
        <Field label={d.starch_included ? "Consigne de portion (ex. 2 parts de pizza)" : "Instructions Lego"} error={err("lego.instructions")}>
          <input className={input} value={d.lego.instructions} onChange={(e) => setIn("lego", { instructions: e.target.value })} />
        </Field>
        <Toggle label="Contient des crudités" checked={d.crudites} onChange={(v) => set({ crudites: v })} />
        {d.crudites && (
          <Field label="Remplacement légumes cuits (veille de grosse séance)" error={err("cooked_veg_swap")}>
            <input className={input} value={d.cooked_veg_swap ?? ""} onChange={(e) => set({ cooked_veg_swap: e.target.value || null })} />
          </Field>
        )}
      </Section>
      )}

      <Section title="Conservation & Conjoint">
        <Field label="Conservation" error={err("storage")}>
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
              <input type="number" className={input} value={d.storage.keeps_days ?? ""} onChange={(e) => setIn("storage", { keeps_days: num(e.target.value) })} />
            </Field>
            <Field label="Décongélation (h avant)" error={err("storage.thaw_lead_h")}>
              <input type="number" className={input} value={d.storage.thaw_lead_h ?? ""} onChange={(e) => setIn("storage", { thaw_lead_h: num(e.target.value) })} />
            </Field>
          </div>
        )}
        <Field label="Réchauffage (carte Conjoint)" error={err("reheat_steps")}>
          <input className={input} value={d.reheat_steps ?? ""} onChange={(e) => set({ reheat_steps: e.target.value || null })} />
        </Field>
        <Field label="Étapes" error={err("steps_md")}>
          <textarea rows={6} className={`${input} py-2`} value={d.steps_md} onChange={(e) => set({ steps_md: e.target.value })} />
        </Field>
      </Section>

      <button type="submit" disabled={pending} className="sticky bottom-20 min-h-12 rounded-2xl bg-zinc-900 font-semibold text-white shadow-lg active:scale-[0.98] disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900">
        {pending ? "Enregistrement…" : "Enregistrer la recette"}
      </button>
    </form>
  );
}
