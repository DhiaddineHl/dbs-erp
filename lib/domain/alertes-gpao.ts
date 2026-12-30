/* Alertes GPAO — ouvrières à rendement faible et chaînes mal équilibrées.
 *
 * Logique pure (sans base ni React), partagée par l'écran Alertes, la pastille
 * du menu et l'écran GPAO, pour que tout le monde voie les mêmes chiffres.
 *
 *   1. RENDEMENT FAIBLE — une ouvrière dont le rendement du jour est sous le
 *      seuil d'alerte de l'atelier (gpao.seuilAlerte, 65 % par défaut : le
 *      même qu'à la TV et sur le portail QR). On regarde aussi ses dernières
 *      journées : sous le seuil plusieurs fois de suite, ce n'est plus un
 *      mauvais jour mais un poste à revoir (formation, machine, SAM).
 *
 *   2. DÉSÉQUILIBRE DE CHAÎNE — on compare le débit (pièces/h) de chaque poste
 *      à la moyenne des postes de la chaîne. Un poste nettement SOUS la
 *      moyenne est un goulot (il freine toute la chaîne) ; un poste nettement
 *      AU-DESSUS attend du travail (une personne pourrait renforcer le goulot).
 *      L'écart toléré est réglable (gpao.seuilEcartPoste, 25 % par défaut),
 *      ainsi que l'indice d'équilibrage minimum (gpao.seuilEquilibrage, 75 %).
 *
 * L'alerte ne juge personne : elle dit au chef de chaîne qui aller voir. */

import { equilibrage, type Equilibrage, type OuvrierePoste } from "./equilibrage";
import { mesureJour, type LigneEffectif } from "./rendement-personne";
import { qteHeure, heureTravaillee, type JourneeBrute } from "./rendement";

/* ─────────── réglages ─────────── */

/** Écart toléré du débit d'un poste par rapport à la moyenne des postes (%). */
export const CLE_ECART_POSTE = "gpao.seuilEcartPoste";
export const ECART_POSTE_DEFAUT = 25;
/** Indice d'équilibrage de chaîne en dessous duquel on alerte (%). */
export const CLE_SEUIL_EQUILIBRAGE = "gpao.seuilEquilibrage";
export const SEUIL_EQUILIBRAGE_DEFAUT = 75;
/** Fenêtre d'actualité : seule la dernière journée de chaque chaîne datant de
 * moins de N jours alerte — une journée ancienne n'est plus « à traiter ». */
export const FENETRE_JOURS = 3;
/** Récurrence : sur ses N dernières journées, combien sous le seuil. */
export const RECURRENCE_JOURS = 5;
export const RECURRENCE_MINI = 3;

export type ReglagesAlertesGpao = {
  /** Seuil de rendement d'une ouvrière (%). */
  seuilRendement: number;
  /** Écart d'un poste à la moyenne des postes (%). */
  ecartPoste: number;
  /** Indice d'équilibrage minimum (%). */
  seuilEquilibrage: number;
};

const borne = (v: unknown, min: number, max: number, defaut: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.max(min, Math.min(max, n)) : defaut;
};
export const normaliserEcartPoste = (v: unknown) => borne(v, 5, 200, ECART_POSTE_DEFAUT);
export const normaliserSeuilEquilibrage = (v: unknown) => borne(v, 10, 100, SEUIL_EQUILIBRAGE_DEFAUT);

/* ─────────── équilibrage d'une journée ─────────── */

export type JourneeGpao = JourneeBrute & {
  opsPoste?: Record<number, Record<string, string>>;
};

