import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  annonceChaine,
  derniereHeureSaisie,
  normaliserAnnonce,
  PHRASES_DEFAUT,
  texteAnnonce,
  texteAnnonceAtelier,
} from "./annonce-vocale";
import type { JourneeBrute, OuvriereBrute } from "./rendement";

// SAM 180 s → objectif 20 pièces/h ; SAM 225 s → 16 pièces/h.
const roster: OuvriereBrute[] = [
  { id: 1, nom: "Meriem Dridi", poste: "Col", sam: 180 },
  { id: 2, nom: "Hbiba Ben Amar", poste: "Manche", sam: 225 },
  { id: 3, nom: "Sana Trabelsi", poste: "Ourlet", sam: 180 },
];

const j: JourneeBrute = {
  date: "2026-12-21",
  cols: ["H1", "H2", "H3"],
  ops: {
    1: { H1: 20, H2: 12 }, // H2 : 60 %
    2: { H1: 16, H2: 10 }, // H2 : 63 %
    3: { H1: 20, H2: 19 }, // H2 : 95 %
  },
};

describe("annonce vocale", () => {
  it("prend la dernière heure saisie", () => {
    assert.equal(derniereHeureSaisie(j, roster), "H2");
    assert.equal(derniereHeureSaisie({ date: "d", cols: ["H1"], ops: {} }, roster), null);
  });

  it("annonce les ouvrières sous le seuil avec leur objectif horaire", () => {
    const a = annonceChaine(j, roster, "RIVIERA", 70);
    assert.deepEqual(
      a?.personnes.map((p) => [p.nom, p.rendement, p.objectif]),
      [
        ["Meriem Dridi", 60, 20],
        ["Hbiba Ben Amar", 63, 16],
      ],
    );
    assert.equal(
      texteAnnonce(a),
      "الشّاين RIVIERA، الساعة 2. Meriem Dridi، الهدف 20 قطعة في الساعة. Hbiba Ben Amar، الهدف 16 قطعة في الساعة.",
    );
    // Les phrases sont modifiables.
    const fr = { ouverture: "Point.", chaine: "Chaîne {chaine}, heure {heure}.", personne: "{nom}, objectif {objectif}.", cloture: "" };
    assert.equal(texteAnnonceAtelier([a], fr), "Point. Chaîne RIVIERA, heure 2. Meriem Dridi, objectif 20. Hbiba Ben Amar, objectif 16.");
  });

  it("n'annonce pas une heure RI ou ABS", () => {
    const k: JourneeBrute = { ...j, ops: { ...j.ops, 1: { H1: 20, H2: "ABS" } } };
    const a = annonceChaine(k, roster, "RIVIERA", 70);
    assert.deepEqual(a?.personnes.map((p) => p.nom), ["Hbiba Ben Amar"]);
  });

  it("ne dit rien quand tout le monde est au-dessus du seuil", () => {
    const a = annonceChaine(j, roster, "RIVIERA", 50);
    assert.equal(texteAnnonce(a), null);
    assert.equal(texteAnnonceAtelier([a, null]), null);
  });

  it("aucun mot qui juge dans le texte", () => {
    const t = texteAnnonceAtelier([annonceChaine(j, roster, "RIVIERA", 70)]) ?? "";
    assert.ok(t.startsWith("نقطة على الإنتاج") && t.endsWith("يعطيكم الصحة."));
    for (const mot of ["ضعيف", "متأخر", "خايب", "faible", "retard"]) assert.ok(!t.includes(mot), mot);
  });

  it("réglages : éteinte par défaut, bornes", () => {
    const d = normaliserAnnonce(undefined);
    assert.deepEqual([d.actif, d.seuil, d.minute, d.langue, d.ia], [false, 70, 5, "ar-TN", false]);
    const r = normaliserAnnonce({ actif: true, seuil: "65", minute: 90, langue: "<script>", phrases: { personne: "  " } });
    assert.deepEqual([r.actif, r.seuil, r.minute, r.langue], [true, 65, 59, "ar-TN"]);
    assert.equal(r.phrases.personne, PHRASES_DEFAUT.personne);
  });
});
