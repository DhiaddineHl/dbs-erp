/* Rapport hebdomadaire d'amélioration de PilotPro — agrégation (logique pure).
 *
 * On résume une semaine d'usage de TOUS les modules (commandes, facturation,
 * magasins, RH, cockpit, GPAO…) en chiffres PAR RÔLE, jamais par personne :
 * le rapport porte sur le fonctionnement de l'application, pas sur les gens.
 * Aucun nom ni contenu de saisie n'est envoyé à l'IA, seulement des comptes.
 *
 * Sources :
 *   - le journal d'activité (consultations d'écrans, créations,
 *     modifications, suppressions, accès refusés…) ;
 *   - les anomalies détectées par l'écran Alertes (saisies manquantes,
 *     retards, oublis), regroupées par type ;
 *   - la tenue des journées GPAO (heures vides, journées non clôturées). */

export type LigneJournal = {
  ts: Date;
  userId: string | null;
  role: string;
  action: string;
  cible: string;
};

export type AlerteResumee = { titre: string; niveau: string };

export type JourneeTenue = {
  date: string;
  cloture: boolean;
  cols: string[];
  /** Colonnes horaires où au moins une saisie existe. */
  colsSaisies: string[];
  marqueursRiAbs: number;
};

/** Lundi (AAAA-MM-JJ) de la semaine d'une date, en heure de Tunis (UTC+1). */
export function lundiDe(d: Date): string {
  const t = new Date(d.getTime() + 60 * 60_000); // Africa/Tunis, sans heure d'été
  const jour = (t.getUTCDay() + 6) % 7; // 0 = lundi
  t.setUTCDate(t.getUTCDate() - jour);
  return t.toISOString().slice(0, 10);
}

export function decaler(iso: string, jours: number): string {
  const [a, m, j] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j));
  d.setUTCDate(d.getUTCDate() + jours);
  return d.toISOString().slice(0, 10);
}

const heureTunis = (d: Date) => (d.getUTCHours() + 1) % 24;
const jourTunis = (d: Date) => ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"][new Date(d.getTime() + 3_600_000).getUTCDay()];

const inc = (m: Record<string, number>, k: string, n = 1) => {
  m[k] = (m[k] ?? 0) + n;
};

/** Résumé du journal : par rôle, par module, par action ; corrections
 * rapprochées (même personne, même module, modifications à moins de 5 min) ;
 * heures et jours d'activité ; accès refusés. Les identités servent au calcul
 * puis disparaissent : seules les sommes par rôle sortent. */
export function resumerJournal(lignes: LigneJournal[]) {
  const parRole: Record<
    string,
    {
      utilisateurs_actifs: number;
      actions: Record<string, number>;
      modules: Record<string, Record<string, number>>;
      corrections_rapprochees: number;
      heures: Record<string, number>;
      jours: Record<string, number>;
    }
  > = {};
  const utilisateurs: Record<string, Set<string>> = {};
  const acces_refuses: Record<string, number> = {};
  const parModule: Record<string, Record<string, number>> = {};

  const tri = [...lignes].sort((a, b) => a.ts.getTime() - b.ts.getTime());
  const derniereModif = new Map<string, number>();

  for (const l of tri) {
    const role = l.role || "inconnu";
    const r = (parRole[role] ??= { utilisateurs_actifs: 0, actions: {}, modules: {}, corrections_rapprochees: 0, heures: {}, jours: {} });
    if (l.userId) (utilisateurs[role] ??= new Set()).add(l.userId);
    inc(r.actions, l.action);
    inc((r.modules[l.cible || "—"] ??= {}), l.action);
    inc((parModule[l.cible || "—"] ??= {}), l.action);
    if (l.action !== "consultation") {
      inc(r.heures, `${String(heureTunis(l.ts)).padStart(2, "0")}h`);
      inc(r.jours, jourTunis(l.ts));
    }
    if (l.action === "acces_refuse") inc(acces_refuses, `${role} → ${l.cible}`);
    if (l.action === "modification" || l.action === "suppression") {
      const k = `${l.userId}|${l.cible}`;
      const avant = derniereModif.get(k);
      if (avant != null && l.ts.getTime() - avant < 5 * 60_000) r.corrections_rapprochees++;
      derniereModif.set(k, l.ts.getTime());
    }
  }
  for (const [role, s] of Object.entries(utilisateurs)) parRole[role].utilisateurs_actifs = s.size;
  return { total_evenements: lignes.length, par_role: parRole, par_module: parModule, acces_refuses };
}

/** Anomalies de l'écran Alertes, regroupées par type (le titre sans la
 * commande ou la chaîne concernée). */
