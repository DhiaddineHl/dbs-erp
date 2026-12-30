import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alertesAtelier,
  analyseDesequilibre,
  compterSignaux,
  desequilibreJournee,
  normaliserEcartPoste,
  normaliserSeuilEquilibrage,
  ouvrieresFaibles,
  type JourneeGpao,
} from "./alertes-gpao";
import { equilibrage } from "./equilibrage";
import type { LigneEffectif } from "./rendement-personne";

const cols = ["H1", "H2", "H3", "H4"];
/** SAM 60 s → 60 pièces/h = 100 %. */
const L = (id: number, nom: string, poste: string, sam = 60): LigneEffectif => ({ id, nom, poste, sam });
const journee = (date: string, parHeure: Record<number, number>): JourneeGpao => ({
  date,
  cols,
  ops: Object.fromEntries(Object.entries(parHeure).map(([id, q]) => [Number(id), Object.fromEntries(cols.map((c) => [c, q]))])),
});

describe("rendement faible", () => {
  const roster = [L(1, "SANA", "Col"), L(2, "OLFA", "Manche"), L(3, "MERIEM", "Montage")];

  it("signale les ouvrières sous le seuil, la plus basse d'abord", () => {
    // 30/h = 50 %, 36/h = 60 %, 54/h = 90 %
    const j = journee("2026-12-21", { 1: 36, 2: 30, 3: 54 });
    const f = ouvrieresFaibles(j, roster, 65);
    assert.deepEqual(
      f.map((x) => [x.nom, x.rendement]),
      [
        ["OLFA", 50],
        ["SANA", 60],
      ],
    );
  });

  it("ignore une ouvrière sans heure saisie", () => {
    const j = journee("2026-12-21", { 3: 54 });
    assert.equal(ouvrieresFaibles(j, roster, 65).length, 0);
  });

  it("repère un rendement faible répété sur les dernières journées", () => {
    const j = journee("2026-12-21", { 2: 30 });
    const historique = new Map([
      [
        "L:2",
        [
          { date: "2026-12-15", rendement: 50 },
          { date: "2026-12-16", rendement: 80 },
          { date: "2026-12-17", rendement: 55 },
          { date: "2026-12-18", rendement: 60 },
          { date: "2026-12-21", rendement: 50 },
        ],
      ],
    ]);
    const [olfa] = ouvrieresFaibles(j, roster, 65, undefined, historique);
    assert.deepEqual(olfa.recurrence, { sous: 4, sur: 5 });
    assert.equal(olfa.repetee, true);
  });
});

describe("déséquilibre de chaîne", () => {
  it("chaîne équilibrée : pas d'alerte", () => {
    const roster = [L(1, "A", "Col"), L(2, "B", "Manche"), L(3, "C", "Montage")];
    const d = desequilibreJournee(journee("2026-12-21", { 1: 60, 2: 58, 3: 62 }), roster);
    assert.ok(d);
    assert.equal(d.alerte, false);
  });

  it("repère le goulot sous la moyenne et le poste qui attend au-dessus", () => {
    const roster = [L(1, "A", "Col"), L(2, "B", "Manche"), L(3, "C", "Montage"), L(4, "D", "Ourlet")];
    // moyenne = (60 + 30 + 62 + 90) / 4 = 60.5
    const d = desequilibreJournee(journee("2026-12-21", { 1: 60, 2: 30, 3: 62, 4: 90 }), roster, 25, 75);
    assert.ok(d?.alerte);
    assert.deepEqual(d.sousMoyenne.map((p) => p.poste), ["Manche"]);
    assert.deepEqual(d.surMoyenne.map((p) => p.poste), ["Ourlet"]);
    assert.equal(d.goulot, "Manche");
  });

  it("le seuil d'écart est réglable", () => {
    const eq = equilibrage([
      { id: 1, nom: "A", poste: "Col", debit: 60, heures: 8 },
      { id: 2, nom: "B", poste: "Manche", debit: 48, heures: 8 },
    ]);
    // moyenne 54 : Manche à −11 %
    assert.equal(analyseDesequilibre(eq, 25, 10)?.alerte, false);
    assert.equal(analyseDesequilibre(eq, 10, 10)?.sousMoyenne[0]?.poste, "Manche");
  });

  it("un seul poste n'est jamais déséquilibré", () => {
    const d = desequilibreJournee(journee("2026-12-21", { 1: 30 }), [L(1, "A", "Col")]);
    assert.equal(d, null);
  });

  it("bornes des réglages", () => {
    assert.equal(normaliserEcartPoste(""), 25);
    assert.equal(normaliserEcartPoste(1), 5);
    assert.equal(normaliserSeuilEquilibrage(150), 100);
    assert.equal(normaliserSeuilEquilibrage("80"), 80);
  });
});

describe("vue atelier", () => {
  const chaines = [
    { id: 1, nom: "Chaîne 1", ouvrieres: [L(1, "A", "Col"), L(2, "B", "Manche")] },
    { id: 2, nom: "Chaîne 2", ouvrieres: [L(3, "C", "Col"), L(4, "D", "Manche")] },
  ];
  const modeles = [{ id: 9, nom: "Robe Lilith", client: "Gérard Darel" }];
  const reglages = { seuilRendement: 65, ecartPoste: 25, seuilEquilibrage: 75 };

  it("prend la dernière journée récente de chaque chaîne et ignore les journées anciennes", () => {
    const journees = [
      { ...journee("2026-12-10", { 1: 10, 2: 10 }), chaineId: 1, modeleId: 9 }, // ancienne : ignorée
      { ...journee("2026-12-20", { 1: 30, 2: 60 }), chaineId: 1, modeleId: 9 },
      { ...journee("2026-12-21", { 1: 60, 2: 61 }), chaineId: 1, modeleId: 9 }, // la plus récente : tout va bien
      { ...journee("2026-12-21", { 3: 30, 4: 60 }), chaineId: 2, modeleId: 9 },
    ];
    const a = alertesAtelier({ aujourdhui: "2026-12-21", journees, chaines, modeles, reglages });
    assert.equal(a.length, 1);
    assert.equal(a[0].chaine, "Chaîne 2");
    assert.equal(a[0].modele, "Robe Lilith");
    assert.deepEqual(a[0].faibles.map((f) => f.nom), ["C"]);
    assert.ok(a[0].desequilibre);
    assert.equal(compterSignaux(a), 2);
  });

  it("utilise l'effectif figé de la journée quand il existe", () => {
    const journees = [
      { ...journee("2026-12-21", { 7: 20 }), chaineId: 1, modeleId: 9, ouvrieres: [L(7, "REMPLAÇANTE", "Col")] },
    ];
    const a = alertesAtelier({ aujourdhui: "2026-12-21", journees, chaines, modeles, reglages });
    assert.deepEqual(a[0].faibles.map((f) => f.nom), ["REMPLAÇANTE"]);
  });
});
