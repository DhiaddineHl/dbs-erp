/* Absences non justifiées au-delà de 48 heures → lettre recommandée.
 *
 * Règle : une personne est absente sans justificatif depuis au moins DEUX
 * jours ouvrés consécutifs, la série court toujours (aucune présence depuis),
 * et 48 heures se sont écoulées depuis le premier jour d'absence sans qu'un
 * justificatif « justifiée » couvre ces jours. Elle déclenche :
 *   - une alerte (module RH et alertes PilotPro) ;
 *   - la préparation AUTOMATIQUE, en brouillon, d'une lettre recommandée en
 *     arabe (« رسالة مضمونة الوصول مع الإعلام بالبلوغ ») dans les dossiers
 *     disciplinaires — une seule par série d'absence. Le service RH la relit,
 *     l'imprime et l'envoie : rien ne part tout seul.
 *
 * La partie « détection » est pure (testée seule) ; le reste lit et écrit la
 * base du module RH. */

export type RecJour = Record<string, unknown>;
export type Justif = { id?: string; debut?: string; fin?: string; statut?: string };
export type PieceDisc = { id?: string; emp?: string; type?: string; date_faits?: string; ref?: string; statut?: string };
export type EmployeAbs = { id: string; actif?: unknown; embauche?: unknown; aCompleter?: unknown; nom?: unknown; prenom?: unknown; sexe?: unknown; matricule?: unknown };
export type MoteurAbs = { metrics: (rec: unknown, ds: string) => { statut: string }; estOuvre: (ds: string) => boolean };

export type CasAbsence = {
  emp: string;
  nom: string;
  matricule: string;
  sexe: string;
  /** premier jour de la série d'absence */
  debut: string;
  /** jours ouvrés d'absence non justifiée, du premier au dernier */
  jours: string[];
  /** date à partir de laquelle les 48 h sont écoulées */
  echeance: string;
  /** heures écoulées depuis le début de l'absence */
  depuisH: number;
  /** lettre déjà préparée pour cette série */
  piece: { id: string; ref: string; statut: string } | null;
};

export const TYPE_LETTRE = "recommandee";
const JOURS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const plusJours = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Détection pure. `pointages` : date → salarié → enregistrement du jour. */
export function detecterAbsences(
  employes: EmployeAbs[],
  pointages: Record<string, Record<string, RecJour>>,
  justifs: Justif[],
  pieces: PieceDisc[],
  m: MoteurAbs,
  auj: string,
  maintenant: Date = new Date(),
): CasAbsence[] {
  // La journée en cours n'est jamais comptée : la pointeuse peut avoir créé
  // les lignes du jour avant l'arrivée des ouvrières.
  const actifs = employes.filter((e) => e.actif !== false);
  /* Un jour où presque tout le monde est « absent » est un jour où la pointeuse
   * n'a rien remonté (panne, coupure), pas une absence collective : ignoré. */
  const suspects = new Set<string>();
  for (const [ds, jour] of Object.entries(pointages)) {
    let n = 0, abs = 0;
    for (const e of actifs) {
      const rec = jour?.[e.id];
      if (!rec) continue;
      n++;
      if (m.metrics(rec, ds).statut === "absent") abs++;
    }
    if (n >= 5 && abs / n >= 0.8) suspects.add(ds);
  }
  const dates = Object.keys(pointages).filter((d) => d < auj && !suspects.has(d)).sort().reverse();
  const justifie = (id: string, ds: string) => justifs.some((j) => j.id === id && j.statut === "justifiée" && String(j.debut ?? "") <= ds && ds <= String(j.fin || j.debut || ""));
  const out: CasAbsence[] = [];
  for (const e of employes) {
    if (e.actif === false) continue;
    const embauche = e.embauche && !e.aCompleter ? String(e.embauche) : "";
    const serie: string[] = [];
    for (const ds of dates) {
      const rec = pointages[ds]?.[e.id];
      if (!rec) continue; // jour non importé pour elle : on ne l'invente pas
      if (embauche && ds < embauche) break;
      const st = m.metrics(rec, ds).statut;
      if (st === "ferie" || st === "repos" || !m.estOuvre(ds)) continue;
      if (st === "absent" && !justifie(e.id, ds)) serie.unshift(ds);
      else break; // présence, congé, mission ou absence justifiée : la série s'arrête
    }
    if (serie.length < 2) continue;
    const debut = serie[0];
    const echeance = plusJours(debut, 2);
    if (auj < echeance) continue;
    const p = pieces.find((x) => x.emp === e.id && x.type === TYPE_LETTRE && x.date_faits === debut && x.statut !== "classe");
    out.push({
      emp: e.id,
      nom: `${String(e.prenom ?? "").trim()} ${String(e.nom ?? "").trim()}`.trim(),
      matricule: String(e.matricule ?? ""),
      sexe: String(e.sexe ?? "F"),
      debut,
      jours: serie,
      echeance,
      depuisH: Math.max(0, Math.round((maintenant.getTime() - new Date(`${debut}T00:00:00`).getTime()) / 3600000)),
      piece: p ? { id: String(p.id ?? ""), ref: String(p.ref ?? ""), statut: String(p.statut ?? "") } : null,
    });
  }
  return out.sort((a, b) => (a.debut < b.debut ? -1 : 1));
}

const dateNum = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const joursAr = (n: number) => (n === 1 ? "يوم عمل واحد" : n === 2 ? "يومي عمل" : n <= 10 ? `${n} أيام عمل` : `${n} يوم عمل`);

/** Texte des faits (arabe) : les jours d'absence relevés par la pointeuse. */
export function faitsAbsence(c: CasAbsence): string {
  return (
    `سُجّل غيابك عن العمل دون إذن ودون تقديم أيّ مبرّر منذ يوم ${dateNum(c.debut)}، أي لمدّة ${joursAr(c.jours.length)} إلى حدّ تاريخ هذه الرسالة، وذلك في التواريخ التالية:\n` +
    c.jours.map((d) => `- ${JOURS_AR[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${dateNum(d)}`).join("\n")
  );
}
