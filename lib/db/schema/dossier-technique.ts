import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { fichier } from "./fichier";

/* Import des dossiers techniques clients (PDF Centric / AMI / Gérard Darel,
 * classeur Excel, archive Lectra).
 *
 *   modele_fiche      identité du modèle (clé = cleModele, comme la nomenclature)
 *   dt_import         un dépôt de dossier = une VERSION ; l'extraction brute
 *                     (extrait) est IMMUABLE, les corrections faites à l'écran
 *                     vivent dans « corrige » jusqu'à validation
 *   dt_import_fichier le fichier déposé et, pour un ZIP, chacun de ses fichiers
 *   dt_validation     qui a validé quel onglet, quand, avec quel résumé
 *   modele_vigilance  points de vigilance du modèle (essayages, évaluations,
 *                     consignes), actifs tant que la version est la bonne
 *
 * RIEN n'arrive dans la nomenclature du magasin ni dans le barème QC sans une
 * validation humaine, onglet par onglet. */

export type StatutImport = "brouillon" | "partiel" | "valide" | "abandonne";

export const modeleFiche = pgTable("modele_fiche", {
  modeleCle: text().primaryKey(),
  client: text().notNull().default(""),
  reference: text().notNull().default(""),
  nom: text().notNull().default(""),
  saison: text().notNull().default(""),
  /** Famille produit (Chemise, Short…) : clé du futur référentiel d'opérations. */
  famille: text().notNull().default(""),
  sousFamille: text().notNull().default(""),
  description: text().notNull().default(""),
  composition: text().notNull().default(""),
  tailles: jsonb().$type<string[]>().notNull().default([]),
  tailleBase: text().notNull().default(""),
  /** Version de dossier en vigueur (dt_import.id). */
  importCourantId: integer(),
  majPar: text().notNull().default(""),
  majLe: timestamp().notNull().defaultNow(),
});

export const dtImport = pgTable(
  "dt_import",
  {
    id: serial().primaryKey(),
    modeleCle: text().notNull(),
    /** Numéro de version du dossier pour ce modèle (1, 2, 3…). */
    version: integer().notNull().default(1),
    format: text().notNull(),
    analyseur: text().notNull(),
    nature: text().notNull().default("pdf"),
    nomFichier: text().notNull(),
    hash: text().references(() => fichier.hash, { onDelete: "set null" }),
    statut: text().$type<StatutImport>().notNull().default("brouillon"),
    /** Résultat de l'analyseur, tel quel (DossierExtrait) — jamais modifié. */
    extrait: jsonb().notNull(),
    /** Version corrigée à l'écran (DossierExtrait), null tant qu'aucune correction. */
    corrige: jsonb(),
    /** Codes d'alertes propres au dossier marqués « vu » par le valideur. */
    acquittees: jsonb().$type<string[]>().notNull().default([]),
    creePar: text().notNull().default(""),
    creeLe: timestamp().notNull().defaultNow(),
    majLe: timestamp().notNull().defaultNow(),
  },
  (t) => [index("dt_import_modele_idx").on(t.modeleCle)],
);

export const dtImportFichier = pgTable(
  "dt_import_fichier",
  {
    id: serial().primaryKey(),
    importId: integer()
      .notNull()
      .references(() => dtImport.id, { onDelete: "cascade" }),
    hash: text()
      .notNull()
      .references(() => fichier.hash),
    nom: text().notNull(),
    /** source | document | patron | placement | variante | image | autre */
    role: text().notNull().default("source"),
    taille: integer().notNull().default(0),
  },
  (t) => [index("dt_import_fichier_imp_idx").on(t.importId)],
);

export const dtValidation = pgTable(
  "dt_validation",
  {
    id: serial().primaryKey(),
    importId: integer()
      .notNull()
      .references(() => dtImport.id, { onDelete: "cascade" }),
    /** nomenclature | mesures | vigilance */
    onglet: text().notNull(),
    par: text().notNull(),
    parId: text().notNull().default(""),
    role: text().notNull().default(""),
    le: timestamp().notNull().defaultNow(),
    nbLignes: integer().notNull().default(0),
    resume: text().notNull().default(""),
  },
  (t) => [index("dt_validation_imp_idx").on(t.importId)],
);

export const modeleVigilance = pgTable(
  "modele_vigilance",
  {
    id: serial().primaryKey(),
    modeleCle: text().notNull(),
    /** essayage | evaluation | consigne | couture | montage */
    categorie: text().notNull().default("consigne"),
    texte: text().notNull(),
    auteur: text().notNull().default(""),
    date: text().notNull().default(""),
    mesure: jsonb().$type<{ code: string; libelle: string; taille: string; cible: number; mesure: number; ecart: number; tolMoins: number; tolPlus: number }>(),
    page: integer(),
    dtImportId: integer().references(() => dtImport.id, { onDelete: "set null" }),
    actif: boolean().notNull().default(true),
    ordre: integer().notNull().default(0),
    creeLe: timestamp().notNull().defaultNow(),
  },
  (t) => [index("modele_vigilance_cle_idx").on(t.modeleCle)],
);

/* Pour mémoire (phases suivantes, non codées) :
 *  - referentiel_operation (operation, familleProduit, variante, machine, samTheorique)
 *  - sam_reel (operation, modeleCle, ouvrier, minutes, date) relevés en production
 * La clé famille produit vient de modele_fiche.famille. */
