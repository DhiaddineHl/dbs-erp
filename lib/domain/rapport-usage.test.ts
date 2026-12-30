import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { decaler, lundiDe, resumerAlertes, resumerGpao, resumerJournal } from "./rapport-usage";

describe("rapport hebdomadaire d'usage", () => {
  it("lundi de la semaine en heure de Tunis", () => {
    assert.equal(lundiDe(new Date("2026-12-21T10:00:00Z")), "2026-12-21"); // lundi
    assert.equal(lundiDe(new Date("2026-12-27T22:30:00Z")), "2026-12-21"); // dimanche 23 h 30 à Tunis
    assert.equal(lundiDe(new Date("2026-12-27T23:30:00Z")), "2026-12-28"); // lundi 0 h 30 à Tunis
    assert.equal(decaler("2026-12-28", -7), "2026-12-21");
  });

  it("résume le journal par rôle, sans identité, et compte les corrections rapprochées", () => {
    const t = (min: number) => new Date(Date.UTC(2026, 11, 21, 8, min));
    const r = resumerJournal([
      { ts: t(0), userId: "u1", role: "magasin", action: "consultation", cible: "Magasin tissu" },
      { ts: t(1), userId: "u1", role: "magasin", action: "modification", cible: "Magasin tissu" },
      { ts: t(3), userId: "u1", role: "magasin", action: "modification", cible: "Magasin tissu" },
      { ts: t(30), userId: "u2", role: "magasin", action: "modification", cible: "Magasin tissu" },
      { ts: t(40), userId: "u3", role: "chef_chaine", action: "acces_refuse", cible: "Factures" },
    ]);
    assert.equal(r.par_role.magasin.utilisateurs_actifs, 2);
    assert.equal(r.par_role.magasin.corrections_rapprochees, 1);
    assert.equal(r.par_role.magasin.modules["Magasin tissu"].modification, 3);
    assert.equal(r.par_role.magasin.heures["09h"], 3);
    assert.deepEqual(r.acces_refuses, { "chef_chaine → Factures": 1 });
    assert.ok(!JSON.stringify(r).includes("u1"), "aucun identifiant ne sort");
  });

  it("regroupe les anomalies par type", () => {
    const a = resumerAlertes([
      { titre: "Retard livraison — Robe · Indies", niveau: "Critique" },
      { titre: "Retard livraison — Jupe · Callithea", niveau: "Critique" },
      { titre: "3 ouvrières sous 65 % — Chaîne 1", niveau: "Rendement" },
    ]);
    assert.deepEqual(a[0], { type: "Retard livraison", nombre: 2, niveau: "Critique" });
    assert.equal(a[1].type, "N ouvrières sous N %");
  });

  it("aucun titre d'alerte ne porte un nom avant le « — » (seule partie envoyée à l'IA)", () => {
    const source = readFileSync(new URL("../services/dashboard.ts", import.meta.url), "utf8");
    const titres = [...source.matchAll(/title:\s*(?:derniere\s*\?\s*)?`([^\n]*)`/g)].map((m) => m[1]);
    assert.ok(titres.length >= 20, "les titres sont bien lus");
    const permis = /derniere\.(n|verdict)|ponctuels\.length|r\.seuilRendement/;
    for (const t of titres) {
      const type = t.split(" — ")[0];
      for (const [, expr] of type.matchAll(/\$\{([^}]*)/g))
        assert.ok(permis.test(expr) || /^a\.modele \?/.test(expr), `nom possible dans le type d'alerte : ${t}`);
    }
  });

  it("tenue GPAO : heures laissées vides et journées non clôturées", () => {
    const g = resumerGpao(
      [
        { date: "2026-12-21", cloture: false, cols: ["H1", "H2", "H3", "H4"], colsSaisies: ["H1", "H3"], marqueursRiAbs: 2 },
        { date: "2026-12-22", cloture: true, cols: ["H1", "H2"], colsSaisies: ["H1", "H2"], marqueursRiAbs: 0 },
      ],
      "2026-12-23",
    );
    assert.deepEqual(g, {
      journees: 2,
      journees_passees_non_cloturees: 1,
      heures_saisies_attendues: 5,
      heures_laissees_vides: 1,
      marqueurs_RI_ABS: 2,
    });
  });
});