/** Poste tenu le plus souvent dans la journée (parmi les heures saisies). */
export function posteDominant(j: JourneeGpao, ouvId: number): string {
  const compte = new Map<string, number>();
  for (const col of j.cols ?? []) {
    const p = j.opsPoste?.[ouvId]?.[col];
    if (p) compte.set(p, (compte.get(p) ?? 0) + 1);
    const dt = j.opsDetail?.[ouvId]?.[col];
    if (dt) for (const d of dt) if (d.poste) compte.set(d.poste, (compte.get(d.poste) ?? 0) + 1);
  }
  let best = "";
  let max = 0;
  for (const [p, n] of compte) {
    if (n > max) {
      max = n;
      best = p;
    }
  }
  return best;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Lignes d'équilibrage d'une journée : débit (pièces/h) de chaque ouvrière
 * sur son poste dominant. Même calcul que le panneau ⚖️ de l'écran GPAO. */
export function lignesEquilibrage(j: JourneeGpao, roster: LigneEffectif[]): OuvrierePoste[] {
  return roster.map((o) => {
    let heures = 0;
    let prod = 0;
    for (const col of j.cols ?? []) {
      if (heureTravaillee(j, o.id, col)) heures++;
      prod += qteHeure(j, o.id, col);
    }
    const poste = posteDominant(j, o.id) || o.poste;
    return { id: o.id, nom: o.nom, poste, debit: heures > 0 ? r1(prod / heures) : 0, heures };
  });
}

export type PosteHorsMoyenne = {
  poste: string;
  effectif: number;
  debit: number;
  /** (débit − moyenne) ÷ moyenne × 100 : négatif = goulot, positif = attend. */
  ecartPct: number;
  noms: string[];
};

export type Desequilibre = {
  /** Débit moyen des postes (pièces/h). */
  moyenne: number;
  goulot: string | null;
  debitChaine: number;
  tauxEquilibrage: number | null;
  /** Postes nettement SOUS la moyenne (goulots), le plus lent d'abord. */
  sousMoyenne: PosteHorsMoyenne[];
  /** Postes nettement AU-DESSUS de la moyenne (attendent du travail). */
  surMoyenne: PosteHorsMoyenne[];
  /** Indice d'équilibrage sous le minimum réglé. */
  tauxBas: boolean;
  /** Vrai dès qu'un des trois signaux est levé. */
  alerte: boolean;
};

/** Analyse le déséquilibre d'une chaîne. Il faut au moins deux postes : un
 * poste seul ne peut pas être « déséquilibré ». */
export function analyseDesequilibre(
  eq: Equilibrage,
  ecartPoste: number = ECART_POSTE_DEFAUT,
  seuilEquilibrage: number = SEUIL_EQUILIBRAGE_DEFAUT,
): Desequilibre | null {
  if (eq.postes.length < 2) return null;
  const moyenne = eq.postes.reduce((s, p) => s + p.debit, 0) / eq.postes.length;
  if (moyenne <= 0) return null;
  const hors = eq.postes.map(
    (p): PosteHorsMoyenne => ({
      poste: p.poste,
      effectif: p.effectif,
      debit: p.debit,
      ecartPct: Math.round(((p.debit - moyenne) / moyenne) * 100),
      noms: p.ouvrieres.map((o) => o.nom),
    }),
  );
  const sousMoyenne = hors.filter((p) => p.ecartPct <= -ecartPoste).sort((a, b) => a.ecartPct - b.ecartPct);
  const surMoyenne = hors.filter((p) => p.ecartPct >= ecartPoste).sort((a, b) => b.ecartPct - a.ecartPct);
  const tauxBas = eq.tauxEquilibrage != null && eq.tauxEquilibrage < seuilEquilibrage;
  return {
    moyenne: r1(moyenne),
    goulot: eq.goulot?.poste ?? null,
    debitChaine: eq.debitChaine,
    tauxEquilibrage: eq.tauxEquilibrage,
    sousMoyenne,
    surMoyenne,
    tauxBas,
    alerte: tauxBas || sousMoyenne.length > 0 || surMoyenne.length > 0,
  };
}

/** Déséquilibre d'une journée, en une fois. */
export function desequilibreJournee(
  j: JourneeGpao,
  roster: LigneEffectif[],
  ecartPoste: number = ECART_POSTE_DEFAUT,
  seuilEquilibrage: number = SEUIL_EQUILIBRAGE_DEFAUT,
): Desequilibre | null {
  return analyseDesequilibre(equilibrage(lignesEquilibrage(j, roster)), ecartPoste, seuilEquilibrage);
}

/* ─────────── rendement faible ─────────── */

export type OuvriereFaible = {
  nom: string;
  poste: string;
  rendement: number;
  /** Sur ses dernières journées (celle-ci comprise) : combien sous le seuil. */
  recurrence: { sous: number; sur: number } | null;
  /** Sous le seuil au moins RECURRENCE_MINI fois sur RECURRENCE_JOURS. */
  repetee: boolean;
};

/** Historique de rendement d'une personne : (date, rendement du jour). */
export type HistoriquePersonne = { date: string; rendement: number | null }[];

/** Ouvrières d'une journée sous le seuil, les plus basses d'abord. Une
 * personne sur plusieurs lignes le même jour est mesurée sur l'ensemble. */
export function ouvrieresFaibles(
  j: JourneeGpao,
  roster: LigneEffectif[],
  seuil: number,
  cleDe?: (l: LigneEffectif) => string,
  historique?: Map<string, HistoriquePersonne>,
): OuvriereFaible[] {
  const groupes = new Map<string, LigneEffectif[]>();
  for (const l of roster) {
    const c = cleDe ? cleDe(l) : `L:${l.id}`;
    const g = groupes.get(c);
    if (g) g.push(l);
    else groupes.set(c, [l]);
  }
  const out: OuvriereFaible[] = [];
  for (const [cle, lignes] of groupes) {
    const m = mesureJour(j, lignes);
    if (m.rendement == null || m.rendement >= seuil) continue;
    const poste = posteDominant(j, lignes[0].id) || lignes[0].poste;
    let recurrence: OuvriereFaible["recurrence"] = null;
    const h = historique?.get(cle);
    if (h) {
      const derniers = h.filter((x) => x.date <= j.date && x.rendement != null).slice(-RECURRENCE_JOURS);
      if (derniers.length >= 2) {
        recurrence = { sous: derniers.filter((x) => (x.rendement as number) < seuil).length, sur: derniers.length };
      }
    }
    out.push({
      nom: lignes[0].nom,
      poste,
      rendement: m.rendement,
      recurrence,
      repetee: !!recurrence && recurrence.sous >= RECURRENCE_MINI,
    });
  }
  return out.sort((a, b) => a.rendement - b.rendement);
}

/* ─────────── vue atelier : une analyse par chaîne ─────────── */

export type AlerteChaine = {
  chaineId: number;
  chaine: string;
  date: string;
  modele: string;
  client: string;
  faibles: OuvriereFaible[];
  desequilibre: Desequilibre | null;
};

const isoDecale = (iso: string, jours: number) => {
  const [a, m, d] = iso.split("-").map(Number);
  const x = new Date(Date.UTC(a, m - 1, d));
  x.setUTCDate(x.getUTCDate() + jours);
  return x.toISOString().slice(0, 10);
};

/** Premier jour de la fenêtre d'actualité : avant, aucune journée n'alerte. */
export const debutFenetre = (aujourdhui: string, fenetreJours = FENETRE_JOURS) => isoDecale(aujourdhui, -(fenetreJours - 1));

/** Pour chaque chaîne, sa dernière journée récente (moins de FENETRE_JOURS
 * jours) : ouvrières sous le seuil et déséquilibre. Seules les chaînes qui
 * ont quelque chose à signaler sont renvoyées. */
export function alertesAtelier(input: {
  aujourdhui: string;
  journees: (JourneeGpao & { chaineId: number; modeleId: number; ouvrieres?: LigneEffectif[] })[];
  chaines: { id: number; nom: string; ouvrieres: LigneEffectif[] }[];
  modeles: { id: number; nom: string; client: string }[];
  reglages: ReglagesAlertesGpao;
  cleDe?: (l: LigneEffectif) => string;
  historique?: Map<string, HistoriquePersonne>;
  fenetreJours?: number;
}): AlerteChaine[] {
  const depuis = debutFenetre(input.aujourdhui, input.fenetreJours);
  const derniere = new Map<number, (typeof input.journees)[number]>();
  for (const j of input.journees) {
    if (j.date < depuis || j.date > input.aujourdhui) continue;
    const p = derniere.get(j.chaineId);
    if (!p || j.date > p.date) derniere.set(j.chaineId, j);
  }
  const out: AlerteChaine[] = [];
  for (const c of input.chaines) {
    const j = derniere.get(c.id);
    if (!j) continue;
    const roster = j.ouvrieres?.length ? j.ouvrieres : c.ouvrieres;
    const m = input.modeles.find((x) => x.id === j.modeleId);
    const faibles = ouvrieresFaibles(j, roster, input.reglages.seuilRendement, input.cleDe, input.historique);
    const des = desequilibreJournee(j, roster, input.reglages.ecartPoste, input.reglages.seuilEquilibrage);
    const desequilibre = des?.alerte ? des : null;
    if (!faibles.length && !desequilibre) continue;
    out.push({ chaineId: c.id, chaine: c.nom, date: j.date, modele: m?.nom ?? "", client: m?.client ?? "", faibles, desequilibre });
  }
  return out;
}

/** Nombre de signaux (ouvrières sous le seuil + chaînes déséquilibrées) — la
 * pastille du menu GPAO. */
export const compterSignaux = (a: AlerteChaine[]) =>
  a.reduce((n, c) => n + c.faibles.length + (c.desequilibre ? 1 : 0), 0);
