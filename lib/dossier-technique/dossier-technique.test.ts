import { test } from "node:test";
import assert from "node:assert/strict";
import { alertesCommunes, bloquantes, cleAlerte } from "./alertes";
import { dossierVide, ligneVide, type DossierExtrait } from "./modele";

/* Règles d'alerte communes à tous les formats (les analyseurs eux-mêmes ont
 * été validés sur des dossiers réels : voir LISEZ-MOI). */

function dossier(): DossierExtrait {
  const d = dossierVide("centric", "test/1");
  d.modele.tailles = ["36", "38", "40"];
  d.taillesMesures = ["36", "38", "40"];
  for (const nom of ["TISSU", "BOUTON", "ETIQUETTE"]) {
    const l = ligneVide("Fournitures", { page: 1 });
    l.composant = nom;
    l.qteParPiece = 1;
    d.nomenclature.push(l);
  }
  d.mesures.push({ code: "A", code2: "", libelle: "Poitrine", libelleEn: "", precision: "", tolMoins: 1, tolPlus: 1, valeurs: { "36": 50, "38": 52, "40": 54 }, informatif: false, origine: {} });
  return d;
}

test("dossier propre : aucune alerte bloquante", () => {
  assert.equal(alertesCommunes(dossier()).filter((a) => a.niveau === "bloquant").length, 0);
});

test("quantité vide, ???, vérifier, taille sans nom", () => {
  const d = dossier();
  d.nomenclature[0].qteParPiece = null;
  d.nomenclature[1].reference = "???";
  d.nomenclature[2].commentaires = ["à vérifier avec le client"];
  d.taillesMesures = [...d.taillesMesures, ""];
  const codes = alertesCommunes(d).map((a) => a.code);
  for (const c of ["quantite_vide", "reference_inconnue", "commentaire_verifier", "taille_sans_nom", "nb_valeurs"]) assert.ok(codes.includes(c), c);
});

test("une ligne écartée ne bloque plus", () => {
  const d = dossier();
  d.nomenclature[0].qteParPiece = 0;
  assert.equal(bloquantes(d, d, "nomenclature", []).length, 1);
  d.nomenclature[0].exclue = true;
  assert.equal(bloquantes(d, d, "nomenclature", []).length, 0);
});

test("alerte propre au dossier : bloque jusqu'à « traité »", () => {
  const d = dossier();
  d.alertes.push({ niveau: "bloquant", code: "puce_taille", onglet: "nomenclature", message: "T3 porte 44" });
  assert.equal(bloquantes(d, d, "nomenclature", []).length, 1);
  assert.equal(bloquantes(d, d, "nomenclature", [cleAlerte(d.alertes[0])]).length, 0);
});
