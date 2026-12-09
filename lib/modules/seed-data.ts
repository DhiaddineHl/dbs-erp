/* Données de démonstration des modules opérationnels — vides pour Lassanis Tunisie :
 * la base démarre vierge. Importé seulement par le script de seed. */
import type { client, commande, faconnier } from "@/lib/db/schema";

export const CLIENTS: (typeof client.$inferInsert)[] = [];

export const FACONNIERS: (typeof faconnier.$inferInsert)[] = [];

export const COMMANDES: (Omit<typeof commande.$inferInsert, "clientId" | "faconnierId" | "chaineId"> & {
  client: string;
  faconnier: string | null;
  chaine: string | null;
})[] = [];
