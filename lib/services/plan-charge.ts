import "server-only";
import { inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { br, commandeLancement, faconnier, stDeclaration } from "@/lib/db/schema";
import * as pc from "@/lib/domain/plan-charge";
import { estSousTraitee, todayISO } from "@/lib/domain/commande";
import { listCommandes, type CommandeRow } from "@/lib/services/commandes";
import { avancementDeclare } from "@/lib/services/avancement-declare";
import { chargerRouleaux } from "@/lib/services/rouleaux";
import { getReglagesPlanCharge } from "@/lib/services/plan-charge-reglages";

/* Plan de charge : ce que le bureau calculait à la main.
 *
 *  1. les commandes en retard et la date qu'on peut annoncer au client
 *     (arrivée réelle du tissu + délai, hors dimanche et fériés) ;
 *  2. la capacité de chaque atelier et le jour où il aura fini son en-cours ;
 *  3. une proposition d'atelier pour chaque commande sans atelier ;
 *  4. l'en-cours de l'usine DBS par client et par modèle ;
 *  6-8. les points à vérifier : avancement jamais saisi, tissu resté chez un
 *     façonnier sans commande, pièces déclarées produites mais pas reçues.
 *
 * Lecture seule : rien n'est écrit ici. L'affectation se fait par une action
 * explicite (lib/actions/plan-charge.ts), commande par commande. */

export type LigneRetard = {
  id: number;
  modele: string;
  client: string;
  atelier: string;
  qte: number;
  produit: number;
  dateExport: string;
  joursRetard: number;
  tissuRecuLe: string;
  dateProposee: string;
  /** Tissu + délai est déjà passé : date à fixer à la main. */
  dateDepassee: boolean;
  /** Fin de production prévue à la capacité de l'atelier ("" si non assignée). */
  finPrevue: string;
};

export type LigneAvancement = { id: number; modele: string; client: string; atelier: string; qte: number; lanceeLe: string; derniereSaisie: string; jours: number };
export type LigneEcartRecu = { id: number; modele: string; client: string; atelier: string; qte: number } & pc.EcartProduitRecu;

export type PlanCharge = {
  aujourdhui: string;
  reglages: pc.ReglagesPlanCharge;
  retards: LigneRetard[];
  ateliers: pc.AtelierCharge[];
  propositions: pc.Proposition[];
  candidats: pc.Candidat[];
  interne: pc.AtelierCharge | null;
  enCoursInterne: pc.EnCoursClient[];
  avancementNonSaisi: LigneAvancement[];
  tissuDormant: pc.TissuDormant[];
  ecartsRecus: LigneEcartRecu[];
};

const enCours = (c: CommandeRow) => !c.archived && c.cycle === "active" && c.statutKey !== "livree";
const jourIso = (d: unknown) => (d == null ? "" : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Jours de retard sur l'export prévu, tant que la commande n'est pas partie. */
const joursRetard = (c: CommandeRow) =>
  !c.dateExportReel && c.retardJours != null && c.retardJours < 0 ? -c.retardJours : null;

export async function getPlanCharge(): Promise<PlanCharge> {
  const aujourdhui = todayISO();
  const [reglages, toutes, facs] = await Promise.all([
    getReglagesPlanCharge(),
    listCommandes(),
    db.select({ id: faconnier.id, nom: faconnier.nom, specialite: faconnier.specialite }).from(faconnier).orderBy(faconnier.nom),
  ]);
  const cal: pc.Calendrier = { feries: reglages.feries, samedi: reglages.samedi };
  const actives = toutes.filter(enCours);
  const ids = actives.map((c) => c.id);

  const [declares, lancements, saisies, recus, rouleaux] = await Promise.all([
    avancementDeclare(ids),
    ids.length ? db.select({ id: commandeLancement.commandeId, date: commandeLancement.date }).from(commandeLancement).where(inArray(commandeLancement.commandeId, ids)) : Promise.resolve([]),
    ids.length
      ? db
          .select({ id: stDeclaration.commandeId, jour: sql<string>`max(${stDeclaration.jour})` })
          .from(stDeclaration)
          .where(inArray(stDeclaration.commandeId, ids))
          .groupBy(stDeclaration.commandeId)
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ id: br.commandeId, recu: sql<number>`coalesce(sum(${br.qteRecue}), 0)::int` })
          .from(br)
          .where(inArray(br.commandeId, ids))
          .groupBy(br.commandeId)
      : Promise.resolve([]),
    chargerRouleaux(),
  ]);
  const lanceeLe = new Map(lancements.map((l) => [l.id, jourIso(l.date)]));
  const derniereSaisie = new Map(saisies.map((s) => [s.id, jourIso(s.jour)]));
  const recu = new Map(recus.map((r) => [r.id, Number(r.recu) || 0]));

  /* La production connue : la saisie du bureau ou, si elle est plus avancée,
   * la déclaration du soir du sous-traitant. */
  const produitConnu = (c: CommandeRow) => Math.max(c.produit, declares.get(c.id)?.produit ?? 0);

  const versCharge = (c: CommandeRow): pc.CommandeCharge => ({
    id: c.id,
    modele: c.modele,
    client: c.client,
    refArticle: c.refArticle,
    couleur: c.couleur,
    qte: c.qtePropre,
    produit: produitConnu(c),
    dateExport: c.exportPrev || c.dateExport,
    joursRetard: joursRetard(c),
    tissuRecuLe: c.tissuRecuLe,
  });

  /* ── 2 · ateliers : tous les façonniers du référentiel, l'interne regroupé ── */
  const parAtelier = new Map<string, CommandeRow[]>();
  const libres: CommandeRow[] = [];
  for (const c of actives) {
    if (pc.estInterne(c)) parAtelier.set(pc.ATELIER_INTERNE, [...(parAtelier.get(pc.ATELIER_INTERNE) ?? []), c]);
    else if (c.faconnier) parAtelier.set(c.faconnier, [...(parAtelier.get(c.faconnier) ?? []), c]);
    else libres.push(c);
  }
  const facInterne = facs.find((f) => pc.estInterne({ faconnier: f.nom }));
  const fiches = [
    { atelier: pc.ATELIER_INTERNE, faconnierId: facInterne?.id ?? null, interne: true, specialite: facInterne?.specialite ?? "" },
    ...facs.filter((f) => !pc.estInterne({ faconnier: f.nom })).map((f) => ({ atelier: f.nom, faconnierId: f.id, interne: false, specialite: f.specialite })),
  ];
  // Un façonnier assigné mais absent du référentiel (cas d'une reprise) reste visible.
  for (const nom of parAtelier.keys()) if (!fiches.some((f) => f.atelier === nom)) fiches.push({ atelier: nom, faconnierId: null, interne: false, specialite: "" });

  const ateliers: pc.AtelierCharge[] = fiches.map((f) => {
    const saisie = f.interne ? undefined : f.faconnierId != null ? reglages.capacites[String(f.faconnierId)] : undefined;
    const capacite = f.interne ? reglages.capaciteInterne : saisie ?? reglages.capaciteDefaut;
    const cmds = (parAtelier.get(f.atelier) ?? []).map(versCharge);
    const plan = pc.planifierAtelier(cmds, Math.max(1, capacite), aujourdhui, cal);
    return {
      ...f,
      capacite,
      capaciteSaisie: f.interne || saisie !== undefined,
      nbCommandes: plan.commandes.length,
      reste: plan.reste,
      libreLe: plan.libreLe,
      commandes: plan.commandes,
    };
  });
  ateliers.sort((a, b) => Number(b.interne) - Number(a.interne) || (b.reste > 0 ? 1 : 0) - (a.reste > 0 ? 1 : 0) || a.libreLe.localeCompare(b.libreLe) || a.atelier.localeCompare(b.atelier));
  const interne = ateliers.find((a) => a.interne) ?? null;

  /* ── 3 · propositions pour les commandes sans atelier ── */
  const candidats: pc.Candidat[] = ateliers
    .filter((a) => a.faconnierId != null && a.capacite > 0)
    .map((a) => ({ atelier: a.atelier, faconnierId: a.faconnierId, capacite: a.capacite, libreLe: a.libreLe, specialite: a.specialite }));
  const propositions = pc.proposerAffectations(libres.map(versCharge), candidats, cal);

  /* ── 1 · retards et nouvelle date ── */
  const finPrevue = new Map<number, string>();
  for (const a of ateliers) for (const c of a.commandes) finPrevue.set(c.id, c.fin);
  const retards: LigneRetard[] = actives
    .filter((c) => (joursRetard(c) ?? 0) > 0)
    .map((c) => ({ c, prop: pc.propositionLivraison(c.tissuRecuLe, reglages.delaiSemaines, aujourdhui, cal) }))
    .map(({ c, prop }) => ({
      id: c.id,
      modele: c.modele,
      client: c.client,
      atelier: pc.estInterne(c) ? pc.ATELIER_INTERNE : c.faconnier,
      qte: c.qtePropre,
      produit: produitConnu(c),
      dateExport: c.exportPrev || c.dateExport,
      joursRetard: joursRetard(c) ?? 0,
      tissuRecuLe: c.tissuRecuLe,
      dateProposee: prop.date,
      dateDepassee: prop.depassee,
      finPrevue: finPrevue.get(c.id) ?? "",
    }))
    .sort((a, b) => b.joursRetard - a.joursRetard);

  /* ── 6 · avancement jamais saisi chez un sous-traitant ── */
  const avancementNonSaisi: LigneAvancement[] = [];
  for (const c of actives) {
    const r = pc.avancementNonSaisi({
      sousTraitee: estSousTraitee(c),
      lanceeLe: lanceeLe.get(c.id) ?? "",
      coupe: c.coupeQte,
      produit: produitConnu(c),
      derniereSaisie: derniereSaisie.get(c.id) ?? "",
      aujourdhui,
      seuilJours: reglages.joursSansAvancement,
    });
    if (r) avancementNonSaisi.push({ id: c.id, modele: c.modele, client: c.client, atelier: c.faconnier, qte: c.qtePropre, lanceeLe: lanceeLe.get(c.id) ?? "", derniereSaisie: derniereSaisie.get(c.id) ?? "", jours: r.jours });
  }
  avancementNonSaisi.sort((a, b) => b.jours - a.jours);

  /* ── 7 · tissu chez un façonnier qui n'a plus de commande en cours ── */
  const ateliersActifs = new Set(actives.filter((c) => c.faconnier).map((c) => c.faconnier));
  const dehors: pc.RouleauDehors[] = rouleaux
    .filter((r) => r.chez.startsWith("chez ") && r.bilan.enCoupe > 0.001 && !r.lot.archive)
    .map((r) => ({ code: r.code, atelier: r.chez.slice(5).trim(), metrage: r.bilan.enCoupe, sortieLe: r.sortieLe, unite: r.lot.unite || "m" }))
    .filter((r) => r.atelier && r.atelier !== "un sous-traitant");
  const tissuDormant = pc.tissuDormant(dehors, ateliersActifs, aujourdhui, reglages.joursTissuDormant);

  /* ── 8 · pièces déclarées produites mais pas encore reçues ── */
  const ecartsRecus: LigneEcartRecu[] = [];
  for (const c of actives) {
    if (!estSousTraitee(c)) continue;
    const e = pc.ecartProduitRecu({ qte: c.qtePropre, produit: produitConnu(c), recu: recu.get(c.id) ?? 0 });
    if (e) ecartsRecus.push({ id: c.id, modele: c.modele, client: c.client, atelier: c.faconnier, qte: c.qtePropre, ...e });
  }
  ecartsRecus.sort((a, b) => Number(b.complet) - Number(a.complet) || b.ecart - a.ecart);

  return {
    aujourdhui,
    reglages,
    retards,
    ateliers,
    propositions,
    candidats,
    interne,
    enCoursInterne: interne ? pc.enCoursParClient(interne.commandes) : [],
    avancementNonSaisi,
    tissuDormant,
    ecartsRecus,
  };
}
