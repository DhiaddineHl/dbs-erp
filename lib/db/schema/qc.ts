import { relations } from "drizzle-orm";
import {
  type AnyPgColumn,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { commande } from "./commande";
import { fichier } from "./fichier";

/* Contrôle qualité produit fini.
 *
 * Le verdict n'est pas stocké comme une opinion : il est calculé par
 * lib/domain/qc.ts depuis le plan d'échantillonnage AQL, les défauts relevés et
 * les mesures hors tolérance. Le champ `verdictForce` n'existe que pour le cas
 * où le contrôleur décide contre la proposition — et la proposition reste alors
 * visible à côté. */

export const qcInspection = pgTable(
  "qc_inspection",
  {
    id: serial().primaryKey(),
    /** Numéro métier affiché : QC-001. */
    numero: integer().notNull().unique(),
    date: date().notNull(),
    commandeId: integer().references(() => commande.id, { onDelete: "set null" }),
    /* Copiés de la commande au moment du contrôle : le rapport doit rester
     * lisible même si la commande évolue ou disparaît. */
    of: text().notNull().default(""),
    client: text().notNull().default(""),
    modele: text().notNull().default(""),
    ref: text().notNull().default(""),
    couleur: text().notNull().default(""),
    /** Désignation produit et saison, copiées pour le rapport client. */
    saison: text().notNull().default(""),
    faconnier: text().notNull().default(""),
    /** Type de contrôle : ppm | inline | prefinal | final. */
    typeControle: text().notNull().default("final"),
    /** Quantités affichées sur le rapport. Copiées de la commande à la liaison,
     * puis ajustables par le contrôleur (qteControlee surtout). */
    qteCommande: integer().notNull().default(0),
    qteProduite: integer().notNull().default(0),
    qteControlee: integer().notNull().default(0),
    /** Taille du lot présenté — détermine l'échantillon AQL. */
    lot: integer().notNull().default(0),
    controleur: text().notNull().default(""),
    /** brouillon | cloture */
    statut: text().notNull().default("brouillon"),
    /** "" = suivre la proposition AQL ; sinon accepte | reserve | refuse */
    verdictForce: text().notNull().default(""),
    /** Verdict figé à la clôture, pour que le rapport ne change plus. */
    verdictCloture: text().notNull().default(""),
    dateCloture: date(),
    note: text().notNull().default(""),
    /** Action QRQC ouverte automatiquement quand le lot est refusé
     * (id dans qc_action_corrective — anciennement une ligne de m_qrqc). */
    qrqcId: integer(),
    /** Chaînage des re-contrôles. */
    recontroleDeId: integer().references((): AnyPgColumn => qcInspection.id, { onDelete: "set null" }),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_inspection_cmd_idx").on(t.commandeId), index("qc_inspection_statut_idx").on(t.statut)],
);

export const qcDefaut = pgTable(
  "qc_defaut",
  {
    id: serial().primaryKey(),
    inspectionId: integer()
      .notNull()
      .references(() => qcInspection.id, { onDelete: "cascade" }),
    /** Coutures, Aspect / Matière, Mesures, Accessoires, Repassage, Étiquetage, Emballage */
    famille: text().notNull(),
    description: text().notNull().default(""),
    /** critique | majeur | mineur */
    gravite: text().notNull().default("majeur"),
    /** Emplacement du défaut sur le vêtement : « Manche gauche », « Col »… */
    emplacement: text().notNull().default(""),
    nombre: integer().notNull().default(1),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_defaut_insp_idx").on(t.inspectionId)],
);

export const qcMesure = pgTable(
  "qc_mesure",
  {
    id: serial().primaryKey(),
    inspectionId: integer()
      .notNull()
      .references(() => qcInspection.id, { onDelete: "cascade" }),
    point: text().notNull().default(""),
    taille: text().notNull().default(""),
    spec: doublePrecision(),
    tolerance: doublePrecision(),
    tolMoins: doublePrecision(),
    /** null tant que la mesure n'a pas été relevée. */
    mesure: doublePrecision(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_mesure_insp_idx").on(t.inspectionId)],
);

/** Photos d'une inspection : générales, ou rattachées à un défaut précis. */
export const qcPhoto = pgTable(
  "qc_photo",
  {
    id: serial().primaryKey(),
    inspectionId: integer()
      .notNull()
      .references(() => qcInspection.id, { onDelete: "cascade" }),
    defautId: integer().references(() => qcDefaut.id, { onDelete: "cascade" }),
    hash: text()
      .notNull()
      .references(() => fichier.hash),
    legende: text().notNull().default(""),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_photo_insp_idx").on(t.inspectionId)],
);

/* ─────────── actions correctives ───────────
 *
 * Quand un défaut important est trouvé, on ouvre une action corrective qui vit
 * SA propre vie après le contrôle : cause, action décidée, responsable,
 * échéance, statut, et deux photos (avant / après correction). Contrairement
 * aux défauts et mesures, une action corrective reste modifiable une fois
 * l'inspection clôturée — c'est un suivi, pas une saisie de contrôle.
 *
 * Rattachée à l'inspection, et optionnellement au défaut d'origine. Les photos
 * réutilisent le stockage `fichier` par hash, comme les photos de défaut. */
export const qcActionCorrective = pgTable(
  "qc_action_corrective",
  {
    id: serial().primaryKey(),
    /** Contrôle d'origine. Null pour une action QRQC ou de plan d'actions
     * saisie hors contrôle (ex-modules « QRQC » et « Plans d'actions »). */
    inspectionId: integer().references(() => qcInspection.id, { onDelete: "cascade" }),
    /** qc (défaut de contrôle) | qrqc (problème terrain, analyse 5M) | plan (amélioration) */
    origine: text().notNull().default("qc"),
    /** Famille 5M : Main d'œuvre | Machine | Matière | Méthode | Milieu, ou "". */
    cause5m: text().notNull().default(""),
    /** haute | moyenne | basse | "" */
    priorite: text().notNull().default(""),
    /** Commande concernée (reprise de l'inspection quand il y en a une). */
    commandeId: integer().references(() => commande.id, { onDelete: "set null" }),
    /** N° d'OF tel que saisi — garde la trace quand l'OF n'existe plus / pas. */
    of: text().notNull().default(""),
    dateOuverture: date().notNull().defaultNow(),
    note: text().notNull().default(""),
    /** Défaut d'origine, si l'action découle d'un défaut précis. */
    defautId: integer().references(() => qcDefaut.id, { onDelete: "set null" }),
    /** Défaut constaté (repris ou saisi librement). */
    defaut: text().notNull().default(""),
    cause: text().notNull().default(""),
    action: text().notNull().default(""),
    responsable: text().notNull().default(""),
    echeance: date(),
    /** a_traiter | en_cours | corrige | verifie | cloture */
    statut: text().notNull().default("a_traiter"),
    /** Photos avant / après correction (hash fichier). */
    photoAvant: text().references(() => fichier.hash),
    photoApres: text().references(() => fichier.hash),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_action_insp_idx").on(t.inspectionId), index("qc_action_commande_idx").on(t.commandeId)],
);

/* ─────────── barèmes de mesures clients ───────────
 * Ce sont les dossiers techniques réels des donneurs d'ordre : une matrice
 * point de mesure × taille, avec une tolérance par point. */

export const qcBareme = pgTable("qc_bareme", {
  id: serial().primaryKey(),
  nom: text().notNull(),
  client: text().notNull().default(""),
  /** Références du modèle qui déclenchent l'appariement automatique. */
  refs: jsonb().$type<string[]>().notNull().default([]),
  /** Tailles de la grille, dans l'ordre d'affichage. */
  tailles: jsonb().$type<string[]>().notNull().default([]),
  /** Barème issu d'un dossier technique validé : modèle et version. */
  modeleCle: text(),
  dtImportId: integer(),
  tailleBase: text().notNull().default(""),
  createdAt: timestamp().notNull().defaultNow(),
});

export const qcBaremePoint = pgTable(
  "qc_bareme_point",
  {
    id: serial().primaryKey(),
    baremeId: integer()
      .notNull()
      .references(() => qcBareme.id, { onDelete: "cascade" }),
    ordre: integer().notNull().default(0),
    label: text().notNull(),
    /** Tolérance + (et ± si tolMoins est vide). */
    tolerance: doublePrecision().notNull().default(0),
    /** Tolérance − quand elle diffère de la tolérance + (valeur positive). */
    tolMoins: doublePrecision(),
    code: text().notNull().default(""),
    /** taille → valeur en cm */
    valeurs: jsonb().$type<Record<string, number>>().notNull().default({}),
  },
  (t) => [unique("qc_bareme_point_ordre").on(t.baremeId, t.ordre)],
);

/* ─────────── relations ─────────── */

export const qcInspectionRelations = relations(qcInspection, ({ one, many }) => ({
  commande: one(commande, { fields: [qcInspection.commandeId], references: [commande.id] }),
  defauts: many(qcDefaut),
  mesures: many(qcMesure),
  photos: many(qcPhoto),
  actions: many(qcActionCorrective),
}));
export const qcActionCorrectiveRelations = relations(qcActionCorrective, ({ one }) => ({
  inspection: one(qcInspection, { fields: [qcActionCorrective.inspectionId], references: [qcInspection.id] }),
  defaut: one(qcDefaut, { fields: [qcActionCorrective.defautId], references: [qcDefaut.id] }),
}));
export const qcDefautRelations = relations(qcDefaut, ({ one, many }) => ({
  inspection: one(qcInspection, { fields: [qcDefaut.inspectionId], references: [qcInspection.id] }),
  photos: many(qcPhoto),
}));
export const qcMesureRelations = relations(qcMesure, ({ one }) => ({
  inspection: one(qcInspection, { fields: [qcMesure.inspectionId], references: [qcInspection.id] }),
}));
export const qcPhotoRelations = relations(qcPhoto, ({ one }) => ({
  inspection: one(qcInspection, { fields: [qcPhoto.inspectionId], references: [qcInspection.id] }),
  defaut: one(qcDefaut, { fields: [qcPhoto.defautId], references: [qcDefaut.id] }),
}));
export const qcBaremeRelations = relations(qcBareme, ({ many }) => ({
  points: many(qcBaremePoint),
}));
export const qcBaremePointRelations = relations(qcBaremePoint, ({ one }) => ({
  bareme: one(qcBareme, { fields: [qcBaremePoint.baremeId], references: [qcBareme.id] }),
}));

/* ─────────── checklists de contrôle ───────────
 *
 * Modèles de checklist réutilisables, par type de produit (Chemise, Pantalon…)
 * et éventuellement par type de contrôle. Configurables depuis l'application,
 * sans toucher au code. Comme les barèmes, les points sont COPIÉS sur
 * l'inspection au moment où le contrôleur applique la checklist : l'inspection
 * garde sa trace même si le modèle évolue plus tard. */
export const qcChecklist = pgTable("qc_checklist", {
  id: serial().primaryKey(),
  nom: text().notNull(),
  /** Type de produit visé : « Chemise », « Pantalon »… (libre). */
  typeProduit: text().notNull().default(""),
  /** Type de contrôle visé, ou "" pour tous : ppm | inline | prefinal | final. */
  typeControle: text().notNull().default(""),
  createdAt: timestamp().notNull().defaultNow(),
});

export const qcChecklistPoint = pgTable(
  "qc_checklist_point",
  {
    id: serial().primaryKey(),
    checklistId: integer()
      .notNull()
      .references(() => qcChecklist.id, { onDelete: "cascade" }),
    ordre: integer().notNull().default(0),
    label: text().notNull(),
  },
  (t) => [index("qc_checklist_point_idx").on(t.checklistId)],
);

/** Réponses de checklist d'une inspection : points copiés d'un modèle, cochés
 * au fil du contrôle. statut : "" (à vérifier) | ok | ko | na. */
export const qcChecklistReponse = pgTable(
  "qc_checklist_reponse",
  {
    id: serial().primaryKey(),
    inspectionId: integer()
      .notNull()
      .references(() => qcInspection.id, { onDelete: "cascade" }),
    ordre: integer().notNull().default(0),
    label: text().notNull(),
    /** "" | ok | ko | na */
    statut: text().notNull().default(""),
    note: text().notNull().default(""),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [index("qc_checklist_rep_insp_idx").on(t.inspectionId)],
);

export const qcChecklistRelations = relations(qcChecklist, ({ many }) => ({
  points: many(qcChecklistPoint),
}));
export const qcChecklistPointRelations = relations(qcChecklistPoint, ({ one }) => ({
  checklist: one(qcChecklist, { fields: [qcChecklistPoint.checklistId], references: [qcChecklist.id] }),
}));
export const qcChecklistReponseRelations = relations(qcChecklistReponse, ({ one }) => ({
  inspection: one(qcInspection, { fields: [qcChecklistReponse.inspectionId], references: [qcInspection.id] }),
}));
