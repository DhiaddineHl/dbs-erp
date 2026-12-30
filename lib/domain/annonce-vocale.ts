/* Annonce vocale horaire — logique pure (sans navigateur ni base).
 *
 * L'écran d'atelier (TV), ouvert sur le PC relié aux haut-parleurs, annonce
 * chaque heure les ouvrières dont le rendement de la DERNIÈRE HEURE SAISIE est
 * sous le seuil (70 % par défaut), chaîne par chaîne, avec l'objectif horaire
 * de leur poste. La voix est celle du navigateur (Web Speech API) : rien ne
 * part du serveur.
 *
 * Langue : arabe, dialecte tunisien (derja), écrit en lettres arabes. Les
 * phrases sont des MODÈLES modifiables dans les réglages, avec des repères
 * {chaine}, {heure}, {nom}, {objectif}. Formulation volontairement neutre : le
 * nom et l'objectif à atteindre, aucun mot qui juge.
 *
 * La synthèse vocale du navigateur n'a presque jamais de voix tunisienne :
 * l'écran prend ar-TN s'il existe, sinon la meilleure voix arabe installée.
 * La prononciation du dialecte reste donc approximative. */

import { gagneHeure, heureTravaillee, samHeure, type JourneeBrute, type OuvriereBrute } from "./rendement";

export const CLE_ANNONCE = "gpao.annonceVocale";

/** Modèles de phrases. Repères : {chaine} {heure} {nom} {objectif}. */
export type PhrasesAnnonce = {
  /** Dite une fois, avant la première chaîne. */
  ouverture: string;
  /** Dite pour chaque chaîne qui a quelqu'un à annoncer. */
  chaine: string;
  /** Dite pour chaque ouvrière. */
  personne: string;
  /** Dite une fois, à la fin. */
  cloture: string;
};

export type ReglagesAnnonce = {
  /** Éteinte par défaut : rien ne parle tant qu'on ne l'a pas allumée. */
  actif: boolean;
  /** Rendement de l'heure sous lequel on annonce le nom (%). */
  seuil: number;
  /** Minute de chaque heure où l'annonce est faite (0–59). */
  minute: number;
  /** Langue demandée à la synthèse vocale (ar-TN, à défaut une voix ar-*). */
  langue: string;
  /** Analyse IA (Claude Opus 5.5) à la place des phrases fixes. Les phrases
   * fixes restent le secours si l'IA ne répond pas ou si la clé manque. */
  ia: boolean;
  phrases: PhrasesAnnonce;
};

/* Derja tunisienne, en lettres arabes :
 *   « نقطة على الإنتاج متاع الساعة. »      Point sur la production de l'heure.
 *   « الشّاين {chaine}، الساعة {heure}. »  Chaîne X, heure N.
 *   « {nom}، الهدف {objectif} قطعة في الساعة. »  Nom, objectif N pièces par heure.
 *   « يعطيكم الصحة. »                       Merci (« que Dieu vous donne la santé »). */
export const PHRASES_DEFAUT: PhrasesAnnonce = {
  ouverture: "نقطة على الإنتاج متاع الساعة.",
  chaine: "الشّاين {chaine}، الساعة {heure}.",
  personne: "{nom}، الهدف {objectif} قطعة في الساعة.",
  cloture: "يعطيكم الصحة.",
};

export const ANNONCE_DEFAUT: ReglagesAnnonce = { actif: false, seuil: 70, minute: 5, langue: "ar-TN", ia: false, phrases: PHRASES_DEFAUT };

const LONGUEUR_MAX = 300;
const texteOu = (v: unknown, defaut: string) =>
  typeof v === "string" ? v.slice(0, LONGUEUR_MAX) : defaut;

