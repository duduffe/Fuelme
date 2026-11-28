import { describe, expect, it } from "vitest";
import { esc, splitMessage, truncate } from "./format";

describe("format Telegram", () => {
  it("échappe le HTML", () => {
    expect(esc("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });
  it("découpe aux lignes, sans dépasser la limite", () => {
    const text = Array.from({ length: 50 }, (_, i) => `<b>Ligne ${i}</b> ${"x".repeat(90)}`).join("\n");
    const parts = splitMessage(text, 1000);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join("\n")).toBe(text);
    expect(parts.every((p) => (p.match(/<b>/g) ?? []).length === (p.match(/<\/b>/g) ?? []).length)).toBe(true);
  });
  it("ligne unique trop longue : coupée à un espace, jamais dans une entité", () => {
    const parts = splitMessage("mot &amp; ".repeat(400), 1000);
    expect(parts.every((p) => p.length <= 1000 && !/&[a-z]*$/.test(p))).toBe(true);
  });
  it("tronque sans couper un emoji", () => {
    expect(truncate("🏃".repeat(70), 60)).toBe(`${"🏃".repeat(59)}…`);
    expect(truncate("court", 60)).toBe("court");
  });
});
