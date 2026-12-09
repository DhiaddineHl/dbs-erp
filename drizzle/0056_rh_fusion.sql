CREATE TABLE "rh_audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"qui" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"action" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rh_meta" (
	"k" text PRIMARY KEY NOT NULL,
	"v" jsonb NOT NULL,
	"maj" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rh_photo" (
	"emp" text PRIMARY KEY NOT NULL,
	"mime" text DEFAULT 'image/jpeg' NOT NULL,
	"data" "bytea" NOT NULL,
	"maj" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rh_pointage" (
	"d" date NOT NULL,
	"emp" text NOT NULL,
	"statut" text DEFAULT 'absent' NOT NULL,
	"entree" text DEFAULT '' NOT NULL,
	"sortie" text DEFAULT '' NOT NULL,
	"punches" jsonb,
	"h_m" integer,
	"hs_m" integer,
	"manuel" boolean DEFAULT false NOT NULL,
	"src" text,
	"maj" timestamp with time zone DEFAULT now() NOT NULL,
	"par" text DEFAULT '' NOT NULL,
	CONSTRAINT "rh_pointage_d_emp_pk" PRIMARY KEY("d","emp")
);
--> statement-breakpoint
CREATE TABLE "rh_sauvegarde" (
	"id" serial PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"motif" text DEFAULT 'auto' NOT NULL,
	"taille" integer DEFAULT 0 NOT NULL,
	"pointages" integer DEFAULT 0 NOT NULL,
	"contenu" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "personnel" ADD COLUMN "rh_id" text;--> statement-breakpoint
ALTER TABLE "personnel" ADD COLUMN "rh" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "rh_audit_ts_idx" ON "rh_audit" USING btree ("ts");--> statement-breakpoint
CREATE INDEX "rh_pointage_emp_d_idx" ON "rh_pointage" USING btree ("emp","d");--> statement-breakpoint
ALTER TABLE "personnel" ADD CONSTRAINT "personnel_rhId_unique" UNIQUE("rh_id");--> statement-breakpoint
-- Fusion PilotRH : retrouver un salarié par le jeton de sa carte QR RH.
CREATE INDEX "personnel_rh_token_idx" ON "personnel" ((rh->>'token'));--> statement-breakpoint
-- Rôle « Ressources humaines » : le module RH et le registre du personnel,
-- rien de la production ni de la facturation.
INSERT INTO "role" ("key", "label", "color", "builtin") VALUES ('rh', 'Ressources humaines', '#0b7373', false)
  ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permission" ("role", "module_id", "allowed")
SELECT 'rh', m, false FROM unnest(ARRAY['cockpit','stats','tracabilite','clients','commandes','facon','portails','dt','modelisme','nomen','magtissu','magfour','coupe','paquets','planning','planfacon','suivi_st','gpao_prod','operations','qrouv','br','magasin','prevexport','bl','factures','grand_livre','archives','qc','journal','parametres']) AS m
  ON CONFLICT DO NOTHING;
