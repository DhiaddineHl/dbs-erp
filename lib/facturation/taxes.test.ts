import { test } from "node:test";
import assert from "node:assert/strict";
import { calculer, formater, montantLettres, TAXES_DEFAUT } from "./taxes";

test("facture en dinars : FODEC 1 %, TVA 19 % sur HT + FODEC, timbre 1 DT", () => {
  const c = calculer([{ qte: 100, pu: "12,5" }, { qte: 50, pu: 7.25 }], TAXES_DEFAUT, "TND");
  assert.equal(c.ht, 1612.5);
  assert.equal(c.fodec, 16.125);
  assert.equal(c.tva, 309.439); // (1612,5 + 16,125) × 19 % = 309,43875
  assert.equal(c.timbre, 1);
  assert.equal(c.ttc, 1939.064);
  assert.equal(formater(c.ttc, 3), "1 939,064");
});

test("export en euros sans taxes", () => {
  const c = calculer([{ qte: 10, pu: 3.3 }], null, "EUR");
  assert.equal(c.ttc, 33);
  assert.equal(c.tva, 0);
});

test("somme en lettres selon la devise", () => {
  assert.equal(montantLettres(1939.049, "TND"), "MILLE NEUF CENT TRENTE-NEUF DINARS ET QUARANTE-NEUF MILLIMES");
  assert.equal(montantLettres(80, "EUR"), "QUATRE-VINGTS EUROS");
  assert.equal(montantLettres(71.01, "EUR"), "SOIXANTE ET ONZE EUROS ET UN CENTIME");
  assert.equal(montantLettres(2000000, "EUR"), "DEUX MILLIONS D'EUROS");
  assert.equal(montantLettres(200, "TND"), "DEUX CENTS DINARS");
});
