/* Plain reference data (no "use client") — safe to import from server code and
   the seed script as well as the client store. */

/* Référentiel de facturation : vide au départ — les clients et façonniers se
   créent dans l'application (Clients, Façonniers). */
export const CLIENTS_DB: Record<string, { nom: string; adresse: string; livraison: string; marque: string }> = {};

export const CLIENT_NAMES: Record<string, string> = {};

export const FACONNIERS = ["Autre"];

export const MOIS_FR: Record<string, string> = {
  "01": "Janvier", "02": "Février", "03": "Mars", "04": "Avril", "05": "Mai", "06": "Juin",
  "07": "Juillet", "08": "Août", "09": "Septembre", "10": "Octobre", "11": "Novembre", "12": "Décembre",
};
