/* Barèmes de mesures clients — dossiers techniques réels des donneurs d'ordre,
 * repris tels quels de PilotPro. Ils servent de référentiel de départ : les
 * inspections s'y apparient automatiquement par référence de modèle. */

export type BaremeSeed = {
  nom: string;
  client: string;
  refs: string[];
  tailles: string[];
  points: { label: string; tolerance: number; valeurs: Record<string, number> }[];
};

export const BAREMES_CLIENTS: BaremeSeed[] = [];
