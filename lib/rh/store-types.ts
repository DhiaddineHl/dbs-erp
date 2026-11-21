/** Enregistrement d'une journée tel que l'interface RH le manipule. */
export type RecPointage = {
  statut: string;
  entree: string;
  sortie: string;
  punches?: string[];
  hM?: number;
  hsM?: number;
  manuel?: 1;
  src?: string;
};

