import { test } from "node:test";
import assert from "node:assert/strict";
import { MODULE_IDS, defaultModuleAccess } from "./permissions";

test("module RH réservé : fermé par défaut à tout rôle qui ne l'a pas reçu", () => {
  assert.equal(defaultModuleAccess("admin").rh, true);
  assert.equal(defaultModuleAccess("rh").rh, true);
  for (const r of ["resp", "chef", "analyst", "magasin", "role_cree_demain"]) assert.equal(defaultModuleAccess(r).rh, false, r);
  // les autres rôles gardent l'accès par défaut à la production
  assert.equal(defaultModuleAccess("chef").commandes, true);
  assert.equal(defaultModuleAccess("chef").modeles, true);
  assert.equal(defaultModuleAccess("chef").parametres, false);
});

test("rôle RH restreint : rien de la production, y compris les modules apparus après lui", () => {
  const m = defaultModuleAccess("rh");
  const ouverts = MODULE_IDS.filter((id) => m[id]);
  assert.deepEqual(ouverts.sort(), ["alertes", "messagerie", "personnel", "rh"]);
  assert.equal(m.modeles, false, "Fiches modèles (dossiers techniques clients) fermé au rôle RH");
  assert.equal(m.parametres, false);
});
