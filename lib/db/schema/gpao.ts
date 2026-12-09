import { relations } from "drizzle-orm";
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/** Registre du personnel de l'atelier.
 *
 * Distinct de `ouvriere`, qui est une affectation à une chaîne : une personne
 * existe indépendamment des chaînes où elle passe, et c'est son matricule —
 * le même que dans PilotRH — qui l'identifie partout ailleurs. */
export const personnel = pgTable(
  "personnel",
  {
    id: serial().primaryKey(),
    matricule: text().notNull().unique(),
    nom: text().notNull(),
    /** Poste tenu habituellement. */
    fonction: text().notNull().default(""),
    atelier: text().notNull().default(""),
    /** active | inactive */
    statut: text().notNull().default("active"),
    dateEntree: date(),
    /** Clé opaque du QR personnel. Le matricule n'est pas utilisé comme
     * adresse : il est devinable, et le portail est accessible sans compte. */
    portailCle: text().notNull().unique(),
    /** Identifiant RH (« E001 ») : la clé du pointage. Nul tant que la
     * personne n'a jamais été vue par le module RH ; attribué à la première
     * ouverture du module (voir lib/rh/employes.ts). */
    rhId: text().unique(),
    /** Fiche RH complète (prénom, nom, poste, service, contrat, salaire,
     * accès de l'espace salarié…), au format de PilotRH. Les champs communs
     * — matricule, nom, statut, date d'entrée — restent dans leurs colonnes. */
    rh: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("personnel_statut_idx").on(t.statut)],
);

/** Mémoire des FUSIONS de fiches : la fiche absorbée (supprimée) → la fiche
 * gardée. Les journées anciennes peuvent porter l'ancien identifiant ;
 * l'historique s'en sert pour les rattacher à la fiche actuelle, quel que
 * soit le nom tapé ce jour-là. Pas de clé étrangère : l'ancienne fiche
 * n'existe plus, et la fiche gardée peut être fusionnée à son tour (on suit). */
export const personnelFusion = pgTable("personnel_fusion", {
  ancienId: integer().primaryKey(),
  gardeId: integer().notNull(),
  ancienNom: text().notNull().default(""),
  ancienMatricule: text().notNull().default(""),
  createdAt: timestamp().notNull().defaultNow(),
});

/** Catalogue des opérations de confection avec leur temps standard.
 *
 * Dans l'application d'origine, chaque saisie horaire retapait le libellé du
 * poste à la main : 509 variantes orthographiques pour un nombre d'opérations
 * bien plus faible. Le catalogue leur donne une orthographe et un SAM. */
export const operation = pgTable(
  "operation",
  {
    id: serial().primaryKey(),
    nom: text().notNull(),
    /** Temps standard en secondes. */
    sam: integer().notNull().default(0),
    archive: boolean().notNull().default(false),
    /** D'où vient le libellé : "" (inconnu, reprise), "import" (fichier),
     * "saisie" (capturé automatiquement en chaîne) ou "manuel". Sert à
     * distinguer le catalogue voulu de ce que la saisie a ramassé. */
    source: text().notNull().default(""),
  },
  (t) => [index("operation_archive_idx").on(t.archive)],
);

export const modele = pgTable("modele", {
  id: serial().primaryKey(),
  nom: text().notNull(),
  ref: text().notNull().default(""),
  client: text().notNull().default(""),
  sam: integer().notNull().default(1800),
  qte: integer().notNull().default(0),
  /** Commande PilotPro liée (nouveau) : permet de remonter la production GPAO
   * cumulée dans l'avancement de la commande. Null = modèle non relié. */
  commandeId: integer(),
  /** Prix de vente saisi À LA MAIN, utilisé pour valoriser la simulation quand
   * le modèle n'a pas de commande liée (ou commande sans prix). Par pièce,
   * dans la devise `prixManuelDevise`. */
  prixManuel: doublePrecision(),
  /** Devise du prix manuel : EUR | TND. Les prix saisis avant étaient en euros. */
  prixManuelDevise: text().notNull().default("EUR"),
  /** Modèle terminé, rangé : il disparaît des listes et du choix d'une
   * nouvelle journée, sans que rien ne soit supprimé. Un modèle produit une
   * fois par an sinon encombre l'écran onze mois sur douze. */
  archive: boolean().notNull().default(false),
  /** Effectif servant à estimer les pièces/heure dans la fiche modèle.
   * 0 = reprendre l'effectif de la première chaîne. */
  estimEff: integer().notNull().default(0),
  /** Pièces par paquet à la coupe pour ce modèle (suivi par paquets).
   * 0 = reprendre le réglage de l'usine (« gpao.taillePaquet », 25 par
   * défaut). Le cahier des charges interdit d'imposer 25 : certains modèles
   * se lient par 17 ou par 20. */
  taillePaquet: integer().notNull().default(0),
});

export const chaine = pgTable("chaine", {
  id: serial().primaryKey(),
  nom: text().notNull(),
  chef: text().notNull().default(""),
  /** Effectif de RÉFÉRENCE de la chaîne (nombre d'ouvriers prévus/affectés).
   * Distinct du nombre de fiches ouvrières (ouvriere) et de l'effectif présent
   * d'une journée (journee.effectif). Sert de valeur PROPOSÉE à la création
   * d'une journée sur cette chaîne — jamais celui d'une autre chaîne. */
  effectif: integer().notNull().default(0),
});

