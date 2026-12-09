"use client";

import { useSyncExternalStore } from "react";

/* Écrans RH ouverts au compte connecté. L'application RH (dans son cadre)
 * connaît le niveau RH du compte et l'annonce au démarrage par postMessage :
 * le menu de PilotPro n'affiche alors que les sous-liens qu'elle ouvrirait
 * elle-même (« Sécurité & accès » est réservé). Tant qu'elle n'a rien dit,
 * tous les sous-liens sont montrés — le serveur garde les données de toute
 * façon. */

let vues: string[] | null = null;
const abonnes = new Set<() => void>();

export function annoncerVuesRh(liste: string[]) {
  vues = liste;
  abonnes.forEach((f) => f());
}

export function useVuesRh() {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => vues,
    () => null,
  );
}
