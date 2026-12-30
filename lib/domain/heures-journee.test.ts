import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { colonnesPourHeures, derniereColonneSaisie, lireHeures } from "./heures-journee";

const neuf = Array.from({ length: 9 }, (_, i) => `H${i + 1}`);

describe("lireHeures", () => {
  it("accepte la virgule et le point", () => {
    assert.equal(lireHeures("5"), 5);
    assert.equal(lireHeures("8,25"), 8.25);
    assert.equal(lireHeures(" 8.5 "), 8.5);
  });
  it("refuse le vide, zéro et l'excès", () => {
    assert.equal(lireHeures(""), null);
    assert.equal(lireHeures("0"), null);
    assert.equal(lireHeures("17"), null);
    assert.equal(lireHeures("abc"), null);
  });
});

describe("colonnesPourHeures", () => {
  it("un samedi de 5 h sans saisie après H5 garde 5 colonnes", () => {
    const j = { cols: neuf, sortie: { H1: 9, H2: 15, H3: 15, H4: 16, H5: 17 }, ops: { 7: { H1: 14, H4: 14 } } };
    assert.deepEqual(colonnesPourHeures(5, j), ["H1", "H2", "H3", "H4", "H5"]);
  });
  it("ne retire jamais une colonne qui porte une saisie", () => {
    const j = { cols: neuf, sortie: { H1: 10 }, ops: { 3: { H7: 12 } } };
    assert.equal(derniereColonneSaisie(j), 7);
    assert.equal(colonnesPourHeures(5, j).length, 7);
  });
  it("une case vide ou un relevé de paquets vide ne compte pas", () => {
    const j = { cols: neuf, sortie: { H8: "" as unknown as number }, paquets: { 2: { H9: [] } } };
    assert.equal(colonnesPourHeures(5, j).length, 5);
  });
  it("arrondit au-dessus pour les heures décimales et peut ajouter des colonnes", () => {
    assert.equal(colonnesPourHeures(8.25, { cols: ["H1"] }).length, 9);
    assert.equal(colonnesPourHeures(8.5, { cols: neuf }).length, 9);
  });
  it("une absence ou une retouche saisie garde sa colonne", () => {
    const j = { cols: neuf, ops: { 4: { H6: "ABS" } } };
    assert.equal(colonnesPourHeures(5, j).length, 6);
  });
});
