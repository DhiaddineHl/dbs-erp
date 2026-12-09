"use client";

import { definirSociete, type Societe } from "@/lib/societe";

/* Dépose la fiche société pour les impressions générées dans le navigateur
 * (factures, relances, listes de commandes). Rendu pendant le rendu : la
 * valeur est en place avant le premier clic sur « Imprimer ». */
export function SocieteInit({ societe }: { societe: Societe }) {
  definirSociete(societe);
  return null;
}
