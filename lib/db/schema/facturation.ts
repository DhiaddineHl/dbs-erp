import { relations } from "drizzle-orm";
import {
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { commande } from "./commande";
import { client, faconnier } from "./referentiel";

/* Reference data (client, faconnier) now lives in schema/referentiel.ts —
 * it is shared with the commandes and no longer facturation-specific. */

/* ─────────── Invoices ─────────── */
export const facture = pgTable(
  "facture",
  {
    id: serial().primaryKey(),
    num: text().notNull(), // business number, e.g. "01/2026"
    type: text().notNull(), // facture | avoir | proforma
    date: text().notNull(), // ISO yyyy-mm-dd
    clientKey: text().references(() => client.key),
    marque: text().notNull().default(""),
    clientRaw: text().notNull().default(""),
    pieces: integer().notNull().default(0),
    total: doublePrecision().notNull().default(0),
    fournitures: doublePrecision().notNull().default(0),
    poids: text().notNull().default(""),
    mp: text().notNull().default(""),
    incoterm: text().notNull().default(""),
    paiement: text().notNull().default(""),
    matieres: jsonb().$type<string[]>().notNull().default([]),
    /* ── modèle de facture Lassanis : devise, taxes tunisiennes, client figé ── */
    devise: text().notNull().default("EUR"),
    /** FODEC, TVA, droit de timbre, mention d'exonération (null = facture export sans taxes). */
    taxes: jsonb().$type<{ fodecOn: boolean; fodecTaux: number; tva: number; tvaSurFodec: boolean; timbreOn: boolean; timbre: number; exoneration: string }>(),
    colis: text().notNull().default(""),
    /** Client tel qu'imprimé sur la facture (copie : une facture ne change plus). */
    clientAdresse: text().notNull().default(""),
    clientMf: text().notNull().default(""),
    livraison: text().notNull().default(""),
    // Soft delete: null = active. Set when "deleted" in the registre so the
    // "restore" UX keeps working without losing data.
    deletedAt: timestamp(),
  },
  (t) => [unique("facture_num_type").on(t.num, t.type)],
);

export const factureLigne = pgTable("facture_ligne", {
  id: serial().primaryKey(),
  factureId: integer()
    .notNull()
    .references(() => facture.id, { onDelete: "cascade" }),
  idx: integer().notNull(),
  modele: text().notNull().default(""),
  desig: text().notNull().default(""),
  ref: text().notNull().default(""),
  couleur: text().notNull().default(""),
  qte: doublePrecision().notNull().default(0),
  pu: doublePrecision().notNull().default(0),
  mt: doublePrecision().notNull().default(0),
});

export const factureExtra = pgTable("facture_extra", {
  id: serial().primaryKey(),
  factureId: integer()
    .notNull()
    .references(() => facture.id, { onDelete: "cascade" }),
  label: text().notNull(),
  mt: doublePrecision().notNull().default(0),
});

/** Per-line production-cost entry (the "marges" data: where it was made + cost). */
export const factureCostLine = pgTable(
  "facture_cost_line",
  {
    id: serial().primaryKey(),
    factureId: integer()
      .notNull()
      .references(() => facture.id, { onDelete: "cascade" }),
    lineIdx: integer().notNull(),
    lieu: text().notNull().default(""), // "" | interne | faconnier
    faconnier: text().notNull().default(""),
    cout: doublePrecision(), // null = not entered
  },
  (t) => [unique("cost_line_facture_idx").on(t.factureId, t.lineIdx)],
);

/* ─────────── Relations ─────────── */
/* Declared here rather than in referentiel.ts because this file is the only
 * one that can see both the invoices and the commandes. */
export const clientRelations = relations(client, ({ many }) => ({
  factures: many(facture),
  commandes: many(commande),
}));
export const faconnierRelations = relations(faconnier, ({ many }) => ({
  commandes: many(commande),
}));
export const factureRelations = relations(facture, ({ one, many }) => ({
  client: one(client, { fields: [facture.clientKey], references: [client.key] }),
  lignes: many(factureLigne),
  extras: many(factureExtra),
  costLines: many(factureCostLine),
}));
export const factureLigneRelations = relations(factureLigne, ({ one }) => ({
  facture: one(facture, { fields: [factureLigne.factureId], references: [facture.id] }),
}));
export const factureExtraRelations = relations(factureExtra, ({ one }) => ({
  facture: one(facture, { fields: [factureExtra.factureId], references: [facture.id] }),
}));
export const factureCostLineRelations = relations(factureCostLine, ({ one }) => ({
  facture: one(facture, { fields: [factureCostLine.factureId], references: [facture.id] }),
}));
