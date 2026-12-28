import { describe, expect, it } from "vitest";
import { addNote, isBare, PROOF_NOTE_MAX, proofLines, toggleDetail, type CareProof } from "./careProof";

const bare: CareProof = { date: "2026-12-28", session: null, sessionTitle: null, food: [], note: null };

describe("preuves", () => {
  it("une touche suffit : sans précision, la phrase de départ", () => {
    expect(isBare(bare)).toBe(true);
    expect(proofLines(bare)).toEqual(["J'avais dit que je le ferais, et je l'ai fait."]);
  });

  it("une seule réponse pour la séance, plusieurs pour la nourriture ; la même touche retire", () => {
    let p = toggleDetail(bare, "fait", "Musculation");
    p = toggleDetail(p, "arrete", "Musculation");
    p = toggleDetail(toggleDetail(p, "faim", null), "prepare", null);
    expect(proofLines(p)).toEqual(["Musculation : arrêtée pour prendre soin de moi", "J'ai préparé un repas", "J'ai écouté ma faim"]);
    p = toggleDetail(toggleDetail(toggleDetail(p, "arrete", "Musculation"), "faim", null), "prepare", null);
    expect(p).toEqual(bare);
  });

  it("les lignes libres s'ajoutent ; trop long : refusé, jamais coupé", () => {
    expect(addNote(null, "  J'y suis  allée ")).toBe("J'y suis allée");
    expect(addNote("Un", "Deux")).toBe("Un\nDeux");
    expect(addNote("Un", "x".repeat(PROOF_NOTE_MAX))).toBeNull();
    expect(proofLines({ ...bare, note: "Un\nDeux" })).toEqual(["« Un »", "« Deux »"]);
  });
});
