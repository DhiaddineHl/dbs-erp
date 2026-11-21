import { peutModifier } from "@/lib/domain/feux";

/* Qui fait quoi dans l'import des dossiers techniques.
 *  - nomenclature : le magasin fournitures (mêmes droits que son écran)
 *  - mesures      : le contrôle qualité
 *  - vigilance    : direction technique / bureau modélisme
 *  - importer     : n'importe lequel des trois (dépôt, corrections, « vu ») */

const CONTROLE = ["admin", "resp", "chef", "qualitycontrol"];

export type DroitsDt = { nomenclature: boolean; mesures: boolean; vigilance: boolean; importer: boolean };

export function droitsDt(role: string, modules: Record<string, boolean>): DroitsDt {
  const nomenclature = peutModifier("four", role) || modules.magfour === true;
  const mesures = role === "admin" || CONTROLE.includes(role);
  const vigilance = peutModifier("tds", role) || peutModifier("nomen", role);
  return { nomenclature, mesures, vigilance, importer: nomenclature || mesures || vigilance };
}
