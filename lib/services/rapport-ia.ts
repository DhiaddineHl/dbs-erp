import "server-only";
import { and, gte, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { activityLog } from "@/lib/db/schema";
import { getAlertes } from "@/lib/services/dashboard";
import { getJournees } from "@/lib/services/gpao";
import { getSetting, setSetting } from "@/lib/services/permissions";
import { appelerClaudeJson, cleApiPresente, type UsageIA } from "@/lib/services/claude";
import {
  CONSIGNES_RAPPORT,
  SCHEMA_RAPPORT,
  decaler,
  lundiDe,
  resumerAlertes,
  resumerGpao,
  resumerJournal,
  type JourneeTenue,
} from "@/lib/domain/rapport-usage";

/* Rapport hebdomadaire d'amélioration de PilotPro (tous les modules).
 *
 * Si l'administrateur l'a activé, une fois par semaine — à la première ouverture de PilotPro à partir du lundi —
 * Claude Opus 5.5 lit l'usage de la semaine écoulée, regroupé par rôle, et
 * propose des améliorations de l'application. Rien n'est changé tout seul :
 * le rapport se lit dans l'écran Alertes. Bouton « Générer maintenant » pour
 * le relancer à la main. */

const CLE_RAPPORTS = "ia.rapportsHebdo";
const CLE_ACTIF = "ia.rapportHebdoActif";
const RAPPORTS_MAX = 60;

export type Amelioration = {
  module: string;
  constat: string;
  proposition: string;
  gain: string;
  priorite: "haute" | "moyenne" | "basse";
  effort: "petit" | "moyen" | "gros";
};

export type RapportHebdo = {
  /** Lundi de la semaine analysée (AAAA-MM-JJ). */
  semaine: string;
  le: string;
  synthese: string;
  ameliorations: Amelioration[];
  aMesurer: string[];
  evenements: number;
  usage?: UsageIA;
};

export type ResultatRapport =
  | { ok: true; rapport: RapportHebdo; nouveau: boolean }
  | { ok: false; raison: "inactif" | "cle_absente" | "refus" | "erreur" | "en_cours"; detail?: string };

export async function listerRapports(): Promise<RapportHebdo[]> {
  const r = await getSetting<RapportHebdo[]>(CLE_RAPPORTS, []);
  return Array.isArray(r) ? r : [];
}

/** Éteint par défaut : chaque rapport est un appel payant, l'administrateur
 * l'allume dans l'écran Alertes. */
export async function rapportHebdoActif(): Promise<boolean> {
  return (await getSetting<boolean>(CLE_ACTIF, false)) === true;
}

export async function activerRapportHebdo(actif: boolean) {
  await setSetting(CLE_ACTIF, actif);
}

/** Données de la semaine qui commence au lundi donné, résumées par rôle. */
async function donneesSemaine(lundi: string) {
  const debut = new Date(`${lundi}T00:00:00+01:00`);
  const fin = new Date(`${decaler(lundi, 7)}T00:00:00+01:00`);
  const [journal, alertes, journees] = await Promise.all([
    db
      .select({ ts: activityLog.ts, userId: activityLog.userId, role: activityLog.role, action: activityLog.action, cible: activityLog.cible })
      .from(activityLog)
      .where(and(gte(activityLog.ts, debut), lt(activityLog.ts, fin))),
    getAlertes().catch(() => ({ alerts: [] as { title: string; level: [string, string] }[] })),
    getJournees(),
  ]);

  const tenue: JourneeTenue[] = journees
    .filter((j) => j.date >= lundi && j.date < decaler(lundi, 7))
    .map((j) => {
      const saisies = new Set<string>();
      let riAbs = 0;
      for (const [, parHeure] of Object.entries(j.ops ?? {}))
        for (const [col, v] of Object.entries(parHeure ?? {})) {
          if (typeof v === "number") saisies.add(col);
          else if (v === "RI" || v === "ABS") riAbs++;
        }
      for (const [, parHeure] of Object.entries(j.opsDetail ?? {}))
        for (const [col, d] of Object.entries(parHeure ?? {})) if (d?.length) saisies.add(col);
      return { date: j.date, cloture: j.cloture, cols: j.cols ?? [], colsSaisies: [...saisies], marqueursRiAbs: riAbs };
    });

  return {
    periode: { du: lundi, au: decaler(lundi, 6) },
    journal: resumerJournal(journal),
    anomalies_en_cours: resumerAlertes(alertes.alerts.map((a) => ({ titre: a.title, niveau: a.level[1] }))),
    gpao: resumerGpao(tenue, decaler(lundi, 7)),
  };
}

let enCours: Promise<ResultatRapport> | null = null;

/** Génère le rapport de la semaine dont `lundi` est le premier jour. */
export function genererRapport(lundi: string, forcer = false): Promise<ResultatRapport> {
  if (enCours) return Promise.resolve({ ok: false, raison: "en_cours" } as const);
  enCours = faireRapport(lundi, forcer).finally(() => {
    enCours = null;
  });
  return enCours;
}

async function faireRapport(lundi: string, forcer: boolean): Promise<ResultatRapport> {
  if (!forcer && !(await rapportHebdoActif())) return { ok: false, raison: "inactif" };
  if (!cleApiPresente()) return { ok: false, raison: "cle_absente" };
  const existants = await listerRapports();
  const deja = existants.find((r) => r.semaine === lundi);
  if (deja && !forcer) return { ok: true, rapport: deja, nouveau: false };

  const donnees = await donneesSemaine(lundi);
  const r = await appelerClaudeJson<{ synthese?: unknown; ameliorations?: unknown; a_mesurer?: unknown }>({
    consignes: CONSIGNES_RAPPORT,
    effort: "high",
    schema: SCHEMA_RAPPORT,
    blocs: [
      {
        texte: `USAGE DE PILOTPRO — semaine du ${donnees.periode.du} au ${donnees.periode.au} (heure de Tunis), par rôle :\n${JSON.stringify(donnees)}\n\nRends la synthèse, les améliorations et ce qu'il faut mesurer en plus.`,
      },
    ],
  });
  if (!r.ok) return { ok: false, raison: r.raison, detail: r.detail };

  const d = r.donnees;
  const ameliorations = (Array.isArray(d.ameliorations) ? d.ameliorations : [])
    .filter((a): a is Amelioration => !!a && typeof a === "object" && typeof (a as Amelioration).proposition === "string")
    .slice(0, 8);
  const rapport: RapportHebdo = {
    semaine: lundi,
    le: new Date().toISOString(),
    synthese: typeof d.synthese === "string" ? d.synthese.trim() : "",
    ameliorations,
    aMesurer: (Array.isArray(d.a_mesurer) ? d.a_mesurer : []).filter((x): x is string => typeof x === "string").slice(0, 8),
    evenements: donnees.journal.total_evenements,
    usage: r.usage,
  };
  await setSetting(CLE_RAPPORTS, [...existants.filter((x) => x.semaine !== lundi), rapport].slice(-RAPPORTS_MAX));
  return { ok: true, rapport, nouveau: true };
}

/** Appelé à l'ouverture de PilotPro : à partir du lundi, génère une fois le
 * rapport de la semaine précédente. Ne bloque jamais l'écran. */
let semaineVerifiee: string | null = null;
let dernierEssai = 0;

export function assurerRapportSemaine(): void {
  const precedent = decaler(lundiDe(new Date()), -7);
  // Une seule vérification par semaine et par serveur ; un échec se retente
  // au plus une fois par heure (sans clé, rien ne part).
  if (semaineVerifiee === precedent || Date.now() - dernierEssai < 60 * 60_000) return;
  dernierEssai = Date.now();
  void (async () => {
    try {
      if (!cleApiPresente() || !(await rapportHebdoActif())) return;
      if ((await listerRapports()).some((r) => r.semaine === precedent)) {
        semaineVerifiee = precedent;
        return;
      }
      const r = await genererRapport(precedent);
      if (r.ok) semaineVerifiee = precedent;
    } catch (e) {
      console.error("[rapport IA]", e);
    }
  })();
}
