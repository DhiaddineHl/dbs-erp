import type { PagePdf } from "../extraction/pdf";
import { dossierVide, type DossierExtrait } from "../modele";

/* EMPLACEMENT RÉSERVÉ — analyse assistée par IA locale (Ollama,
 * http://localhost:11434), pour les seuls formats INCONNUS.
 *
 * Pas encore développé. Le contrat est déjà fixé :
 *  - entrée : les pages positionnelles (ou la grille Excel) du dossier ;
 *  - sortie : un DossierExtrait, exactement comme un analyseur « code » ;
 *  - chaque valeur proposée par l'IA portera une alerte « info » ia_proposition
 *    et TOUTES les lignes resteront à valider à la main, comme pour les
 *    autres formats — rien n'est enregistré sans validation humaine ;
 *  - jamais utilisé pour un client connu : la détection du format passe
 *    d'abord par les signatures (detection.ts), à fiabilité 100 %.
 *
 * Réglage prévu : variable d'environnement DT_OLLAMA_URL (vide = désactivé). */

export const VERSION_IA = "ia/0";

export function iaDisponible(): boolean {
  return false;
}

export async function analyserParIa(pages: PagePdf[]): Promise<DossierExtrait> {
  const d = dossierVide("inconnu", VERSION_IA);
  const lues = pages.length ? ` (${pages.length} page(s) lue(s))` : "";
  d.alertes.push({
    niveau: "bloquant",
    code: "format_inconnu",
    onglet: "general",
    message: `Format de dossier non reconnu${lues} (ni Centric, ni AMI, ni Gérard Darel). L'analyse assistée par IA locale (Ollama) est prévue mais pas encore activée : saisir la nomenclature et les mesures à la main, ou transmettre le dossier pour qu'un analyseur soit ajouté.`,
  });
  return d;
}
