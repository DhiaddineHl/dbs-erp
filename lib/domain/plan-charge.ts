/* Plan de charge : capacité des ateliers, fin d'en-cours, nouvelles dates
 * de livraison et points à vérifier (avancement, tissu, réception).
 *
 * Tout est calculé ici à partir de faits déjà saisis ailleurs (commandes,
 * réceptions tissu, déclarations des sous-traitants, bons de réception) :
 * aucune donnée n'est stockée en plus, sauf les réglages (capacités, délai,
 * jours fériés), gardés dans `app_setting`.
 *
 * Règle d'affichage de l'usine : une commande se désigne par son MODÈLE et
 * son CLIENT, jamais par son numéro d'OF. */

/* ═══════════ réglages ═══════════ */

export const CLE_REGLAGES = "planCharge.reglages";

export type ReglagesPlanCharge = {
  /** Délai de fabrication après l'arrivée réelle du tissu, en semaines. */
  delaiSemaines: number;
  /** Pièces par jour ouvré d'un façonnier dont la capacité n'est pas saisie. */
  capaciteDefaut: number;
  /** Pièces par jour ouvré de l'usine DBS (toutes chaînes internes). */
  capaciteInterne: number;
  /** Jours fériés (AAAA-MM-JJ) : ni production ni livraison. */
  feries: string[];
  /** Le samedi compte-t-il comme jour de production et de livraison ? */
  samedi: boolean;
  /** Capacité saisie par façonnier (id → pièces/jour). 0 = exclu des propositions. */
  capacites: Record<string, number>;
  /** Jours sans saisie d'avancement avant l'alerte, une fois la commande lancée. */
  joursSansAvancement: number;
  /** Jours après la dernière sortie avant de signaler du tissu dormant. */
  joursTissuDormant: number;
};

/* Fêtes civiles tunisiennes à date fixe. Les fêtes religieuses (Aïd,
 * Mouled, Ras El Am El Hejri) changent chaque année : elles s'ajoutent à la
 * main dans les réglages. */
export const FERIES_DEFAUT = [
  "2027-01-01",
  "2027-03-20",
  "2027-04-09",
  "2027-05-01",
  "2027-07-25",
  "2027-08-13",
  "2027-10-15",
  "2027-12-17",
];

export const REGLAGES_DEFAUT: ReglagesPlanCharge = {
  delaiSemaines: 6,
  capaciteDefaut: 150,
  capaciteInterne: 220,
  feries: FERIES_DEFAUT,
  samedi: false,
  capacites: {},
  joursSansAvancement: 3,
  joursTissuDormant: 7,
};

const entier = (v: unknown, defaut: number, min = 0, max = 100_000) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : defaut;
};