export function normaliserAnnonce(brut: unknown): ReglagesAnnonce {
  const b = (brut && typeof brut === "object" ? brut : {}) as Partial<Record<keyof ReglagesAnnonce, unknown>>;
  const seuil = Math.round(Number(b.seuil));
  const minute = Math.round(Number(b.minute));
  const ph = (b.phrases && typeof b.phrases === "object" ? b.phrases : {}) as Partial<Record<keyof PhrasesAnnonce, unknown>>;
  const langue = typeof b.langue === "string" && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(b.langue.trim()) ? b.langue.trim() : ANNONCE_DEFAUT.langue;
  return {
    actif: b.actif === true,
    seuil: Number.isFinite(seuil) && seuil > 0 ? Math.min(200, seuil) : ANNONCE_DEFAUT.seuil,
    minute: Number.isFinite(minute) && minute >= 0 ? Math.min(59, minute) : ANNONCE_DEFAUT.minute,
    langue,
    ia: b.ia === true,
    phrases: {
      ouverture: texteOu(ph.ouverture, PHRASES_DEFAUT.ouverture),
      chaine: texteOu(ph.chaine, PHRASES_DEFAUT.chaine).trim() || PHRASES_DEFAUT.chaine,
      personne: texteOu(ph.personne, PHRASES_DEFAUT.personne).trim() || PHRASES_DEFAUT.personne,
      cloture: texteOu(ph.cloture, PHRASES_DEFAUT.cloture),
    },
  };
}

/** Remplace les repères {xxx} d'un modèle. */
export function remplir(modele: string, valeurs: Record<string, string | number>): string {
  return modele.replace(/\{(\w+)\}/g, (m, k: string) => (k in valeurs ? String(valeurs[k]) : m)).trim();
}

/** Dernière colonne horaire où au moins une ouvrière a une saisie (nombre). */
export function derniereHeureSaisie(j: JourneeBrute, roster: OuvriereBrute[]): string | null {
  for (let i = (j.cols?.length ?? 0) - 1; i >= 0; i--) {
    const col = j.cols[i];
    if (roster.some((o) => heureTravaillee(j, o.id, col))) return col;
  }
  return null;
}

export type PersonneAnnoncee = { nom: string; rendement: number; objectif: number };

export type AnnonceChaine = {
  chaine: string;
  col: string;
  personnes: PersonneAnnoncee[];
};

/** Ouvrières sous le seuil sur une heure donnée (la dernière saisie par
 * défaut), la plus basse d'abord. Une heure RI / ABS ou non saisie n'est pas
 * une heure travaillée : la personne n'est pas annoncée. */
export function annonceChaine(
  j: JourneeBrute,
  roster: OuvriereBrute[],
  chaine: string,
  seuil: number,
  col: string | null = derniereHeureSaisie(j, roster),
): AnnonceChaine | null {
  if (!col) return null;
  const personnes: PersonneAnnoncee[] = [];
  for (const o of roster) {
    if (!heureTravaillee(j, o.id, col)) continue;
    const rendement = Math.round((gagneHeure(j, o, col) / 3600) * 100);
    if (rendement >= seuil) continue;
    const sam = samHeure(j, o, col);
    personnes.push({ nom: o.nom.trim(), rendement, objectif: sam > 0 ? Math.round(3600 / sam) : 0 });
  }
  personnes.sort((a, b) => a.rendement - b.rendement);
  return { chaine, col, personnes };
}

/** Numéro de l'heure : « H3 » → 3. */
const numeroHeure = (col: string) => /^H(\d+)$/i.exec(col)?.[1] ?? col;

/** Texte à lire pour une chaîne. Rien à dire → null (on ne parle pas pour
 * dire que tout va bien : l'atelier apprendrait à ne plus écouter). */
export function texteAnnonce(a: AnnonceChaine | null, phrases: PhrasesAnnonce = PHRASES_DEFAUT): string | null {
  if (!a || !a.personnes.length) return null;
  const tete = remplir(phrases.chaine, { chaine: a.chaine, heure: numeroHeure(a.col) });
  const noms = a.personnes.map((p) => remplir(phrases.personne, { nom: p.nom, objectif: p.objectif }));
  return [tete, ...noms].filter(Boolean).join(" ");
}

/** Texte complet pour plusieurs chaînes, ouverture et clôture comprises. */
export function texteAnnonceAtelier(annonces: (AnnonceChaine | null)[], phrases: PhrasesAnnonce = PHRASES_DEFAUT): string | null {
  const parties = annonces.map((a) => texteAnnonce(a, phrases)).filter((t): t is string => !!t);
  if (!parties.length) return null;
  return [phrases.ouverture.trim(), ...parties, phrases.cloture.trim()].filter(Boolean).join(" ");
}

/** Clé « déjà annoncé » : une même heure d'une même journée n'est lue qu'une
 * fois, même si la page se recharge ou si la saisie de l'heure suivante tarde. */
export const cleAnnonce = (journeeId: number, col: string) => `${journeeId}|${col}`;
