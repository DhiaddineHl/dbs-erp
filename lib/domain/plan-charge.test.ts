import assert from "node:assert/strict";
import { test } from "node:test";
import {
  avancementNonSaisi,
  dateLivraisonProposee,
  ecartProduitRecu,
  enCoursParClient,
  estInterne,
  finApresJoursOuvres,
  normaliserReglages,
  planifierAtelier,
  prochainJourOuvre,
  propositionLivraison,
  proposerAffectations,
  tissuDormant,
  type CommandeCharge,
} from "./plan-charge";

const CAL = { feries: ["2027-01-01"], samedi: false };
const AUJ = "2026-12-18";

const cmd = (id: number, qte: number, extra: Partial<CommandeCharge> = {}): CommandeCharge => ({
  id, modele: `M${id}`, client: "C", refArticle: "", couleur: "", qte, produit: 0, dateExport: "2027-01-31", joursRetard: null, tissuRecuLe: "", ...extra,
});

test("nouvelle date : tissu + 6 semaines, reportée au jour ouvré suivant", () => {
  // Callithea : tissu reçu le 20/11/2026 → 01/01/2027 férié → lundi 04/01/2027.
  assert.equal(dateLivraisonProposee("2026-11-20", 6, CAL), "2027-01-04");
  // Bonpoint : 11/11 → 23/12, un mercredi ouvré.
  assert.equal(dateLivraisonProposee("2026-11-11", 6, CAL), "2026-12-23");
  // Saisie JJ/MM/AAAA acceptée ; pas de tissu → pas de date.
  assert.equal(dateLivraisonProposee("16/11/2026", 6, CAL), "2026-12-28");
  assert.equal(dateLivraisonProposee("", 6, CAL), "");
});

test("nouvelle date déjà passée : rien à annoncer, à fixer à la main", () => {
  // Tissu du 01/10 + 6 semaines = 12/11, passé depuis longtemps le 18/12.
  assert.deepEqual(propositionLivraison("2026-10-01", 6, AUJ, CAL), { date: "", depassee: true });
  assert.deepEqual(propositionLivraison("2026-11-11", 6, AUJ, CAL), { date: "2026-12-23", depassee: false });
  // Aujourd'hui même reste annonçable ; pas de tissu → ni date ni dépassement.
  assert.deepEqual(propositionLivraison("2026-11-06", 6, AUJ, CAL), { date: AUJ, depassee: false });
  assert.deepEqual(propositionLivraison("", 6, AUJ, CAL), { date: "", depassee: false });
});

test("samedi : chômé par défaut, travaillé en option", () => {
  assert.equal(prochainJourOuvre("2026-12-19", CAL), "2026-12-21");
  assert.equal(prochainJourOuvre("2026-12-19", { ...CAL, samedi: true }), "2026-12-19");
});

test("fin de charge à 150 pièces/jour (calcul de ce soir)", () => {
  // ANIRATEX : 1 140 pièces dès le 18/12 → 29/12.
  const r = planifierAtelier([cmd(1, 1140)], 150, AUJ, CAL);
  assert.equal(r.commandes[0].fin, "2026-12-29");
  assert.equal(r.reste, 1140);
  // Rien à faire : libre aujourd'hui.
  assert.equal(planifierAtelier([cmd(2, 100, { produit: 100 })], 150, AUJ, CAL).libreLe, AUJ);
});

test("deux commandes partagent une journée entamée", () => {
  const r = planifierAtelier([cmd(1, 100), cmd(2, 100)], 150, AUJ, CAL);
  assert.equal(r.commandes[0].fin, "2026-12-18");
  assert.equal(r.commandes[1].debut, "2026-12-18");
  assert.equal(r.commandes[1].fin, "2026-12-21");
});

test("les retards passent en tête", () => {
  const r = planifierAtelier([cmd(1, 150, { dateExport: "2027-01-10" }), cmd(2, 150, { dateExport: "2026-11-01", joursRetard: 47 })], 150, AUJ, CAL);
  assert.deepEqual(r.commandes.map((c) => c.id), [2, 1]);
});

test("DBS à 220 pièces/jour finit plus tôt qu'à 150", () => {
  const a = planifierAtelier([cmd(1, 5164)], 150, AUJ, CAL).libreLe;
  const b = planifierAtelier([cmd(1, 5164)], 220, AUJ, CAL).libreLe;
  assert.ok(b < a);
});

