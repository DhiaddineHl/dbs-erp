/* Identité de la société utilisatrice.
 * Le NOM est celui de cette version (Lassanis Tunisie) ; la raison sociale,
 * l'adresse, le matricule fiscal, le téléphone et l'e-mail sont SAISIS dans
 * l'application (Paramètres › Société) et repris sur les factures, relances
 * et documents imprimés. */
export type Societe = {
  raisonSociale: string;
  adresse: string;
  matriculeFiscal: string;
  telephone: string;
  email: string;
};

export const SOCIETE_NOM = "Lassanis Tunisie";
export const SOCIETE_NOM_MAJ = "LASSANIS TUNISIE";

/* Adresse et matricule fiscal pré-remplis avec ceux déjà imprimés par
 * l'instance en service : tant que la fiche n'est pas enregistrée dans
 * Paramètres › Société, les documents gardent les mêmes coordonnées. */
export const SOCIETE_DEFAUT: Societe = {
  raisonSociale: "STE LASSANIS TUNISIE",
  adresse: "Zone Industrielle Bouficha - 4010 Bouficha - Sousse, Tunisie",
  matriculeFiscal: "1996406L/A/M/000",
  telephone: "",
  email: "",
};

export const societeComplete = (s: Societe) => !!s.adresse.trim() && !!s.matriculeFiscal.trim();

/** Ligne « adresse — MF — tél. » des en-têtes (vide tant que rien n'est saisi). */
export function ligneSociete(s: Societe, sep = " — "): string {
  return [s.adresse, s.matriculeFiscal && `MF : ${s.matriculeFiscal}`, s.telephone && `Tél : ${s.telephone}`, s.email]
    .filter(Boolean)
    .join(sep);
}

/* Côté navigateur : la fiche est déposée par le cadre de l'application
 * (SocieteInit) et lue par les impressions générées en JavaScript. */
let courante: Societe = SOCIETE_DEFAUT;
export function definirSociete(s: Societe) {
  courante = { ...SOCIETE_DEFAUT, ...s };
}
export function societe(): Societe {
  return courante;
}