export const ouvriere = pgTable("ouvriere", {
  id: serial().primaryKey(),
  chaineId: integer()
    .notNull()
    .references(() => chaine.id, { onDelete: "cascade" }),
  nom: text().notNull(),
  poste: text().notNull().default(""),
  sam: integer().notNull().default(100),
  /** Rattachement au registre. Nul tant que l'ouvrière n'est pas reliée à un
   * matricule ; le QR de rendement en dépend. */
  personnelId: integer().references(() => personnel.id, { onDelete: "set null" }),
});

/** One production day. The sparse per-hour matrices are stored as jsonb keyed
 * by hour column (sortie) or by ouvriere id then hour (ops/opsSam/...). */
type OpDetail = { poste: string; sam: number; qte: number };
type Arret = { motif: string; secondes: number };

/** Une ligne de l'effectif figé d'une journée.
 *
 * `id` indexe les matrices `ops` / `ret` / `opsSam` / `opsPoste` / `opsDetail`.
 * Positif = l'identifiant de la ligne `ouvriere` recopiée ; négatif = une
 * ouvrière ajoutée pour cette journée seulement (renfort, remplaçante), qui
 * n'existe pas dans la chaîne. Les deux espaces ne peuvent pas se croiser,
 * `ouvriere.id` étant un serial. */
export type JourneeOuvriere = {
  id: number;
  nom: string;
  poste: string;
  sam: number;
  /** Rattachement au registre, recopié pour que l'historique survive à une
   * ouvrière qui change de chaîne ou dont on corrige l'orthographe. */
  personnelId?: number | null;
};

export const journee = pgTable("journee", {
  id: serial().primaryKey(),
  date: text().notNull(),
  chaineId: integer()
    .notNull()
    .references(() => chaine.id),
  modeleId: integer()
    .notNull()
    .references(() => modele.id),
  effectif: integer().notNull().default(0),
  /** Heures travaillées dans la journée. En décimal : une demi-journée ou une
   * journée écourtée valent 8,5 ou 8,25 h, et le rendement (dont c'est le
   * dénominateur) doit en tenir compte. Le nombre de colonnes horaires de
   * saisie, lui, reste entier — voir `cols`, dérivé de l'arrondi supérieur. */
  nbHeures: doublePrecision().notNull().default(8),
  cloture: boolean().notNull().default(false),
  objManuel: doublePrecision(),
  cols: jsonb().$type<string[]>().notNull().default([]),
  /** Effectif de la journée, figé au moment où elle est créée.
   *
   * Sans lui, une journée lisait l'effectif *courant* de sa chaîne : retirer
   * une ouvrière aujourd'hui réécrivait le rendement de toutes les journées
   * passées, et les clés de `ops` pointaient vers des lignes disparues. Un
   * tableau vide veut dire « journée d'avant ce champ » — la lecture retombe
   * alors sur `chaine.ouvrieres`, comme avant. */
  ouvrieres: jsonb().$type<JourneeOuvriere[]>().notNull().default([]),
  sortie: jsonb().$type<Record<string, number>>().notNull().default({}),
  ops: jsonb().$type<Record<number, Record<string, number | "RI" | "ABS">>>().notNull().default({}),
  ret: jsonb().$type<Record<number, number>>().notNull().default({}),
  opsSam: jsonb().$type<Record<number, Record<string, number>>>().notNull().default({}),
  opsPoste: jsonb().$type<Record<number, Record<string, string>>>().notNull().default({}),
  opsDetail: jsonb().$type<Record<number, Record<string, OpDetail[]>>>().notNull().default({}),
  arrets: jsonb().$type<Record<number, Arret[]>>().notNull().default({}),
  /** Numéros de PAQUETS travaillés, par ouvrière puis par heure.
   *
   * Facultatif : une journée sans rien ici se comporte exactement comme
   * avant. C'est un relevé de RECOUPEMENT — il ne compte jamais la
   * production, qui reste celle de `sortie` (voir lib/domain/paquets.ts). */
  paquets: jsonb().$type<Record<number, Record<string, number[]>>>().notNull().default({}),
});

/* ─────────── Relations ─────────── */
export const chaineRelations = relations(chaine, ({ many }) => ({
  ouvrieres: many(ouvriere),
  journees: many(journee),
}));
export const ouvriereRelations = relations(ouvriere, ({ one }) => ({
  chaine: one(chaine, { fields: [ouvriere.chaineId], references: [chaine.id] }),
  personne: one(personnel, { fields: [ouvriere.personnelId], references: [personnel.id] }),
}));
export const personnelRelations = relations(personnel, ({ many }) => ({
  affectations: many(ouvriere),
}));
export const modeleRelations = relations(modele, ({ many }) => ({
  journees: many(journee),
}));
export const journeeRelations = relations(journee, ({ one }) => ({
  chaine: one(chaine, { fields: [journee.chaineId], references: [chaine.id] }),
  modele: one(modele, { fields: [journee.modeleId], references: [modele.id] }),
}));
