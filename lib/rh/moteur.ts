import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

/* Le moteur de calcul de PilotRH (heures, retards, heures supplémentaires,
 * pauses, jours fériés) est UN fichier JavaScript, partagé par l'écran RH et
 * l'espace salarié — c'est ce qui garantit qu'une ouvrière lit sur son
 * téléphone exactement les heures envoyées au comptable.
 *
 * Le serveur de PilotPro (GPAO, alertes) en a besoin aussi : plutôt que d'en
 * écrire une deuxième version qui finirait par diverger, il charge le même
 * fichier dans un bac à sable. */

export type Metriques = {
  statut: string;
  worked?: boolean;
  heures?: number;
  retard?: number;
  hs?: number;
  late?: boolean;
  revue?: boolean;
  motifRevue?: string;
};

export type Moteur = {
  metrics: (rec: unknown, ds: string) => Metriques;
  estOuvre: (ds: string) => boolean;
  ferieFor: (ds: string) => unknown;
  arrondirTotal: (min: number) => number;
};

type Coeur = {
  normalizeSettings: (s: unknown) => unknown;
  makeEngine: (get: () => unknown) => Moteur & { invalidate: () => void };
  statutLabel: (st: string, sexe?: string) => string;
  bilanAssiduite: (...a: unknown[]) => unknown;
};

let coeur: Coeur | null = null;

export function chargerCoeur(): Coeur {
  if (coeur) return coeur;
  const fichier = path.join(process.cwd(), "public", "rh-app", "assets", "pilotrh-core.js");
  const code = readFileSync(fichier, "utf8");
  const bac: Record<string, unknown> = { console };
  vm.createContext(bac);
  vm.runInContext(code, bac, { filename: "pilotrh-core.js" });
  coeur = bac.PilotRHCore as Coeur;
  if (!coeur?.makeEngine) throw new Error("Moteur PilotRH introuvable");
  return coeur;
}

export function moteur(reglages: unknown): Moteur {
  const c = chargerCoeur();
  const s = c.normalizeSettings(reglages);
  return c.makeEngine(() => s);
}

export function libelleStatut(st: string, sexe?: string): string {
  return chargerCoeur().statutLabel(st, sexe);
}
