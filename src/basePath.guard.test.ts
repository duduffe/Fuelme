import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Garde de l'hébergement sous un sous-chemin (`FUELME_BASE_PATH`, voir `src/basePath.ts`).
 * Next ne préfixe pas seul une balise `<a>` ni les adresses d'icône / de manifeste : sous un sous-chemin,
 * elles mèneraient hors de l'application. Ce test refuse ces adresses brutes dans `src/`.
 */
const FIX_LINK = "lien interne en <a> : utiliser <Link href=\"/…\"> (import Link from \"next/link\"), que Next préfixe seul ; pour un téléchargement d'API, garder <a> avec href={withBase(\"/api/…\")} (import { withBase } from \"@/basePath\")";
const FIX_ASSET = "adresse absolue d'icône ou de manifeste : l'écrire withBase(\"/…\") (import { withBase } from \"@/basePath\")";

export interface RawUrl { line: number; kind: "lien" | "ressource"; excerpt: string }

/** Adresses absolues du site écrites en dur, que Next ne préfixe pas (lignes comptées depuis 1). */
export function findRawUrls(source: string): RawUrl[] {
  const out: RawUrl[] = [];
  const lineOf = (i: number) => source.slice(0, i).split("\n").length;
  // « /x » mais pas « //hôte » (adresse externe sans protocole).
  const ABS = String.raw`\/(?!\/)`;
  // 1. Balises <a …> (sur plusieurs lignes) dont le href est absolu : "/…", '/…', {"/…"}, {`/…`}.
  for (const m of source.matchAll(/<a\b[^>]*>/g)) {
    const href = new RegExp(String.raw`\bhref\s*=\s*(?:\{\s*)?["'\x60]${ABS}`).exec(m[0]);
    if (href) out.push({ line: lineOf(m.index! + href.index), kind: "lien", excerpt: m[0].replace(/\s+/g, " ").slice(0, 80) });
  }
  // 2. Icônes et manifeste : src / icon / apple / shortcut / start_url / scope affectés à une adresse absolue.
  const asset = new RegExp(String.raw`\b(src|icon|apple|shortcut|start_url|scope)\s*[:=]\s*(?:\{\s*)?["'\x60]${ABS}`, "g");
  for (const m of source.matchAll(asset)) out.push({ line: lineOf(m.index!), kind: "ressource", excerpt: source.slice(m.index!, m.index! + 60).split("\n")[0]! });
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test(-utils)?\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("hébergement sous un sous-chemin : aucune adresse brute dans src/", () => {
  it("détecteur : liens <a> absolus et adresses d'icône / de manifeste, pas le reste", () => {
    const bad = [
      `<a href="/menu">x</a>`,
      "<a className=\"u\"\n  href={`/recettes/${id}`}>x</a>",
      `<a href={"/api/x"}>`,
      `icons: { icon: "/icon.svg", apple: "/icon.svg" }`,
      `start_url: "/",`,
      `<img src="/logo.png" />`,
    ];
    expect(bad.map((s) => findRawUrls(s).length)).toEqual([1, 1, 1, 2, 1, 1]);
    expect(findRawUrls("<a className=\"u\"\n  href={`/recettes/${id}`}>x</a>")[0]!.line).toBe(2);
    const ok = [
      `<Link href="/menu">x</Link>`,
      `<a href="#connexions">x</a>`,
      `<a href="https://intervals.icu">x</a>`,
      `<a href="//cdn.example">x</a>`,
      `<a href={withBase("/api/recettes/export")}>x</a>`,
      `icons: { icon: withBase("/icon.svg") }`,
      `start_url: withBase("/"),`,
      `redirect("/login")`,
      `const PUBLIC = new Set(["/icon.svg"]);`,
    ];
    expect(ok.flatMap(findRawUrls)).toEqual([]);
  });

  it("src/ : chaque adresse passe par <Link> ou withBase()", () => {
    const found = sourceFiles("src").flatMap((f) =>
      findRawUrls(readFileSync(f, "utf8")).map((u) => `${relative(".", f)}:${u.line} — ${u.excerpt}\n    → ${u.kind === "lien" ? FIX_LINK : FIX_ASSET}`),
    );
    expect(found, `Adresses non préfixées pour l'hébergement sous un sous-chemin :\n${found.join("\n")}`).toEqual([]);
  });
});
