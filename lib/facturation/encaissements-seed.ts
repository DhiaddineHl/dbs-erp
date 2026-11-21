/* État d'encaissement de départ, repris de l'application du client.
 *
 * Celle-ci ne stockait pas les factures soldées : elle tenait la liste inverse,
 * `PENDING_INIT`, et considérait comme réglée toute facture absente de cette
 * liste. On reproduit la même vérité, mais explicitement — chaque facture
 * soldée reçoit son règlement, ce qui rend la balance âgée et les relances
 * exactes dès la première ouverture. */

/** Numéros de facture (partie avant « /2026 ») restées impayées. */
export const FACTURES_IMPAYEES = new Set<string>([]);

/** Comptes bancaires réellement utilisés par le client, puis les usuels. */
export const COMPTES_BANCAIRES: string[] = [];

/** Taux de conversion EUR → TND en vigueur dans la sauvegarde du client. */
export const TAUX_EUR_INITIAL = 3.34;

/** Fournisseurs de démonstration du grand livre. Les 165 comptes réels du
 * client seront repris par l'import de la phase 7 ; ceux-ci servent à ce que le
 * module soit utilisable et l'échéancier lisible sur une base neuve. */
export const FOURNISSEURS_DEMO: {
  nom: string;
  categorie: string;
  devise: string;
  transactions: { jours: number; libelle: string; debit: number; credit: number }[];
}[] = [];