/** Date saisie à la main (AAAA-MM-JJ ou JJ/MM/AAAA) → AAAA-MM-JJ, ou "". */
export function lireDate(s: string): string {
  const t = String(s ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

/** Réglages lus en base, complétés et bornés : un réglage abîmé ne doit
 * jamais casser l'écran. */
export function normaliserReglages(brut: unknown): ReglagesPlanCharge {
  const b = (brut && typeof brut === "object" ? brut : {}) as Partial<ReglagesPlanCharge>;
  const feries = Array.isArray(b.feries)
    ? [...new Set(b.feries.map((x) => lireDate(String(x))).filter(Boolean))].sort()
    : [...REGLAGES_DEFAUT.feries];
  const capacites: Record<string, number> = {};
  if (b.capacites && typeof b.capacites === "object") {
    for (const [k, v] of Object.entries(b.capacites)) {
      if (v === null || v === undefined || (v as unknown) === "") continue;
      capacites[k] = entier(v, 0, 0, 20_000);
    }
  }
  return {
    delaiSemaines: entier(b.delaiSemaines, REGLAGES_DEFAUT.delaiSemaines, 1, 52),
    capaciteDefaut: entier(b.capaciteDefaut, REGLAGES_DEFAUT.capaciteDefaut, 1, 20_000),
    capaciteInterne: entier(b.capaciteInterne, REGLAGES_DEFAUT.capaciteInterne, 1, 20_000),
    feries,
    samedi: b.samedi === true,
    capacites,
    joursSansAvancement: entier(b.joursSansAvancement, REGLAGES_DEFAUT.joursSansAvancement, 1, 60),
    joursTissuDormant: entier(b.joursTissuDormant, REGLAGES_DEFAUT.joursTissuDormant, 1, 365),
  };
}

/* ═══════════ jours ouvrés ═══════════
 * Lundi → vendredi par défaut (samedi en option), hors jours fériés. */

export type Calendrier = { feries: readonly string[]; samedi?: boolean };
export const CAL_VIDE: Calendrier = { feries: [], samedi: false };

const t = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).getTime();
const versIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const plusJours = (d: string, n: number) => versIso(t(d) + n * 86_400_000);
export const ecartJours = (du: string, au: string) => Math.round((t(au) - t(du)) / 86_400_000);

export function estOuvre(d: string, cal: Calendrier = CAL_VIDE): boolean {
  const j = new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay();
  if (j === 0 || (j === 6 && !cal.samedi)) return false;
  return !cal.feries.includes(d.slice(0, 10));
}

/** Le jour lui-même s'il est ouvré, sinon le prochain jour ouvré. */
export function prochainJourOuvre(d: string, cal: Calendrier = CAL_VIDE): string {
  let x = d.slice(0, 10);
  for (let i = 0; i < 400 && !estOuvre(x, cal); i++) x = plusJours(x, 1);
  return x;
}

/** Dernier jour d'un travail de `n` jours ouvrés commencé le jour `debut`
 * (inclus). n ≤ 0 → le travail est fini : on rend `debut`. */
export function finApresJoursOuvres(debut: string, n: number, cal: Calendrier = CAL_VIDE): string {
  let x = prochainJourOuvre(debut, cal);
  const jours = Math.ceil(n - 1e-9);
  for (let i = 1; i < jours; ) {
    x = plusJours(x, 1);
    if (estOuvre(x, cal)) i++;
  }
  return x;
}

/* ═══════════ 1 · nouvelle date de livraison ═══════════ */

/** Arrivée réelle du tissu + délai, reportée au jour ouvré suivant quand
 * elle tombe un dimanche ou un jour férié. "" sans date de tissu. */
export function dateLivraisonProposee(tissuRecuLe: string, delaiSemaines: number, cal: Calendrier = CAL_VIDE): string {
  if (!lireDate(tissuRecuLe)) return "";
  return prochainJourOuvre(plusJours(lireDate(tissuRecuLe), Math.max(0, delaiSemaines) * 7), cal);
}

export type PropositionLivraison = { date: string; depassee: boolean };

/** Ce qu'on peut annoncer au client. Quand tissu + délai est déjà passé, il
 * n'y a pas de date à annoncer : `depassee`, le bureau la fixe lui-même (la
 * fin de production du plan l'y aide). */
export function propositionLivraison(
  tissuRecuLe: string,
  delaiSemaines: number,
  aujourdhui: string,
  cal: Calendrier = CAL_VIDE,
): PropositionLivraison {
  const date = dateLivraisonProposee(tissuRecuLe, delaiSemaines, cal);
  return date && date < aujourdhui ? { date: "", depassee: true } : { date, depassee: false };
}

/* ═══════════ 2 · capacité et fin de charge ═══════════ */

export const ATELIER_INTERNE = "DBS (interne)";

/** Une commande produite en interne : chaîne DBS, ou façonnier nommé DBS / INTERNE. */
export const estInterne = (c: { faconnier?: string | null; chaine?: string | null; chaineId?: number | null }) =>
  !!c.chaineId || !!(c.chaine && c.chaine.trim()) || /^(dbs|interne)$/i.test(String(c.faconnier ?? "").trim());

export type CommandeCharge = {
  id: number;
  modele: string;
  client: string;
  refArticle: string;
  couleur: string;
  /** Pièces dont la ligne répond elle-même (hors parts déléguées). */
  qte: number;
  /** Production connue : le plus grand de la saisie bureau et de la déclaration du sous-traitant. */
  produit: number;
  dateExport: string;
  /** Jours de retard sur l'export (positif = en retard), null si pas de date. */
  joursRetard: number | null;
  tissuRecuLe: string;
};

export type CommandePlanifiee = CommandeCharge & { reste: number; debut: string; fin: string };

export type AtelierCharge = {
  atelier: string;
  faconnierId: number | null;
  interne: boolean;
  specialite: string;
  /** Pièces par jour ouvré retenues pour le calcul. */
  capacite: number;
  /** Vrai si la capacité vient de la fiche, faux si c'est la valeur par défaut. */
  capaciteSaisie: boolean;
  nbCommandes: number;
  reste: number;
  /** Premier jour où l'atelier peut commencer une nouvelle commande. */
  libreLe: string;
  commandes: CommandePlanifiee[];
};

const reste = (c: CommandeCharge) => Math.max(0, c.qte - c.produit);

/** Ordre de passage dans un atelier : les retards d'abord (le plus ancien en
 * tête), puis par date d'export, les commandes sans date en dernier. */
export function ordreDePassage(a: CommandeCharge, b: CommandeCharge): number {
  const ra = (a.joursRetard ?? 0) > 0 ? 0 : 1;
  const rb = (b.joursRetard ?? 0) > 0 ? 0 : 1;
  if (ra !== rb) return ra - rb;
  return (a.dateExport || "9999").localeCompare(b.dateExport || "9999") || a.id - b.id;
}

/** Enchaîne les commandes d'un atelier à sa capacité et donne, pour chacune,
 * son jour de début et de fin, puis le jour où l'atelier sera libre. */
export function planifierAtelier(
  commandes: CommandeCharge[],
  capacite: number,
  aujourdhui: string,
  cal: Calendrier = CAL_VIDE,
): { commandes: CommandePlanifiee[]; libreLe: string; reste: number } {
  const cap = Math.max(1, capacite);
  let curseur = prochainJourOuvre(aujourdhui, cal);
  /** Pièces déjà engagées dans la journée `curseur` (une commande peut finir
   * en milieu de journée et la suivante démarrer le même jour). */
  let entame = 0;
  const out: CommandePlanifiee[] = [];
  for (const c of [...commandes].sort(ordreDePassage)) {
    const r = reste(c);
    if (r <= 0) continue;
    const debut = curseur;
    const total = entame + r;
    const jours = total / cap;
    const fin = finApresJoursOuvres(debut, jours, cal);
    out.push({ ...c, reste: r, debut, fin });
    const plein = Math.abs(jours - Math.round(jours)) < 1e-9;
    if (plein) {
      curseur = prochainJourOuvre(plusJours(fin, 1), cal);
      entame = 0;
    } else {
      curseur = fin;
      entame = total - Math.floor(jours) * cap;
    }
  }
  const total = out.reduce((s, c) => s + c.reste, 0);
  return { commandes: out, libreLe: curseur, reste: total };
}

/* ═══════════ 3 · affectation des commandes sans atelier ═══════════ */

export type Candidat = { atelier: string; faconnierId: number | null; capacite: number; libreLe: string; specialite: string };
export type Proposition = CommandeCharge & {
  reste: number;
  atelier: string;
  faconnierId: number | null;
  specialite: string;
  debut: string;
  fin: string;
};

/** Propose, commande par commande (les plus urgentes d'abord), l'atelier qui
 * peut la finir le plus tôt, en tenant compte des propositions déjà faites.
 * Un atelier à capacité 0 n'est jamais proposé. Rien n'est écrit : c'est une
 * suggestion que le bureau valide. */
export function proposerAffectations(
  libres: CommandeCharge[],
  candidats: Candidat[],
  cal: Calendrier = CAL_VIDE,
): Proposition[] {
  const etat = candidats.filter((c) => c.capacite > 0).map((c) => ({ ...c }));
  if (!etat.length) return [];
  const out: Proposition[] = [];
  for (const c of [...libres].sort(ordreDePassage)) {
    const r = reste(c);
    if (r <= 0) continue;
    let meilleur: { i: number; debut: string; fin: string } | null = null;
    etat.forEach((a, i) => {
      const debut = prochainJourOuvre(a.libreLe, cal);
      const fin = finApresJoursOuvres(debut, r / a.capacite, cal);
      if (!meilleur || fin < meilleur.fin || (fin === meilleur.fin && a.capacite > etat[meilleur.i].capacite)) meilleur = { i, debut, fin };
    });
    const m = meilleur as unknown as { i: number; debut: string; fin: string };
    const a = etat[m.i];
    out.push({ ...c, reste: r, atelier: a.atelier, faconnierId: a.faconnierId, specialite: a.specialite, debut: m.debut, fin: m.fin });
    a.libreLe = prochainJourOuvre(plusJours(m.fin, 1), cal);
  }
  return out;
}

/* ═══════════ 4 · en-cours par client et modèle ═══════════ */

export type EnCoursClient = {
  client: string;
  qte: number;
  produit: number;
  reste: number;
  fin: string;
  modeles: { modele: string; refArticle: string; couleur: string; qte: number; produit: number; reste: number; debut: string; fin: string; dateExport: string; joursRetard: number | null }[];
};

/** Regroupe l'en-cours planifié d'un atelier par client, dans l'ordre de passage. */
export function enCoursParClient(commandes: CommandePlanifiee[]): EnCoursClient[] {
  const parClient = new Map<string, EnCoursClient>();
  for (const c of commandes) {
    const cle = c.client || "Sans client";
    const g = parClient.get(cle) ?? { client: cle, qte: 0, produit: 0, reste: 0, fin: "", modeles: [] };
    g.qte += c.qte;
    g.produit += Math.min(c.produit, c.qte);
    g.reste += c.reste;
    if (c.fin > g.fin) g.fin = c.fin;
    g.modeles.push({
      modele: c.modele, refArticle: c.refArticle, couleur: c.couleur, qte: c.qte, produit: Math.min(c.produit, c.qte),
      reste: c.reste, debut: c.debut, fin: c.fin, dateExport: c.dateExport, joursRetard: c.joursRetard,
    });
    parClient.set(cle, g);
  }
  return [...parClient.values()].sort((a, b) => a.fin.localeCompare(b.fin) || a.client.localeCompare(b.client));
}

/* ═══════════ 6 · avancement non saisi ═══════════ */

/** Une commande confiée à un sous-traitant, lancée depuis assez longtemps, sans
 * aucune pièce produite ni saisie du soir : l'avancement n'est pas suivi. */
export function avancementNonSaisi(v: {
  sousTraitee: boolean;
  lanceeLe: string;
  coupe: number;
  produit: number;
  derniereSaisie: string;
  aujourdhui: string;
  seuilJours: number;
}): { jours: number } | null {
  if (!v.sousTraitee || v.produit > 0) return null;
  if (!v.lanceeLe && v.coupe <= 0) return null;
  const depuis = v.derniereSaisie || v.lanceeLe;
  if (!depuis) return { jours: 0 };
  const jours = ecartJours(depuis, v.aujourdhui);
  return jours >= v.seuilJours ? { jours } : null;
}

/* ═══════════ 7 · tissu dormant chez un façonnier ═══════════ */

export type RouleauDehors = { code: string; atelier: string; metrage: number; sortieLe: string; unite: string };
export type TissuDormant = { atelier: string; rouleaux: number; metrage: number; unite: string; premiereSortie: string; derniereSortie: string; jours: number };

/** Tissu resté chez un façonnier qui n'a plus aucune commande en cours :
 * à récupérer ou à réaffecter. `jours` compte depuis la sortie la plus ancienne. */
export function tissuDormant(
  rouleaux: RouleauDehors[],
  ateliersActifs: ReadonlySet<string>,
  aujourdhui: string,
  seuilJours: number,
): TissuDormant[] {
  const cle = (s: string) => s.trim().toUpperCase();
  const actifs = new Set([...ateliersActifs].map(cle));
  const par = new Map<string, TissuDormant>();
  for (const r of rouleaux) {
    if (!r.atelier || actifs.has(cle(r.atelier))) continue;
    const g = par.get(cle(r.atelier)) ?? { atelier: r.atelier, rouleaux: 0, metrage: 0, unite: r.unite || "m", premiereSortie: "", derniereSortie: "", jours: 0 };
    g.rouleaux++;
    g.metrage = Math.round((g.metrage + Math.max(0, r.metrage)) * 10) / 10;
    if (r.sortieLe && (!g.premiereSortie || r.sortieLe < g.premiereSortie)) g.premiereSortie = r.sortieLe;
    if (r.sortieLe && r.sortieLe > g.derniereSortie) g.derniereSortie = r.sortieLe;
    par.set(cle(r.atelier), g);
  }
  return [...par.values()]
    .map((g) => ({ ...g, jours: g.premiereSortie ? ecartJours(g.premiereSortie, aujourdhui) : 0 }))
    .filter((g) => !g.derniereSortie || ecartJours(g.derniereSortie, aujourdhui) >= seuilJours)
    .sort((a, b) => b.jours - a.jours);
}

/* ═══════════ 8 · produit déclaré mais pas reçu ═══════════ */

export type EcartProduitRecu = { produit: number; recu: number; ecart: number; complet: boolean };

/** Pièces déclarées produites par le sous-traitant qui ne sont pas encore
 * entrées chez nous (bons de réception). `complet` : tout est déclaré produit. */
export function ecartProduitRecu(v: { qte: number; produit: number; recu: number }): EcartProduitRecu | null {
  const produit = Math.min(Math.max(0, v.produit), Math.max(0, v.qte) || v.produit);
  const ecart = produit - Math.max(0, v.recu);
  if (produit <= 0 || ecart <= 0) return null;
  return { produit, recu: Math.max(0, v.recu), ecart, complet: v.qte > 0 && produit >= v.qte };
}

/* ═══════════ affichage ═══════════ */

export const dateFr = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "—");
export const nomCommande = (c: { modele: string; client: string }) => [c.modele || "Modèle ?", c.client].filter(Boolean).join(" · ");
