/* Heures d'une journée de production déjà ouverte.
 *
 * Une journée peut avoir été ouverte avec le mauvais nombre d'heures (par
 * exemple 8,25 h un samedi où l'atelier ne travaille que 5 h). On doit pouvoir
 * corriger ce nombre sans toucher aux saisies : l'objectif du jour
 * (Obj/H × nbHeures) et le rendement se recalculent d'eux-mêmes.
 *
 * Le nombre de colonnes horaires suit l'arrondi SUPÉRIEUR des heures (comme à
 * la création), mais on ne retire jamais une colonne qui porte déjà une
 * saisie : les totaux se calculent sur `cols`, une colonne retirée ferait
 * disparaître sa production. */

export const HEURES_MIN = 0.5;
export const HEURES_MAX = 16;

/** Lit une saisie d'heures (« 5 », « 8,25 », « 8.5 »). null si invalide. */
export function lireHeures(saisie: string | number): number | null {
  const n = typeof saisie === "number" ? saisie : Number(String(saisie).trim().replace(",", "."));
  if (!Number.isFinite(n) || n < HEURES_MIN || n > HEURES_MAX) return null;
  return Math.round(n * 100) / 100;
}

/** Ce qu'il faut d'une journée pour savoir quelles colonnes portent une saisie. */
export type SaisiesJournee = {
  cols: string[];
  sortie?: Record<string, unknown> | null;
  ops?: Record<string | number, Record<string, unknown>> | null;
  opsSam?: Record<string | number, Record<string, unknown>> | null;
  opsPoste?: Record<string | number, Record<string, unknown>> | null;
  opsDetail?: Record<string | number, Record<string, unknown>> | null;
  paquets?: Record<string | number, Record<string, unknown>> | null;
};

const rempli = (v: unknown) => {
  if (v === undefined || v === null || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
};

/** Numéro (1, 2, …) de la dernière colonne horaire qui porte une saisie, 0 si aucune. */
export function derniereColonneSaisie(j: SaisiesJournee): number {
  const numero = (col: string) => {
    const m = /^H(\d+)$/.exec(col);
    return m ? Number(m[1]) : 0;
  };
  let max = 0;
  const voir = (col: string, v: unknown) => {
    if (rempli(v)) max = Math.max(max, numero(col));
  };
  for (const [col, v] of Object.entries(j.sortie ?? {})) voir(col, v);
  for (const matrice of [j.ops, j.opsSam, j.opsPoste, j.opsDetail, j.paquets]) {
    for (const ligne of Object.values(matrice ?? {})) {
      for (const [col, v] of Object.entries(ligne ?? {})) voir(col, v);
    }
  }
  return max;
}

/** Colonnes horaires d'une journée après changement de ses heures. */
export function colonnesPourHeures(nbHeures: number, j: SaisiesJournee): string[] {
  const n = Math.max(1, Math.ceil(nbHeures), derniereColonneSaisie(j));
  return Array.from({ length: n }, (_, i) => `H${i + 1}`);
}
