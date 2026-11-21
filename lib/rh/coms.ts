import "server-only";
import { aujourdhui, hexAleatoire, horodatage, propre } from "./outils";
import { lireMeta, modifierMeta } from "./store";

/* Notes de service et sondages, diffusés dans l'espace salarié. Même logique
 * que PilotRH : un message vise une personne précise ou un groupe (service,
 * atelier, catégorie) ; une salariée ne voit que SES réponses. */

export type Cible = { service?: string; atelier?: string; categorie?: string; emp?: string; fin?: string };
export type Reponse = { id: string; emp: string; nom: string; matricule: string; texte: string; ts: string; lu: boolean };
export type Note = {
  id: string; titre: string; texte: string; cible: Cible; fin: string; important: boolean;
  ts: string; par: string; lus: string[]; reponses: Reponse[];
};
export type Vote = {
  id: string; question: string; options: string[]; cible: Cible; fin: string; anonyme: boolean;
  resultats: number[]; votants: string[]; detail: Record<string, number>; ferme: boolean; ts: string; par: string;
};
type Emp = Record<string, unknown> & { id: string };

export function cibleGroupe(e: Emp, c: Cible | undefined) {
  const cible = c ?? {};
  if (cible.service && e.service !== cible.service) return false;
  if (cible.atelier && e.atelier !== cible.atelier) return false;
  if (cible.categorie && e.categorie !== cible.categorie) return false;
  return e.actif !== false;
}

export function cibleOk(e: Emp, c: Cible | undefined) {
  if (c?.emp) return e.id === c.emp;
  return cibleGroupe(e, c);
}

export async function lireComs(): Promise<{ notes: Note[]; votes: Vote[] }> {
  const [notes, votes] = await Promise.all([lireMeta<Note[]>("notes"), lireMeta<Vote[]>("votes")]);
  return { notes: notes ?? [], votes: votes ?? [] };
}

export async function modifierNotes<R>(fn: (notes: Note[]) => { valeur?: Note[]; retour: R }) {
  return modifierMeta<Note[], R>("notes", (n) => {
    const r = fn(n ?? []);
    return { valeur: r.valeur ? r.valeur.slice(-500) : undefined, retour: r.retour };
  });
}

export async function modifierVotes<R>(fn: (votes: Vote[]) => { valeur?: Vote[]; retour: R }) {
  return modifierMeta<Vote[], R>("votes", (v) => {
    const r = fn(v ?? []);
    return { valeur: r.valeur ? r.valeur.slice(-300) : undefined, retour: r.retour };
  });
}

export function nouvelleNote(b: Record<string, unknown>, qui: string): Note | string {
  const titre = propre(b.titre, 120);
  const texte = propre(b.texte, 3000);
  if (!titre || !texte) return "Titre et message obligatoires";
  const c = (b.cible ?? {}) as Record<string, unknown>;
  return {
    id: "N" + hexAleatoire(5),
    titre,
    texte,
    cible: Object.fromEntries(["service", "atelier", "categorie", "emp"].map((k) => [k, propre(c[k], 40)])) as Cible,
    fin: propre(c.fin, 10),
    important: !!b.important,
    ts: horodatage(),
    par: qui,
    lus: [],
    reponses: [],
  };
}

export function nouveauVote(b: Record<string, unknown>, qui: string): Vote | string {
  const question = propre(b.question, 200);
  const options = ((b.options as unknown[]) ?? []).map((o) => propre(o, 80)).filter(Boolean).slice(0, 8);
  if (!question || options.length < 2) return "Une question et au moins deux réponses sont nécessaires";
  const c = (b.cible ?? {}) as Record<string, unknown>;
  return {
    id: "V" + hexAleatoire(5),
    question,
    options,
    cible: Object.fromEntries(["service", "atelier", "categorie"].map((k) => [k, propre(c[k], 40)])) as Cible,
    fin: propre(c.fin, 10),
    anonyme: b.anonyme === undefined ? true : !!b.anonyme,
    resultats: options.map(() => 0),
    votants: [],
    detail: {},
    ferme: false,
    ts: horodatage(),
    par: qui,
  };
}

/** Notes et sondages visibles par une salariée (espace salarié). */
export function comsPour(e: Emp, notes: Note[], votes: Vote[]) {
  const t = aujourdhui();
  const mesNotes = notes
    .filter((n) => cibleOk(e, n.cible) && (!n.fin || n.fin >= t))
    .map((n) => ({
      id: n.id, titre: n.titre, texte: n.texte, important: n.important, ts: n.ts, par: n.par,
      lu: (n.lus ?? []).includes(e.id),
      prive: !!n.cible?.emp,
      reponses: (n.reponses ?? []).filter((r) => r.emp === e.id).map((r) => ({ texte: r.texte, ts: r.ts, moi: true })),
    }));
  const mesVotes = votes
    .filter((v) => cibleOk(e, v.cible) && !(v.fin && v.fin < t))
    .map((v) => {
      const deja = (v.votants ?? []).includes(e.id);
      return {
        id: v.id, question: v.question, options: v.options, ferme: !!v.ferme, vote: deja,
        resultats: deja || v.ferme ? v.resultats : null,
        monChoix: !v.anonyme ? (v.detail ?? {})[e.id] : null,
      };
    });
  return { notes: mesNotes.reverse(), votes: mesVotes.reverse() };
}
