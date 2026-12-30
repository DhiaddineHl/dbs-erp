import assert from "node:assert/strict";
import { it } from "node:test";
import { gammeChaine, productionChaine, empreinte, type ChaineAnalyse } from "./analyse-ia";
const c: ChaineAnalyse = {
  journeeId: 5, chaine: "RIVIERA",
  modele: { nom: "Robe Lilith", ref: "R12", client: "Gérard Darel", samTotal: 1800 },
  journee: { date: "2026-12-21", cols: ["H1","H2"], ops: { 1: { H1: 20, H2: 12 }, 2: { H1: 16, H2: "ABS" }, 3: { H1: 22, H2: 30 } }, sortie: { H1: 15, H2: 12 } },
  roster: [{ id: 1, nom: "Meriem Dridi", poste: "Col", sam: 180 }, { id: 2, nom: "Hbiba", poste: "Manche", sam: 225 }, { id: 3, nom: "Sana", poste: "Ourlet", sam: 120 }],
};
it("analyse IA : gamme, production de l'heure, noms à annoncer et empreinte", () => {
  const g = gammeChaine(c); assert.equal(g.postes_dans_l_ordre[1].objectif_pieces_heure, 16);
  const p = productionChaine(c, 70, 25, 75);
  assert.equal(p.derniere_heure_saisie, "H2");
  assert.deepEqual(p.a_annoncer_sous_seuil.map((x) => x.ouvriere), ["Meriem Dridi"]);
  assert.equal(p.ouvrieres[1].heure?.statut, "absente");
  assert.equal(empreinte([c]), "5:H2");
});
