/* Analyse IA horaire de l'atelier — préparation des données (logique pure).
 *
 * Ce module construit ce qui est envoyé à Claude chaque heure, sans appeler
 * l'API (voir lib/services/analyse-ia.ts) :
 *
 *   - la PARTIE STABLE, mise en cache côté API : pour chaque chaîne, le modèle
 *     en cours et sa gamme opératoire telle que l'atelier la tient — les postes
 *     dans l'ordre de la chaîne, leur temps standard (SAM, secondes), qui les
 *     tient ; elle ne change pas d'une heure à l'autre ;
 *   - la PARTIE DE L'HEURE : production de la dernière heure saisie, cumul du
 *     jour, ouvrières sous le seuil d'annonce (calculées ici, pas par l'IA,
 *     pour que les noms annoncés soient toujours exacts) et l'analyse
 *     d'équilibrage déjà faite par PilotPro, comme repère.
 *
 * L'ordre des postes est celui de l'effectif de la chaîne (fiche chaîne ou
 * effectif figé de la journée). */

import { equilibrage } from "./equilibrage";
import { analyseDesequilibre, lignesEquilibrage, posteDominant, type JourneeGpao } from "./alertes-gpao";
import { annonceChaine, derniereHeureSaisie } from "./annonce-vocale";
import { gagneHeure, heureTravaillee, qteHeure, samHeure, type OuvriereBrute } from "./rendement";

