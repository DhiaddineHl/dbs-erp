CREATE TABLE "dt_import" (
	"id" serial PRIMARY KEY NOT NULL,
	"modele_cle" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"format" text NOT NULL,
	"analyseur" text NOT NULL,
	"nature" text DEFAULT 'pdf' NOT NULL,
	"nom_fichier" text NOT NULL,
	"hash" text,
	"statut" text DEFAULT 'brouillon' NOT NULL,
	"extrait" jsonb NOT NULL,
	"corrige" jsonb,
	"acquittees" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cree_par" text DEFAULT '' NOT NULL,
	"cree_le" timestamp DEFAULT now() NOT NULL,
	"maj_le" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dt_import_fichier" (
	"id" serial PRIMARY KEY NOT NULL,
	"import_id" integer NOT NULL,
	"hash" text NOT NULL,
	"nom" text NOT NULL,
	"role" text DEFAULT 'source' NOT NULL,
	"taille" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dt_validation" (
	"id" serial PRIMARY KEY NOT NULL,
	"import_id" integer NOT NULL,
	"onglet" text NOT NULL,
	"par" text NOT NULL,
	"par_id" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"le" timestamp DEFAULT now() NOT NULL,
	"nb_lignes" integer DEFAULT 0 NOT NULL,
	"resume" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "modele_fiche" (
	"modele_cle" text PRIMARY KEY NOT NULL,
	"client" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"nom" text DEFAULT '' NOT NULL,
	"saison" text DEFAULT '' NOT NULL,
	"famille" text DEFAULT '' NOT NULL,
	"sous_famille" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"composition" text DEFAULT '' NOT NULL,
	"tailles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"taille_base" text DEFAULT '' NOT NULL,
	"import_courant_id" integer,
	"maj_par" text DEFAULT '' NOT NULL,
	"maj_le" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "modele_vigilance" (
	"id" serial PRIMARY KEY NOT NULL,
	"modele_cle" text NOT NULL,
	"categorie" text DEFAULT 'consigne' NOT NULL,
	"texte" text NOT NULL,
	"auteur" text DEFAULT '' NOT NULL,
	"date" text DEFAULT '' NOT NULL,
	"mesure" jsonb,
	"page" integer,
	"dt_import_id" integer,
	"actif" boolean DEFAULT true NOT NULL,
	"ordre" integer DEFAULT 0 NOT NULL,
	"cree_le" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "qte_par_taille" jsonb;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "code" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "reference" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "couleur" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "laize" double precision;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "partie" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "emplacement" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "commentaire" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fourniture_nomenclature" ADD COLUMN "dt_import_id" integer;--> statement-breakpoint
ALTER TABLE "qc_bareme" ADD COLUMN "modele_cle" text;--> statement-breakpoint
ALTER TABLE "qc_bareme" ADD COLUMN "dt_import_id" integer;--> statement-breakpoint
ALTER TABLE "qc_bareme" ADD COLUMN "taille_base" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "qc_bareme_point" ADD COLUMN "tol_moins" double precision;--> statement-breakpoint
ALTER TABLE "qc_bareme_point" ADD COLUMN "code" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "qc_mesure" ADD COLUMN "tol_moins" double precision;--> statement-breakpoint
ALTER TABLE "dt_import" ADD CONSTRAINT "dt_import_hash_fichier_hash_fk" FOREIGN KEY ("hash") REFERENCES "public"."fichier"("hash") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dt_import_fichier" ADD CONSTRAINT "dt_import_fichier_import_id_dt_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."dt_import"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dt_import_fichier" ADD CONSTRAINT "dt_import_fichier_hash_fichier_hash_fk" FOREIGN KEY ("hash") REFERENCES "public"."fichier"("hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dt_validation" ADD CONSTRAINT "dt_validation_import_id_dt_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."dt_import"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modele_vigilance" ADD CONSTRAINT "modele_vigilance_dt_import_id_dt_import_id_fk" FOREIGN KEY ("dt_import_id") REFERENCES "public"."dt_import"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dt_import_modele_idx" ON "dt_import" USING btree ("modele_cle");--> statement-breakpoint
CREATE INDEX "dt_import_fichier_imp_idx" ON "dt_import_fichier" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "dt_validation_imp_idx" ON "dt_validation" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "modele_vigilance_cle_idx" ON "modele_vigilance" USING btree ("modele_cle");