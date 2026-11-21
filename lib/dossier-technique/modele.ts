/* Le format COMMUN d'un dossier technique importé.
 *
 * Chaque analyseur (un par logiciel client) lit son dossier et rend cet
 * objet ; tout le reste — alertes, prévisualisation, validation, écriture
 * dans la nomenclature et le contrôle qualité — ne connaît que lui. Ajouter
 * un client, c'est écrire un analyseur, rien d'autre.
 *
 * Chaque valeur lue garde son ORIGINE (page du PDF, ou feuille/ligne Excel),
 * pour que la personne qui valide puisse vérifier sur le document. */

export type Origine = { page?: number; feuille?: string; ligne?: number; y?: number };

export type FormatDossier = "centric" | "ami" | "gerard-darel" | "lectra" | "inconnu";

export const LIBELLE_FORMAT: Record<FormatDossier, string> = {
  centric: "Centric PLM (Maje, Claudie Pierlot, Sandro)",
  ami: "AMI Paris",
  "gerard-darel": "Gérard Darel (Excel)",
  lectra: "Archive Lectra",
  inconnu: "Format inconnu",
};

export type InfoModele = {
  client: string;
  reference: string;
  nom: string;
  saison: string;
  /** « Chemise », « Short », « Chemisier »… (base du futur référentiel
   * d'opérations : famille produit). */
  famille: string;
  sousFamille: string;
  description: string;
  composition: string;
  /** Tailles de la commande / du lancement, dans l'ordre. */
  tailles: string[];
  tailleBase: string;
};

export type LigneNomenclature = {
  /** Tissus | Doublures | Fournitures | Trims | Labeling | Packaging… */
  famille: string;
  partie: string;
  emplacement: string;
  /** Libellé complet du composant (« 737 - BOUTON NACRE VERNIS… »). */
  composant: string;
  /** Code article du composant chez le client, s'il est isolable. */
  code: string;
  fournisseur: string;
  reference: string;
  couleur: string;
  laize: number | null;
  /** Consommation par pièce, toutes tailles (null si elle dépend de la taille). */
  qteParPiece: number | null;
  /** Consommation par taille, quand le dossier la donne. */
  qteParTaille: Record<string, number> | null;
  /** Dimension du composant par taille (longueur d'élastique, Ø bouton…). */
  dimensionParTaille: Record<string, string> | null;
  unite: string;
  /** Commentaires du dossier rattachés à la ligne (« vérifier quantité »…). */
  commentaires: string[];
  /** Répartition lue dans les commentaires (« Milieu devant x7 »). */
  repartition: { libelle: string; qte: number }[];
  origine: Origine;
  /* ── saisis à la validation par le magasin (absents de l'extraction) ── */
  /** % de perte ajouté au besoin. */
  perte?: number;
  /** client | dbs : qui fournit. */
  fourniPar?: string;
  /** Ligne écartée à la validation (gardée dans l'historique). */
  exclue?: boolean;
};

export type PointMesure = {
  /** Code du point chez le client (« P176 », « CB », « A »). */
  code: string;
  /** Code secondaire (Centric : code de mesure P037 + lettre A). */
  code2: string;
  libelle: string;
  libelleEn: string;
  precision: string;
  tolMoins: number;
  tolPlus: number;
  /** taille → valeur en cm */
  valeurs: Record<string, number>;
  /** Mesure donnée « pour information » (non contrôlée). */
  informatif: boolean;
  origine: Origine;
  exclue?: boolean;
};

export type PointVigilance = {
  /** montage | essayage | evaluation | consigne | nomenclature */
  categorie: string;
  texte: string;
  /** Auteur et date quand le dossier les donne. */
  auteur: string;
  date: string;
  /** Mesure hors tolérance à l'évaluation / l'essayage. */
  mesure?: { code: string; libelle: string; taille: string; cible: number; mesure: number; ecart: number; tolMoins: number; tolPlus: number };
  origine: Origine;
  exclue?: boolean;
};

export type NiveauAlerte = "bloquant" | "attention" | "info";

export type Alerte = {
  niveau: NiveauAlerte;
  /** quantite_vide | reference_inconnue | commentaire_verifier | nb_valeurs | taille_sans_nom | hors_tolerance | incoherence | manque_nomenclature | … */
  code: string;
  /** Onglet concerné. */
  onglet: "nomenclature" | "mesures" | "vigilance" | "general";
  message: string;
  /** Index de la ligne concernée dans son onglet. */
  ligne?: number;
  origine?: Origine;
};

export type DossierExtrait = {
  format: FormatDossier;
  /** Nom de l'analyseur et sa version : un résultat se rejoue à l'identique. */
  analyseur: string;
  modele: InfoModele;
  nomenclature: LigneNomenclature[];
  /** Tailles du barème de mesures, dans l'ordre. */
  taillesMesures: string[];
  tailleBaseMesures: string;
  mesures: PointMesure[];
  vigilance: PointVigilance[];
  alertes: Alerte[];
  /** Correspondance proposée entre les tailles du dossier et celles des
   * commandes (Gérard Darel : T0 → 34…), appliquée seulement sur demande. */
  correspondanceTailles?: Record<string, string>;
  /** Fichiers de l'archive (Lectra) : nom et rôle, gardés en pièces jointes. */
  fichiers: { nom: string; role: string; taille: number }[];
};

export function dossierVide(format: FormatDossier, analyseur: string): DossierExtrait {
  return {
    format,
    analyseur,
    modele: { client: "", reference: "", nom: "", saison: "", famille: "", sousFamille: "", description: "", composition: "", tailles: [], tailleBase: "" },
    nomenclature: [],
    taillesMesures: [],
    tailleBaseMesures: "",
    mesures: [],
    vigilance: [],
    alertes: [],
    fichiers: [],
  };
}

export function ligneVide(famille: string, origine: Origine): LigneNomenclature {
  return {
    famille, partie: "", emplacement: "", composant: "", code: "", fournisseur: "", reference: "", couleur: "",
    laize: null, qteParPiece: null, qteParTaille: null, dimensionParTaille: null, unite: "", commentaires: [], repartition: [], origine,
  };
}

/** Unités du dossier → unités de PilotPro. */
export function uniteNormale(u: string): string {
  const s = u.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().trim();
  if (/^m(etre|etres|l)?s?$/.test(s) || s === "mts") return "m";
  if (/^(piece|pieces|pc|pcs|u|unite|unites)$/.test(s)) return "pcs";
  if (/^cm$/.test(s)) return "cm";
  if (/^(cone|cones)$/.test(s)) return "cône";
  if (/^kg$/.test(s)) return "kg";
  return u.trim();
}

/** « Milieu devant x7 / Poignets x2 » → [{Milieu devant, 7}, {Poignets, 2}]. */
export function lireRepartition(textes: string[]): { libelle: string; qte: number }[] {
  const out: { libelle: string; qte: number }[] = [];
  for (const t of textes) {
    for (const m of t.matchAll(/([^\n/,;]+?)\s*[x×]\s*(\d+)(?!\s*(?:mm|cm))/gi)) {
      const libelle = m[1].trim();
      if (libelle && !/^\d/.test(libelle)) out.push({ libelle, qte: Number(m[2]) });
    }
  }
  return out;
}
