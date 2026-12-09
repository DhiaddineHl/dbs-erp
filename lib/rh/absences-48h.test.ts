import { test } from "node:test";
import assert from "node:assert/strict";
import { detecterAbsences, faitsAbsence, type MoteurAbs } from "./absences-48h";

// moteur factice : « A » = absent, « P » = présent ; dimanche non ouvré
const m: MoteurAbs = {
  metrics: (rec) => ({ statut: (rec as { s: string }).s === "A" ? "absent" : "present" }),
  estOuvre: (ds) => new Date(`${ds}T12:00:00Z`).getUTCDay() !== 0,
};
const jours = (spec: Record<string, string>) => Object.fromEntries(Object.entries(spec).map(([d, s]) => [d, { E1: { s } }]));
const emp = [{ id: "E1", nom: "Ben Ali", prenom: "Sonia", sexe: "F", matricule: "101", actif: true }];

test("absente lundi et mardi, jeudi : 48 h dépassées → cas", () => {
  const pts = jours({ "2026-11-13": "P", "2026-11-16": "A", "2026-11-17": "A" });
  const c = detecterAbsences(emp, pts, [], [], m, "2026-11-19");
  assert.equal(c.length, 1);
  assert.equal(c[0].debut, "2026-11-16");
  assert.deepEqual(c[0].jours, ["2026-11-16", "2026-11-17"]);
  assert.equal(c[0].piece, null);
  assert.match(faitsAbsence(c[0]), /16\/11\/2026/);
});

test("pas avant 48 h, ni pour un seul jour, ni après retour", () => {
  assert.equal(detecterAbsences(emp, jours({ "2026-11-16": "A", "2026-11-17": "A" }), [], [], m, "2026-11-17").length, 0);
  assert.equal(detecterAbsences(emp, jours({ "2026-11-16": "P", "2026-11-17": "A" }), [], [], m, "2026-11-20").length, 0);
  assert.equal(detecterAbsences(emp, jours({ "2026-11-16": "A", "2026-11-17": "A", "2026-11-18": "P" }), [], [], m, "2026-11-20").length, 0);
});

test("le dimanche ne coupe pas la série ; justificatif = pas d'alerte", () => {
  const pts = jours({ "2026-11-14": "A", "2026-11-15": "A", "2026-11-16": "A" });
  const c = detecterAbsences(emp, pts, [], [], m, "2026-11-18");
  assert.deepEqual(c[0].jours, ["2026-11-14", "2026-11-16"]);
  const j = [{ id: "E1", debut: "2026-11-14", fin: "2026-11-16", statut: "justifiée" }];
  assert.equal(detecterAbsences(emp, pts, j, [], m, "2026-11-18").length, 0);
});

test("lettre déjà préparée pour la série : rattachée, pas recréée", () => {
  const pts = jours({ "2026-11-16": "A", "2026-11-17": "A" });
  const p = [{ id: "D1", emp: "E1", type: "recommandee", date_faits: "2026-11-16", ref: "LR-2026-001", statut: "brouillon" }];
  assert.equal(detecterAbsences(emp, pts, [], p, m, "2026-11-19")[0].piece?.ref, "LR-2026-001");
});

test("journée en cours ignorée ; jour sans aucune remontée (tout le monde absent) ignoré", () => {
  // aujourd'hui (19) n'est pas compté : seule la journée du 17 reste → 1 jour
  assert.equal(detecterAbsences(emp, jours({ "2026-11-16": "P", "2026-11-17": "A", "2026-11-19": "A" }), [], [], m, "2026-11-19").length, 0);
  const equipe = Array.from({ length: 6 }, (_, i) => ({ id: `E${i + 1}`, actif: true }));
  const pts: Record<string, Record<string, { s: string }>> = {};
  for (const [d, s] of [["2026-11-13", "P"], ["2026-11-16", "A"], ["2026-11-17", "A"]]) pts[d] = Object.fromEntries(equipe.map((e) => [e.id, { s }]));
  assert.equal(detecterAbsences(equipe, pts, [], [], m, "2026-11-19").length, 0);
});
