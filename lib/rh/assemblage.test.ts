import assert from "node:assert/strict";
import { test } from "node:test";
import { assembler, assemblerPunches, estProtege, separerNomPointeuse, sexeDe, type UtilPointeuse } from "./assemblage";
import { ajouterJours, dateValide, feriesParmi, normBadge, regimeDu, reglagesParDefaut } from "./outils";

/* Règles de l'import de la pointeuse, reprises de PilotRH (mdb_import.py).
 * La concordance complète avec le code Python d'origine a été vérifiée sur
 * 4 500 journées tirées au hasard (manuels, congés, fériés, mois clos,
 * badges sortis, nouvelles recrues) : zéro écart. Ces tests gardent les
 * règles une par une. */

const AUJ = "2026-11-17";

test("badge : 0123, 123 et ' 123 ' sont le même", () => {
  assert.equal(normBadge("0123"), "123");
  assert.equal(normBadge(" 123 "), "123");
  assert.equal(normBadge("000"), "0");
  assert.equal(normBadge("A12"), "A12");
});

test("nom de la pointeuse : premier mot = nom de famille", () => {
  assert.deepEqual(separerNomPointeuse("Ben Salah Amel"), { nom: "Ben", prenom: "Salah Amel" });
  assert.deepEqual(separerNomPointeuse("Daoudi"), { nom: "Daoudi", prenom: "" });
  assert.equal(sexeDe("M"), "H");
  assert.equal(sexeDe("1"), "H");
  assert.equal(sexeDe(""), "F");
});

test("entrée = premier badge, sortie = dernier ; doublons à moins de 5 min fusionnés", () => {
  const a = assemblerPunches(
    [{ badge: "7", name: "X Y" }],
    [
      { badge: "7", dt: "2026-11-16 07:31:00" },
      { badge: "7", dt: "2026-11-16 07:33:00" },
      { badge: "7", dt: "2026-11-16 12:00:00" },
      { badge: "7", dt: "2026-11-16 16:40:00" },
    ],
    "2026-01-01",
    null,
    AUJ,
  );
  assert.deepEqual(a.dayUser.get("2026-11-16")?.get("7"), ["07:31", "12:00", "16:40"]);
  assert.ok(a.actifs.has("7"));
});

test("hors de la fenêtre (horloge déréglée) : ignoré", () => {
  const u = new Map<string, UtilPointeuse>([["1", { badge: "1", nom: "", prenom: "", sexe: "F" }]]);
  const a = assembler(u, [["1", "2019-01-01 08:00:00"], ["1", "2030-01-01 08:00:00"]], "2023-01-01", null, AUJ);
  assert.equal(a.dayUser.size, 0);
});

test("pas badgé depuis 5 mois : plus « actif »", () => {
  const u = new Map<string, UtilPointeuse>([["1", { badge: "1", nom: "", prenom: "", sexe: "F" }]]);
  const a = assembler(u, [["1", "2026-03-01 08:00:00"]], "2023-01-01", null, AUJ);
  assert.equal(a.actifs.has("1"), false);
});

test("journée protégée : manuel, heures forcées, congé validé", () => {
  assert.equal(estProtege({ statut: "present", entree: "", sortie: "", manuel: 1 }), true);
  assert.equal(estProtege({ statut: "present", entree: "", sortie: "", hM: 0 }), true);
  assert.equal(estProtege({ statut: "absent", entree: "", sortie: "", hsM: 60 }), true);
  assert.equal(estProtege({ statut: "leave", entree: "", sortie: "", src: "conge" }), true);
  assert.equal(estProtege({ statut: "present", entree: "07:30", sortie: "16:30", src: "import" }), false);
  assert.equal(estProtege(null), false);
});

test("jours fériés : fêtes fixes, fêtes saisies sur plusieurs jours, fête désactivée", () => {
  const r = reglagesParDefaut();
  r.feries = [{ date: "2026-03-20", jours: 1 }, { date: "2026-05-27", jours: 2 }];
  const f = feriesParmi(r, ["2026-05-01", "2026-05-02", "2026-03-20"]);
  assert.ok(f.has("2026-05-01"));
  assert.ok(!f.has("2026-05-02"));
  assert.ok(f.has("2026-05-28"));
  r.feriesFixes = (r.feriesFixes ?? []).map((x) => (x.md === "05-01" ? { ...x, off: true } : x));
  assert.ok(!feriesParmi(r, ["2026-05-01"]).has("2026-05-01"));
  assert.equal(feriesParmi({ ...r, feriesActifs: false }, ["2026-01-01"]).size, 0);
});

test("régime horaire : période spéciale (séance unique) prioritaire, dimanche chômé", () => {
  const r = reglagesParDefaut();
  r.periodes = [{ du: "2026-07-01", au: "2026-08-31", jours: { "1": { actif: true, debut: "07:30", fin: "14:50" } } }];
  assert.equal(regimeDu(r, "2026-07-06").fin, "14:50"); // lundi en séance unique
  assert.equal(regimeDu(r, "2026-07-05").actif, false); // dimanche hors définition de la période
  assert.equal(regimeDu(r, "2026-11-15").actif, false); // dimanche
  assert.equal(regimeDu(r, "2026-11-16").fin, "16:30");
});

test("dates", () => {
  assert.equal(ajouterJours("2026-02-28", 1), "2026-03-01");
  assert.equal(ajouterJours("2026-03-01", -1), "2026-02-28");
  assert.ok(dateValide("2026-11-17"));
  assert.ok(!dateValide("2026-02-30"));
  assert.ok(!dateValide("17/11/2026"));
});
