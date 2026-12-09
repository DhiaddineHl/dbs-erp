ALTER TABLE "facture_ligne" ALTER COLUMN "qte" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "devise" text DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "taxes" jsonb;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "colis" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "client_adresse" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "client_mf" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facture" ADD COLUMN "livraison" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "client" ADD COLUMN "mf" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "client" ADD COLUMN "devise" text DEFAULT '' NOT NULL;