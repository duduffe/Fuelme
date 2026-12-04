"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { importValidRecipesAction, previewImportAction, type ImportState, type PreviewState } from "@/app/recettes/actions";
import type { ImportItemStatus } from "@/domain/recipeImport";
import { RECOMMENDED_CATALOG } from "@/domain/recipeImport";
import type { MealSlot } from "@/domain/types";

const MAX_BYTES = 2_000_000;
const SLOT: Record<MealSlot, string> = { petit_dejeuner: "Petit-déj.", dejeuner: "Déjeuner", collation: "Collation", diner: "Dîner" };
const STATUS: Record<ImportItemStatus, { label: string; cls: string }> = {
  nouvelle: { label: "Nouvelle", cls: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200" },
  remplacee: { label: "Remplacée", cls: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" },
  ignoree: { label: "Déjà présente", cls: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
  erreur: { label: "Erreur", cls: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200" },
};

interface Snapshot {
  text: string;
  overwrite: boolean;
}

/**
 * Import de recettes : choisir (ou déposer) le fichier JSON → aperçu vérifié sur le serveur (rien n'est
 * écrit) → import. L'import envoie exactement ce qui a été vérifié : modifier le texte ou l'option
 * « Remplacer » masque l'aperçu jusqu'à une nouvelle vérification.
 */
export function ImportForm() {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  /** Ce qui a été envoyé à la dernière vérification. */
  const [checked, setChecked] = useState<Snapshot | null>(null);
  /** L'import de `checked` a réussi : l'aperçu laisse la place au résultat. */
  const [imported, setImported] = useState<Snapshot | null>(null);
  const [autoCheck, setAutoCheck] = useState(0);
  const [preview, previewAction, previewing] = useActionState<PreviewState, FormData>(previewImportAction, null);
  const [result, importAction, importing] = useActionState<ImportState, FormData>(importValidRecipesAction, null);
  const previewForm = useRef<HTMLFormElement>(null);

  // Vérification automatique une fois le fichier lu ET l'état appliqué (jamais avec l'ancien texte).
  useEffect(() => {
    if (autoCheck > 0) previewForm.current?.requestSubmit();
  }, [autoCheck]);
  useEffect(() => {
    if (result?.ok) setImported(checked);
    // `checked` volontairement hors dépendances : on fige l'instantané au moment où l'import aboutit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const load = async (file: File | undefined) => {
    setReadError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) return setReadError("Fichier trop volumineux (2 Mo max)");
    const content = await file.text();
    setText(content);
    setFileName(file.name);
    setAutoCheck((n) => n + 1);
  };

  const current = checked !== null && checked.text === text && checked.overwrite === overwrite;
  const done = imported !== null && imported === checked;
  const p = current && !done && !previewing && preview?.ok ? preview.preview : null;
  const toImport = p ? p.counts.nouvelle + p.counts.remplacee : 0;

  return (
    <div className="flex flex-col gap-4">
      <form ref={previewForm} action={previewAction} onSubmit={() => setChecked({ text, overwrite })} className="flex flex-col gap-3">
        <label
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void load(e.dataTransfer.files[0]); }}
          className={`flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed p-4 text-center ${dragging ? "border-sky-500 bg-sky-50 dark:bg-sky-950" : "border-zinc-300 dark:border-zinc-700"}`}
        >
          <span className="text-3xl" aria-hidden>📄</span>
          <span className="font-semibold">{fileName ? fileName : "Choisir mon fichier de recettes (.json)"}</span>
          <span className="text-xs text-zinc-500">ou le glisser ici · iPhone : app Fichiers, iCloud Drive…</span>
          <input type="file" accept=".json,application/json,text/plain" className="sr-only" onChange={(e) => void load(e.target.files?.[0])} />
        </label>

        <details className="text-sm" open={pasteOpen} onToggle={(e) => setPasteOpen(e.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer py-2 text-zinc-500">…ou coller le contenu du fichier</summary>
          <textarea value={text} aria-label="Contenu du fichier JSON" onChange={(e) => { setText(e.target.value); setFileName(null); }} rows={10} spellCheck={false}
            placeholder='{ "version": 1, "recipes": [ … ] }  ou  [ … ]'
            className="w-full rounded-xl border border-zinc-300 bg-white p-3 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950" />
        </details>
        {/* Le texte part toujours avec le formulaire, même quand la zone de collage est repliée. */}
        <input type="hidden" name="json" value={text} />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="overwrite" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="h-5 w-5" />
          Remplacer les recettes déjà présentes (même identifiant)
        </label>
        <button type="submit" disabled={previewing || !text.trim()} className="min-h-12 rounded-2xl border border-zinc-300 font-semibold disabled:opacity-50 dark:border-zinc-700">
          {previewing ? "Vérification…" : checked && !current ? "Vérifier à nouveau" : "Vérifier le fichier"}
        </button>
      </form>

      {readError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">{readError}</p>}
      {current && !previewing && preview && !preview.ok && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">{preview.error}</p>}
      {p?.fileError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">{p.fileError}</p>}

      {p && !p.fileError && checked && (
        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="font-semibold">Aperçu — rien n&apos;est encore enregistré</h2>
          <div className="flex flex-wrap gap-2 text-sm">
            {(Object.keys(STATUS) as ImportItemStatus[]).filter((s) => p.counts[s] > 0).map((s) => (
              <span key={s} className={`rounded-full px-3 py-1 ${STATUS[s].cls}`}>{p.counts[s]} {STATUS[s].label.toLowerCase()}{p.counts[s] > 1 ? "s" : ""}</span>
            ))}
          </div>
          <div>
            <p className="text-sm font-medium">Catalogue après import (recettes par repas, hors fiches SOS)</p>
            <ul className="mt-1 grid grid-cols-2 gap-1 text-sm">
              {(Object.keys(SLOT) as MealSlot[]).map((s) => (
                <li key={s} className={p.catalogAfter[s] < RECOMMENDED_CATALOG[s] ? "text-amber-700 dark:text-amber-400" : ""}>
                  {SLOT[s]} : {p.catalogAfter[s]} {p.catalogAfter[s] < RECOMMENDED_CATALOG[s] ? `(conseillé ≥ ${RECOMMENDED_CATALOG[s]})` : "✓"}
                </li>
              ))}
            </ul>
          </div>
          <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
            {p.items.map((i) => (
              <li key={i.index} className="py-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 text-sm font-medium">{i.title}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${STATUS[i.status].cls}`}>{STATUS[i.status].label}</span>
                </div>
                {i.slots.length > 0 && <p className="text-xs text-zinc-500">{i.slots.map((s) => SLOT[s]).join(" · ")}</p>}
                {i.errors.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-rouge">{i.errors.map((e, k) => <li key={k}>{e}</li>)}</ul>
                )}
              </li>
            ))}
          </ul>

          {/* On envoie l'instantané vérifié, jamais l'état courant du formulaire. */}
          <form action={importAction} className="flex flex-col gap-2">
            <input type="hidden" name="json" value={checked.text} />
            {checked.overwrite && <input type="hidden" name="overwrite" value="on" />}
            {p.counts.erreur > 0 && <input type="hidden" name="partial" value="on" />}
            <button type="submit" disabled={importing || toImport === 0}
              className="min-h-12 rounded-2xl bg-zinc-900 font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
              {importing ? "Import…" : toImport === 0 ? "Rien à importer" : p.counts.erreur > 0
                ? `Importer les ${toImport} recette${toImport > 1 ? "s" : ""} valide${toImport > 1 ? "s" : ""} (ignorer ${p.counts.erreur} en erreur)`
                : `Importer ${toImport} recette${toImport > 1 ? "s" : ""}`}
            </button>
            {p.counts.erreur > 0 && <p className="text-xs text-zinc-500">Ou corrige le fichier puis vérifie-le à nouveau pour tout importer d&apos;un coup.</p>}
          </form>
        </section>
      )}

      {current && !done && result && !result.ok && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">
          <p className="font-semibold">{result.parseError ?? "Import refusé : rien n'a été enregistré."}</p>
          <ul className="mt-1 list-disc pl-5">{result.issues.slice(0, 20).map((i, k) => <li key={k}><code>{i.path}</code> : {i.message}</li>)}</ul>
        </div>
      )}
      {done && result?.ok && (
        <div role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
          <p className="font-semibold">
            {result.created.length} recette{result.created.length > 1 ? "s" : ""} ajoutée{result.created.length > 1 ? "s" : ""}
            {result.updated.length > 0 && `, ${result.updated.length} remplacée${result.updated.length > 1 ? "s" : ""}`}
            {result.skipped.length > 0 && `, ${result.skipped.length} déjà présente${result.skipped.length > 1 ? "s" : ""} (inchangée${result.skipped.length > 1 ? "s" : ""})`}.
          </p>
          <p className="mt-1">
            Prochaine étape : <Link href="/menu" className="font-medium underline">Menu → « Régénérer tout le menu »</Link> pour en profiter.
          </p>
        </div>
      )}
    </div>
  );
}
