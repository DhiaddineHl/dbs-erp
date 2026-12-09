import { boolean, customType, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

/* ─────────── Ressources humaines (ex-PilotRH) ───────────
 *
 * PilotRH vivait dans une base SQLite à part : une table de pointage et un
 * gros « blob » JSON (fiches, réglages, congés, absences, discipline, notes…).
 * La fusion le range dans la base de PilotPro :
 *
 *   - les FICHES ne sont plus une liste à part : chaque salarié est une ligne
 *     de `personnel` (le registre que la GPAO utilisait déjà), complétée par
 *     les colonnes `rh_id` (l'identifiant « E001 » qui indexe le pointage) et
 *     `rh` (le reste de la fiche RH). Une seule fiche par personne, partout ;
 *   - le POINTAGE a sa table, une ligne par (jour, salarié), comme avant ;
 *   - les autres blocs (réglages horaires, congés, absences, documents,
 *     discipline, notes et sondages, pointeuse…) restent des documents JSON,
 *     une ligne par bloc dans `rh_meta`, avec le même contenu qu'avant : le
 *     moteur de calcul et les écrans RH les lisent tels quels. */

/** Une journée de pointage d'un salarié. Mêmes champs que PilotRH. */
export const rhPointage = pgTable(
  "rh_pointage",
  {
    d: date({ mode: "string" }).notNull(),
    /** Identifiant RH du salarié (`personnel.rh_id`). */
    emp: text().notNull(),
    statut: text().notNull().default("absent"),
    entree: text().notNull().default(""),
    sortie: text().notNull().default(""),
    /** Tous les badgeages du jour quand il y en a plus de deux. */
    punches: jsonb().$type<string[] | null>(),
    /** Heures forcées à la main (minutes). */
    hM: integer(),
    /** Heures supplémentaires forcées à la main (minutes). */
    hsM: integer(),
    /** Journée corrigée à la main : JAMAIS écrasée par un import. */
    manuel: boolean().notNull().default(false),
    /** import | manuel | conge | calendrier | restauration | … */
    src: text(),
    maj: timestamp({ withTimezone: true }).notNull().defaultNow(),
    par: text().notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.d, t.emp] }), index("rh_pointage_emp_d_idx").on(t.emp, t.d)],
);

/** Blocs de données RH (un document JSON par clé). */
export const rhMeta = pgTable("rh_meta", {
  k: text().primaryKey(),
  v: jsonb().notNull(),
  maj: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Journal d'audit RH (inspection du travail, vérifications). */
export const rhAudit = pgTable(
  "rh_audit",
  {
    id: serial().primaryKey(),
    ts: timestamp({ withTimezone: true }).notNull().defaultNow(),
    qui: text().notNull().default(""),
    role: text().notNull().default(""),
    ip: text().notNull().default(""),
    action: text().notNull().default(""),
  },
  (t) => [index("rh_audit_ts_idx").on(t.ts)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** Photo d'un salarié (petite image, gardée en base : pas de dépendance au
 * stockage objet pour le trombinoscope). */
export const rhPhoto = pgTable("rh_photo", {
  emp: text().primaryKey(),
  mime: text().notNull().default("image/jpeg"),
  data: bytea().notNull(),
  maj: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Sauvegardes RH complètes (fiches + pointages + blocs), compressées. */
export const rhSauvegarde = pgTable("rh_sauvegarde", {
  id: serial().primaryKey(),
  ts: timestamp({ withTimezone: true }).notNull().defaultNow(),
  motif: text().notNull().default("auto"),
  taille: integer().notNull().default(0),
  pointages: integer().notNull().default(0),
  contenu: bytea().notNull(),
});