test("affectation : l'atelier libre le plus tôt, et 0 = jamais proposé", () => {
  const props = proposerAffectations(
    [cmd(1, 300), cmd(2, 300)],
    [
      { atelier: "KMZ", faconnierId: 1, capacite: 150, libreLe: "2027-01-26", specialite: "" },
      { atelier: "IDEAL", faconnierId: 2, capacite: 150, libreLe: AUJ, specialite: "Chemise" },
      { atelier: "FERME", faconnierId: 3, capacite: 0, libreLe: AUJ, specialite: "" },
    ],
    CAL,
  );
  assert.equal(props[0].atelier, "IDEAL");
  assert.equal(props[0].fin, "2026-12-21");
  // La seconde suit la première chez IDEAL, encore bien avant KMZ.
  assert.equal(props[1].atelier, "IDEAL");
  assert.equal(props[1].debut, "2026-12-22");
  assert.ok(!props.some((p) => p.atelier === "FERME"));
});

test("en-cours regroupé par client", () => {
  const r = planifierAtelier([cmd(1, 100, { client: "AMI PARIS" }), cmd(2, 200, { client: "CALLITHEA" }), cmd(3, 50, { client: "AMI PARIS" })], 220, AUJ, CAL);
  const g = enCoursParClient(r.commandes);
  assert.equal(g.length, 2);
  const ami = g.find((x) => x.client === "AMI PARIS")!;
  assert.equal(ami.reste, 150);
  assert.equal(ami.modeles.length, 2);
});

test("interne : chaîne ou façonnier DBS", () => {
  assert.equal(estInterne({ faconnier: "DBS" }), true);
  assert.equal(estInterne({ chaineId: 2 }), true);
  assert.equal(estInterne({ faconnier: "KMZ" }), false);
});

test("avancement non saisi", () => {
  const base = { sousTraitee: true, lanceeLe: "2026-12-10", coupe: 0, produit: 0, derniereSaisie: "", aujourdhui: "2026-12-17", seuilJours: 3 };
  assert.deepEqual(avancementNonSaisi(base), { jours: 7 });
  assert.equal(avancementNonSaisi({ ...base, produit: 10 }), null);
  assert.equal(avancementNonSaisi({ ...base, sousTraitee: false }), null);
  assert.equal(avancementNonSaisi({ ...base, lanceeLe: "" }), null);
  assert.equal(avancementNonSaisi({ ...base, lanceeLe: "2026-12-16" }), null);
});

test("tissu dormant chez un façonnier sans commande", () => {
  const r = tissuDormant(
    [
      ...Array.from({ length: 19 }, (_, i) => ({ code: `R${i}`, atelier: "STE EFC", metrage: 50, sortieLe: "2026-10-01", unite: "m" })),
      { code: "X", atelier: "KMZ", metrage: 40, sortieLe: "2026-10-01", unite: "m" },
    ],
    new Set(["kmz"]),
    "2026-12-17",
    7,
  );
  assert.equal(r.length, 1);
  assert.equal(r[0].atelier, "STE EFC");
  assert.equal(r[0].rouleaux, 19);
  assert.equal(r[0].metrage, 950);
  assert.equal(r[0].jours, 77);
});

test("produit déclaré mais non reçu", () => {
  assert.deepEqual(ecartProduitRecu({ qte: 500, produit: 500, recu: 0 }), { produit: 500, recu: 0, ecart: 500, complet: true });
  assert.equal(ecartProduitRecu({ qte: 500, produit: 300, recu: 300 }), null);
  assert.equal(ecartProduitRecu({ qte: 500, produit: 0, recu: 0 }), null);
  assert.equal(ecartProduitRecu({ qte: 500, produit: 300, recu: 100 })?.complet, false);
});

test("réglages abîmés : valeurs par défaut", () => {
  const r = normaliserReglages({ capaciteDefaut: "abc", feries: ["01/01/2027", "n'importe quoi"], capacites: { "3": "0", "4": 180 } });
  assert.equal(r.capaciteDefaut, 150);
  assert.equal(r.capaciteInterne, 220);
  assert.deepEqual(r.feries, ["2027-01-01"]);
  assert.deepEqual(r.capacites, { "3": 0, "4": 180 });
  assert.equal(r.samedi, false);
  assert.equal(finApresJoursOuvres("2026-12-18", 0, CAL), "2026-12-18");
});
