import "server-only";
import { appelerClaudeJson, cleApiPresente } from "@/lib/services/claude";
import { getChaines, getJournees, getModeles } from "@/lib/services/gpao";
import { getSetting, setSetting } from "@/lib/services/permissions";
import { reglagesAlertesGpao } from "@/lib/services/alertes-gpao";
import { ANNONCE_DEFAUT, CLE_ANNONCE, normaliserAnnonce } from "@/lib/domain/annonce-vocale";
import { CONSIGNES_IA, empreinte, gammeChaine, productionChaine, type ChaineAnalyse } from "@/lib/domain/analyse-ia";
import type { OuvriereBrute } from "@/lib/domain/rendement";

/* Analyse IA horaire de l'atelier — appel à Claude Opus 5.5.
 *
 * La CLÉ API n'est lue que dans la variable d'environnement ANTHROPIC_API_KEY
 * (Railway → service PilotPro → Variables). Elle n'est jamais écrite dans le
 * code, la base ou les journaux. Sans clé, ou si l'appel échoue, l'écran
 * d'atelier lit l'annonce à phrases fixes.
 *
 * Coût : les consignes et la gamme de chaque chaîne (partie stable) sont mises
 * en cache côté API pour une heure ; seuls les chiffres de l'heure changent.
 * Une analyse n'est demandée que quand une nouvelle heure a été saisie. */

export { MODELE_IA } from "@/lib/services/claude";
const CLE_HISTORIQUE = "gpao.analysesIA";
const HISTORIQUE_MAX = 400;

export type AnalyseIA = {
  id: string;
  /** Date de production (AAAA-MM-JJ) et horodatage de l'analyse (ISO). */
  date: string;
  le: string;
  empreinte: string;
  chaines: string[];
  annonce: string;
  resumeDirection: string;
  goulots: { chaine: string; poste: string }[];
  /** Tokens facturés, pour suivre le coût réel. */
  usage?: { entree: number; sortie: number; cacheLu: number; cacheEcrit: number };
};

export type ResultatAnalyse =
  | { ok: true; analyse: AnalyseIA; nouvelle: boolean }
  | { ok: false; raison: "inactive" | "cle_absente" | "rien_a_analyser" | "refus" | "erreur"; detail?: string };

const SCHEMA = {
  type: "object",
  properties: {
    annonce: { type: "string", description: "Texte lu à voix haute, en derja tunisienne, lettres arabes." },
    resume_direction: { type: "string", description: "Résumé pour le directeur, en français." },
    goulots: {
      type: "array",
      items: {
        type: "object",
        properties: { chaine: { type: "string" }, poste: { type: "string" } },
        required: ["chaine", "poste"],
        additionalProperties: false,
      },
    },
  },
  required: ["annonce", "resume_direction", "goulots"],
  additionalProperties: false,
} as const;

export async function historiqueAnalyses(): Promise<AnalyseIA[]> {
  const h = await getSetting<AnalyseIA[]>(CLE_HISTORIQUE, []);
  return Array.isArray(h) ? h : [];
}

/** Chaînes en production à la date donnée, avec leur gamme et leur effectif. */
async function chainesDuJour(date: string): Promise<ChaineAnalyse[]> {
  const [chaines, journees, modeles] = await Promise.all([getChaines(), getJournees(), getModeles()]);
  const out: ChaineAnalyse[] = [];
  for (const j of journees.filter((x) => x.date === date)) {
    const c = chaines.find((x) => x.id === j.chaineId);
    const m = modeles.find((x) => x.id === j.modeleId);
    if (!c || !m) continue;
    const roster: OuvriereBrute[] = (j.ouvrieres?.length ? j.ouvrieres : c.ouvrieres).map((o) => ({
      id: o.id,
      nom: o.nom,
      poste: o.poste,
      sam: o.sam,
    }));
    out.push({
      journeeId: j.id,
      chaine: c.nom,
      modele: { nom: m.nom, ref: m.ref, client: m.client, samTotal: m.sam },
      journee: { ...j, objManuel: j.objManuel ?? null },
      roster,
    });
  }
  return out.sort((a, b) => a.chaine.localeCompare(b.chaine, "fr"));
}

let enCours: Promise<ResultatAnalyse> | null = null;

/** Analyse de l'heure. Plusieurs écrans peuvent la demander en même temps :
 * un seul appel part, et la même analyse est rendue tant qu'aucune nouvelle
 * heure n'a été saisie. `forcer` (bouton de test) refait l'appel. */
export function analyseHeure(date: string, forcer = false): Promise<ResultatAnalyse> {
  if (enCours) return enCours;
  enCours = faireAnalyse(date, forcer).finally(() => {
    enCours = null;
  });
  return enCours;
}

async function faireAnalyse(date: string, forcer: boolean): Promise<ResultatAnalyse> {
  const reglages = normaliserAnnonce(await getSetting<unknown>(CLE_ANNONCE, ANNONCE_DEFAUT));
  if (!reglages.ia && !forcer) return { ok: false, raison: "inactive" };
  if (!cleApiPresente()) return { ok: false, raison: "cle_absente" };

  const chaines = (await chainesDuJour(date)).filter((c) => c.roster.length > 0);
  if (!chaines.length) return { ok: false, raison: "rien_a_analyser" };
  const emp = empreinte(chaines);
  const historique = await historiqueAnalyses();
  const derniere = historique[historique.length - 1];
  if (!forcer && derniere && derniere.date === date && derniere.empreinte === emp) {
    return { ok: true, analyse: derniere, nouvelle: false };
  }

  const { ecartPoste, seuilEquilibrage } = await reglagesAlertesGpao();
  const gamme = chaines.map(gammeChaine);
  const production = chaines.map((c) => productionChaine(c, reglages.seuil, ecartPoste, seuilEquilibrage));

  const r = await appelerClaudeJson<{ annonce?: unknown; resume_direction?: unknown; goulots?: unknown }>({
    consignes: CONSIGNES_IA,
    effort: "medium",
    schema: SCHEMA,
    blocs: [
      // Partie stable (gamme) : mise en cache une heure, l'analyse est horaire.
      { texte: `GAMMES DES CHAÎNES EN PRODUCTION (stables dans la journée) :\n${JSON.stringify(gamme)}`, cache: true },
      {
        texte:
          `PRODUCTION DE L'HEURE (${date}) — seuil d'annonce : ${reglages.seuil} % :\n${JSON.stringify(production)}\n\n` +
          "Rends l'annonce, le résumé pour la direction et les goulots.",
      },
    ],
  });
  if (!r.ok) return { ok: false, raison: r.raison, detail: r.detail };
  const sortie = r.donnees;
  if (typeof sortie.annonce !== "string" || !sortie.annonce.trim()) return { ok: false, raison: "erreur", detail: "réponse vide" };

  const analyse: AnalyseIA = {
    id: `${date}-${Date.now()}`,
    date,
    le: new Date().toISOString(),
    empreinte: emp,
    chaines: chaines.map((c) => c.chaine),
    annonce: sortie.annonce.trim().slice(0, 2000),
    resumeDirection: typeof sortie.resume_direction === "string" ? sortie.resume_direction.trim().slice(0, 3000) : "",
    goulots: Array.isArray(sortie.goulots)
      ? sortie.goulots
          .filter((g): g is { chaine: string; poste: string } => !!g && typeof g.chaine === "string" && typeof g.poste === "string")
          .slice(0, 10)
      : [],
    usage: r.usage,
  };
  await setSetting(CLE_HISTORIQUE, [...historique, analyse].slice(-HISTORIQUE_MAX));
  return { ok: true, analyse, nouvelle: true };
}