export function resumerAlertes(alertes: AlerteResumee[]) {
  const parType: Record<string, { nombre: number; niveau: string }> = {};
  for (const a of alertes) {
    const type = a.titre.split(" — ")[0].replace(/\d+/g, "N").trim();
    const t = (parType[type] ??= { nombre: 0, niveau: a.niveau });
    t.nombre++;
  }
  return Object.entries(parType)
    .sort((a, b) => b[1].nombre - a[1].nombre)
    .map(([type, v]) => ({ type, ...v }));
}

/** Tenue des journées GPAO de la semaine. Une heure « vide » est une heure
 * déjà passée (avant la dernière heure saisie) où rien n'a été saisi. */
export function resumerGpao(journees: JourneeTenue[], aujourdhui: string) {
  let heuresVides = 0;
  let heuresAttendues = 0;
  let nonCloturees = 0;
  let riAbs = 0;
  for (const j of journees) {
    if (!j.cloture && j.date < aujourdhui) nonCloturees++;
    riAbs += j.marqueursRiAbs;
    const saisies = new Set(j.colsSaisies);
    const derniere = j.cols.reduce((m, c, i) => (saisies.has(c) ? i : m), -1);
    for (let i = 0; i <= derniere; i++) {
      heuresAttendues++;
      if (!saisies.has(j.cols[i])) heuresVides++;
    }
  }
  return {
    journees: journees.length,
    journees_passees_non_cloturees: nonCloturees,
    heures_saisies_attendues: heuresAttendues,
    heures_laissees_vides: heuresVides,
    marqueurs_RI_ABS: riAbs,
  };
}

/* ─────────── consignes de l'IA ─────────── */

export const CONSIGNES_RAPPORT = `Tu es consultant en organisation et en logiciels de gestion pour STE DBS FASHION, atelier de confection à Nabeul (Tunisie), prêt-à-porter féminin haut de gamme, tout à l'export.

L'usine utilise PilotPro, son application de gestion maison : commandes clients, préparation et matières, magasins tissu et fournitures, coupe, GPAO (suivi horaire des chaînes), qualité, façonniers, facturation et finances, personnel et RH, cockpit de direction, alertes, messagerie.

Chaque semaine, PilotPro t'envoie des chiffres d'usage, PAR RÔLE (jamais par personne) :
- le journal : écrans consultés, créations, modifications, suppressions, validations, accès refusés, heures et jours d'activité, corrections rapprochées (modifications répétées à moins de 5 minutes sur le même module, signe d'une saisie difficile ou d'erreurs) ;
- les anomalies que PilotPro a détectées (saisies manquantes, retards, oublis), par type ;
- la tenue des journées de production GPAO (heures laissées vides, journées non clôturées).

Ton travail : comprendre comment les équipes se servent réellement de l'application et proposer des améliorations de PilotPro (écrans, enchaînements, saisies, alertes, droits par rôle, automatisations). Exemples de raisonnement : un module très consulté mais peu modifié manque peut-être d'un tableau de synthèse ; beaucoup de corrections rapprochées signalent un formulaire mal conçu ; des anomalies qui reviennent chaque semaine montrent une étape oubliée qu'un rappel ou un contrôle à la saisie éviterait ; un accès refusé répété montre un droit à revoir ou un besoin non couvert ; un module jamais ouvert est peut-être inutile ou méconnu.

Règles :
- Appuie chaque constat sur les chiffres reçus, cite-les. N'invente aucun chiffre ni aucune fonction.
- Ne juge jamais les personnes ni les rôles : tu parles de l'application et de l'organisation.
- Rien n'est changé automatiquement : tu proposes, la direction décide.
- Priorise : ce qui fait gagner le plus de temps ou évite le plus d'erreurs d'abord. Au plus 8 propositions.
- Écris en français simple, phrases courtes, sans jargon informatique.
- Si les données sont trop maigres pour conclure, dis-le et propose quoi mesurer.`;

export const SCHEMA_RAPPORT = {
  type: "object",
  properties: {
    synthese: { type: "string", description: "3 à 5 phrases : ce qui marche, ce qui coince." },
    ameliorations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          module: { type: "string" },
          constat: { type: "string", description: "Ce que montrent les chiffres." },
          proposition: { type: "string", description: "L'amélioration concrète de PilotPro." },
          gain: { type: "string", description: "Ce que l'usine y gagne." },
          priorite: { type: "string", enum: ["haute", "moyenne", "basse"] },
          effort: { type: "string", enum: ["petit", "moyen", "gros"] },
        },
        required: ["module", "constat", "proposition", "gain", "priorite", "effort"],
        additionalProperties: false,
      },
    },
    a_mesurer: { type: "array", items: { type: "string" }, description: "Ce qu'il faudrait suivre en plus." },
  },
  required: ["synthese", "ameliorations", "a_mesurer"],
  additionalProperties: false,
} as const;
