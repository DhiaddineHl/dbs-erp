import { test } from "node:test";
import assert from "node:assert/strict";
import { prevuNomenclatureParTaille } from "./fournitures";
import { ecartMesure } from "./qc";

test("besoin par taille : Σ pièces(t) × conso(t) × (1 + perte)", () => {
  const n = { qteParPiece: 0.85, qteParTaille: { "34": 0.8, "36": 0.85, "38": 0.9 }, cassePct: 10, unite: "m" };
  // 10×0,8 + 20×0,85 + 10×0,9 = 34 → ×1,1 = 37,4
  assert.equal(prevuNomenclatureParTaille(n, 40, { "34": 10, "36": 20, "38": 10 }), 37.4);
});

test("besoin par taille : taille absente → conso générale ; sans grille → générale", () => {
  const n = { qteParPiece: 1, qteParTaille: { T0: 2 }, cassePct: 0, unite: "pcs" };
  assert.equal(prevuNomenclatureParTaille(n, 30, { T0: 10, T1: 20 }), 40);
  assert.equal(prevuNomenclatureParTaille(n, 30, {}), 30);
});

test("cintre selon la taille : 0 hors de ses tailles", () => {
  const petit = { qteParPiece: 0, qteParTaille: { T0: 1, T1: 1, T2: 1 }, cassePct: 0, unite: "pcs" };
  const grand = { qteParPiece: 0, qteParTaille: { T3: 1, T4: 1 }, cassePct: 0, unite: "pcs" };
  const grille = { T0: 5, T1: 5, T2: 5, T3: 5, T4: 5 };
  assert.equal(prevuNomenclatureParTaille(petit, 25, grille), 15);
  assert.equal(prevuNomenclatureParTaille(grand, 25, grille), 10);
});

test("tolérance asymétrique", () => {
  assert.equal(ecartMesure({ point: "", taille: "", spec: 10, tolerance: 0.5, tolMoins: 1, mesure: 9.2 }).horsTolerance, false);
  assert.equal(ecartMesure({ point: "", taille: "", spec: 10, tolerance: 0.5, tolMoins: 1, mesure: 10.6 }).horsTolerance, true);
  assert.equal(ecartMesure({ point: "", taille: "", spec: 10, tolerance: 0.5, mesure: 9.4 }).horsTolerance, true);
});