export type ChaineAnalyse = {
  journeeId: number;
  chaine: string;
  modele: { nom: string; ref: string; client: string; samTotal: number };
  journee: JourneeGpao & { sortie?: Record<string, number>; nbHeures?: number; objManuel?: number | null };
  roster: OuvriereBrute[];
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Gamme d'une chaîne : la partie stable du message. */
export function gammeChaine(c: ChaineAnalyse) {
  return {
    chaine: c.chaine,
    modele: c.modele.nom,
    reference: c.modele.ref,
    client: c.modele.client,
    sam_modele_secondes: c.modele.samTotal,
    effectif: c.roster.length,
    postes_dans_l_ordre: c.roster.map((o, i) => ({
      rang: i + 1,
      poste: o.poste || "—",
      sam_secondes: o.sam,
      objectif_pieces_heure: o.sam > 0 ? Math.round(3600 / o.sam) : null,
      ouvriere: o.nom.trim(),
    })),
  };
}

/** Production de l'heure et du jour : la partie variable du message. */
export function productionChaine(c: ChaineAnalyse, seuil: number, ecartPoste: number, seuilEquilibrage: number) {
  const j = c.journee;
  const col = derniereHeureSaisie(j, c.roster);
  const effectif = c.roster.length;
  const objectifChaineHeure =
    j.objManuel && j.objManuel > 0 ? j.objManuel : c.modele.samTotal > 0 ? Math.round((effectif * 3600) / c.modele.samTotal) : null;
  const sortieParHeure = Object.fromEntries((j.cols ?? []).map((h) => [h, j.sortie?.[h] ?? 0]));

  const parOuvriere = c.roster.map((o) => {
    let heures = 0;
    let gagne = 0;
    let pieces = 0;
    for (const h of j.cols ?? []) {
      if (heureTravaillee(j, o.id, h)) heures++;
      gagne += gagneHeure(j, o, h);
      pieces += qteHeure(j, o.id, h);
    }
    const travailleHeure = col ? heureTravaillee(j, o.id, col) : false;
    const marqueur = col ? j.ops?.[o.id]?.[col] : undefined;
    return {
      ouvriere: o.nom.trim(),
      poste_de_l_heure: (col && (j.opsPoste?.[o.id]?.[col] || posteDominant(j, o.id))) || o.poste || "—",
      heure: col
        ? {
            pieces: qteHeure(j, o.id, col),
            objectif: (() => {
              const s = samHeure(j, o, col);
              return s > 0 ? Math.round(3600 / s) : null;
            })(),
            rendement_pct: travailleHeure ? Math.round((gagneHeure(j, o, col) / 3600) * 100) : null,
            statut: marqueur === "ABS" ? "absente" : marqueur === "RI" ? "hors objectif (RI)" : travailleHeure ? "saisie" : "non saisie",
          }
        : null,
      jour: { heures_saisies: heures, pieces, rendement_pct: heures > 0 ? Math.round((gagne / (heures * 3600)) * 100) : null },
      retouches_jour: Number(j.ret?.[o.id] ?? 0) || 0,
    };
  });

  const annonce = annonceChaine(j, c.roster, c.chaine, seuil, col);
  const eq = equilibrage(lignesEquilibrage(j, c.roster));
  const des = analyseDesequilibre(eq, ecartPoste, seuilEquilibrage);

  return {
    chaine: c.chaine,
    derniere_heure_saisie: col,
    objectif_chaine_pieces_heure: objectifChaineHeure,
    sortie_chaine_par_heure: sortieParHeure,
    sortie_chaine_jour: Object.values(sortieParHeure).reduce((a, b) => a + b, 0),
    ouvrieres: parOuvriere,
    a_annoncer_sous_seuil: (annonce?.personnes ?? []).map((p) => ({ ouvriere: p.nom, rendement_pct: p.rendement, objectif: p.objectif })),
    reperes_pilotpro: {
      goulot_du_jour: eq.goulot?.poste ?? null,
      debit_chaine_pieces_heure: eq.debitChaine,
      indice_equilibrage_pct: eq.tauxEquilibrage,
      postes_sous_la_moyenne: (des?.sousMoyenne ?? []).map((p) => ({ poste: p.poste, debit: p.debit, ecart_pct: p.ecartPct })),
      postes_au_dessus: (des?.surMoyenne ?? []).map((p) => ({ poste: p.poste, debit: p.debit, ecart_pct: p.ecartPct })),
      debit_par_poste: eq.postes.map((p) => ({ poste: p.poste, effectif: p.effectif, debit: r1(p.debit) })),
    },
  };
}

/** Empreinte de ce qui a été saisi : une nouvelle analyse n'est demandée que
 * quand une nouvelle heure a été saisie sur au moins une chaîne. */
export function empreinte(chaines: ChaineAnalyse[]): string {
  return chaines
    .map((c) => `${c.journeeId}:${derniereHeureSaisie(c.journee, c.roster) ?? "-"}`)
    .sort()
    .join("|");
}

/* ─────────── consignes (partie stable, mise en cache) ─────────── */

export const CONSIGNES_IA = `Tu es l'agent méthodes de l'atelier de confection de STE DBS FASHION (Nabeul, Tunisie), prêt-à-porter féminin haut de gamme, usine certifiée SMETA et BSCI.

Chaque heure, PilotPro t'envoie, pour chaque chaîne en production :
1. la gamme opératoire telle que l'atelier la tient : les postes dans l'ordre de la chaîne, leur temps standard (SAM, en secondes), l'objectif horaire qui en découle (3600 ÷ SAM) et l'ouvrière qui tient le poste ;
2. la production de la dernière heure saisie et le cumul du jour, par ouvrière et pour la chaîne ;
3. la liste « a_annoncer_sous_seuil » : les ouvrières dont le rendement de l'heure est sous le seuil fixé par la direction ;
4. des repères calculés par PilotPro (goulot du jour, débit par poste, indice d'équilibrage).

Ce que tu fais :
- Raisonne sur la gamme, pas seulement sur les pourcentages : un poste qui débite moins que le besoin de la chaîne est un goulot ; quand un poste en amont produit plus que le poste suivant, du stock s'accumule entre les deux ; un poste en aval qui produit peu peut simplement manquer de travail.
- Propose au plus deux actions concrètes et réalistes : qui peut aider qui (une ouvrière dont le poste est en avance et dont l'opération est proche), un renfort, un contrôle de machine, une vérification du temps standard s'il paraît faux.
- Ne t'appuie que sur les chiffres reçus. N'invente ni nom, ni poste, ni chiffre. Si une heure n'est pas saisie ou si les données sont trop maigres, dis-le simplement.

Ce que tu rends :
- "annonce" : le texte lu à voix haute dans l'atelier par les haut-parleurs, en dialecte tunisien (derja), écrit en lettres arabes. Phrases courtes, faciles à prononcer par une synthèse vocale. Commence par la chaîne concernée. Annonce par leur nom TOUTES les ouvrières de « a_annoncer_sous_seuil » avec leur objectif en pièces par heure, en écrivant les noms exactement comme reçus. Ton respectueux, calme et encourageant : jamais de mot qui humilie ou qui juge (pas de « faible », « lente », « mauvaise », pas de comparaison entre personnes, pas de pourcentage individuel). Tu peux dire une action d'équilibrage en une phrase. Termine par un remerciement court (par exemple « يعطيكم الصحة »). 90 mots au plus pour tout l'atelier. Si personne n'est sous le seuil et que la chaîne est équilibrée, une ou deux phrases d'encouragement suffisent.
- "resume_direction" : pour le directeur, en français, 3 à 6 phrases courtes : où est le goulot, où le stock s'accumule, ce que tu conseilles et pourquoi, avec les chiffres utiles.
- "goulots" : la liste des postes qui freinent, un par chaîne au plus.`;
