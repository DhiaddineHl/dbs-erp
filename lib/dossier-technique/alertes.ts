import type { Alerte, DossierExtrait } from "./modele";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/* Règles d'alerte COMMUNES à tous les formats, appliquées après
 * l'analyseur (qui ajoute les siennes, propres au client). Pures : elles se
 * rejouent aussi sur la version corrigée à l'écran, avant validation. */

/** Codes recalculés par les règles communes : ils ne s'« acquittent » pas,
 * ils disparaissent quand la donnée est corrigée. */
export const CODES_COMMUNS = new Set(["quantite_vide", "reference_inconnue", "commentaire_verifier", "nb_valeurs", "taille_sans_nom", "hors_tolerance", "onglet_vide"]);

/** Clé stable d'une alerte, pour l'acquitter. */
export const cleAlerte = (a: Alerte) => `${a.code}|${a.onglet}|${a.ligne ?? ""}|${a.message}`;

const INCONNU = /\?{2,}/;
const A_VERIFIER = /v[ée]rifi/i;
const TAILLE_SANS_NOM = (t: string) => !t.trim() || /\?|^#+$/.test(t);

export function alertesCommunes(d: DossierExtrait): Alerte[] {
  const out: Alerte[] = [];
  const tailles = d.modele.tailles;

  d.nomenclature.forEach((l, i) => {
    if (l.exclue) return;
    const nom = l.composant || l.code || `ligne ${i + 1}`;
    const qt = l.qteParTaille ?? {};
    const selonTaille = l.commentaires.some((c) => /^Selon la taille/i.test(c));
    const vides = l.qteParPiece === null && !Object.keys(qt).length;
    const zeros = l.qteParPiece === 0 || Object.values(qt).some((v) => v === 0);
    if (vides || zeros) {
      out.push({ niveau: "bloquant", code: "quantite_vide", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${nom} : consommation ${vides ? "absente" : "à 0"} — à renseigner avant validation.` });
    }
    const champs = [l.composant, l.code, l.reference, l.couleur, l.fournisseur, ...Object.values(l.dimensionParTaille ?? {})];
    if (champs.some((c) => INCONNU.test(c))) {
      out.push({ niveau: "bloquant", code: "reference_inconnue", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${nom} : valeur « ??? » dans le dossier.` });
    }
    const aVerifier = l.commentaires.filter((c) => A_VERIFIER.test(c));
    if (aVerifier.length) {
      out.push({ niveau: "attention", code: "commentaire_verifier", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${nom} : « ${aVerifier.join(" » ; « ")} »` });
    }
    const n = Object.keys(qt).length;
    if (n && tailles.length && n !== tailles.length && !selonTaille) {
      out.push({ niveau: "attention", code: "nb_valeurs", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${nom} : ${n} quantités pour ${tailles.length} tailles.` });
    }
    const sansNom = Object.keys(qt).filter(TAILLE_SANS_NOM);
    if (sansNom.length) out.push({ niveau: "bloquant", code: "taille_sans_nom", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${nom} : quantité sous une taille sans nom.` });
  });

  const nbT = d.taillesMesures.length;
  d.mesures.forEach((m, i) => {
    if (m.informatif || m.exclue) return;
    const n = Object.keys(m.valeurs).length;
    if (nbT && n !== nbT) {
      out.push({ niveau: "attention", code: "nb_valeurs", onglet: "mesures", ligne: i, origine: m.origine, message: `${m.code} ${m.libelle} : ${n} valeurs pour ${nbT} tailles.` });
    }
    if (INCONNU.test(m.libelle) || INCONNU.test(m.code)) {
      out.push({ niveau: "bloquant", code: "reference_inconnue", onglet: "mesures", ligne: i, origine: m.origine, message: `${m.code} : « ??? » dans le libellé.` });
    }
  });
  if (d.taillesMesures.some(TAILLE_SANS_NOM)) {
    out.push({ niveau: "bloquant", code: "taille_sans_nom", onglet: "mesures", message: `Tailles sans nom dans le barème : ${d.taillesMesures.filter(TAILLE_SANS_NOM).join(", ")} — les renommer ou les retirer avant validation.` });
  }
  if (d.mesures.length && !nbT) out.push({ niveau: "bloquant", code: "taille_sans_nom", onglet: "mesures", message: "Aucune taille identifiée pour le barème." });

  const hors = d.vigilance.filter((v) => !v.exclue && v.mesure && (v.mesure.ecart < -v.mesure.tolMoins - 1e-9 || v.mesure.ecart > v.mesure.tolPlus + 1e-9));
  if (hors.length) {
    out.push({
      niveau: "attention", code: "hors_tolerance", onglet: "vigilance",
      message: `${hors.length} mesure(s) hors tolérance à l'évaluation / l'essayage : ${hors.map((v) => `${v.mesure!.code} (${v.mesure!.ecart > 0 ? "+" : ""}${v.mesure!.ecart})`).join(", ")}.`,
    });
  }
  d.vigilance.forEach((v, i) => {
    if (INCONNU.test(v.texte)) out.push({ niveau: "attention", code: "reference_inconnue", onglet: "vigilance", ligne: i, origine: v.origine, message: `Consigne avec « ??? » : ${v.texte.slice(0, 120)}` });
  });

  if (!d.nomenclature.some((l) => !l.exclue)) out.push({ niveau: "attention", code: "onglet_vide", onglet: "nomenclature", message: "Aucune ligne de nomenclature lue." });
  if (!d.mesures.some((m) => !m.exclue)) out.push({ niveau: "attention", code: "onglet_vide", onglet: "mesures", message: "Aucun point de mesure lu." });
  return out;
}

/** Alertes de l'analyseur + règles communes, sans doublon, triées par gravité. */
export function toutesAlertes(d: DossierExtrait): Alerte[] {
  const ordre = { bloquant: 0, attention: 1, info: 2 } as const;
  const vu = new Set<string>();
  return [...d.alertes, ...alertesCommunes(d)]
    .filter((a) => {
      const k = `${a.code}|${a.onglet}|${a.ligne ?? ""}|${norm(a.message)}`;
      if (vu.has(k)) return false;
      vu.add(k);
      return true;
    })
    .sort((a, b) => ordre[a.niveau] - ordre[b.niveau]);
}

/** Ce qui empêche de valider un onglet :
 *  - les règles communes, rejouées sur la version CORRIGÉE ;
 *  - les alertes bloquantes propres au dossier (puce de taille, élastique
 *    absent…), qui ne se recalculent pas : le valideur les marque « vu ». */
export function bloquantes(corrige: DossierExtrait, extrait: DossierExtrait, onglet: Alerte["onglet"], acquittees: string[]): Alerte[] {
  const communes = alertesCommunes(corrige).filter((a) => a.niveau === "bloquant" && a.onglet === onglet && a.code !== "onglet_vide");
  const propres = extrait.alertes.filter((a) => a.niveau === "bloquant" && a.onglet === onglet && !CODES_COMMUNS.has(a.code) && !acquittees.includes(cleAlerte(a)));
  return [...communes, ...propres];
}

/** Alertes à afficher sur la version corrigée : celles propres au dossier
 * (figées) + les règles communes recalculées. */
export function alertesCourantes(corrige: DossierExtrait, extrait: DossierExtrait): Alerte[] {
  return toutesAlertes({ ...corrige, alertes: extrait.alertes.filter((a) => !CODES_COMMUNS.has(a.code)) });
}
