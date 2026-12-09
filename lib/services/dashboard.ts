import "server-only";
import {
  facturationMensuelle,
  margesFaconniers,
  repartitionProduction,
  type LigneCoutee,
  type MargesFaconniers,
  type PointFacturation,
  type RepartitionProduction,
} from "@/lib/domain/graphiques";
import { getCostLines } from "@/lib/services/facturation";
import { listCommandesAval } from "@/lib/services/aval";
import { listCommandes } from "@/lib/services/commandes";
import { listPreparation } from "@/lib/services/preparation";
import { getFactures } from "@/lib/services/facturation";
import { getChaines, getJournees, getModeles } from "@/lib/services/gpao";
import { listActionsRegistre } from "@/lib/services/qc";
import { listLots } from "@/lib/services/tissu";
import { reliquatsTissu } from "@/lib/services/matiere-tissu";
import { relances as relancesFournitures } from "@/lib/services/fournitures";
import { enRetard } from "@/lib/domain/actions-qualite";
import type { Tone } from "@/components/shared/status-badge";
import {
  type Devise,
  LISTE_DEVISES,
  type Montants,
  type VueDevise,
  convertir,
  deviseOu,
  totaliser,
} from "@/lib/domain/montants";
import { listTauxChange } from "@/lib/services/taux-change";

const aujourdhui = () => new Date().toISOString().slice(0, 10);

/** Marge en % du CA, devise par devise (une seule quand la vue est convertie). */
function margePctParDevise(ca: Montants, marge: Montants): Montants {
  const out: Montants = {};
  for (const d of LISTE_DEVISES) {
    const c = ca[d];
    if (c !== undefined && c > 0) out[d] = Math.round(((marge[d] ?? 0) / c) * 100);
  }
  return out;
}

const WEEKDAY_FR = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];

export type CockpitData = {
  pipeline: { commandes: number; matieres: number; prepa: number; production: number; magasin: number };
  insights: { tone: string; text: string; href: string }[];
  /** Montants HT, séparés par devise ou convertis selon la vue. */
  kpis: {
    caEnCours: Montants;
    margeBrute: Montants;
    margePct: Montants;
    facture: Montants;
    /** Montants exclus faute de taux de change (vue convertie). */
    nonConvertis: number;
    nbFactures: number;
    enRetard: number;
  };
  nbCommandes: number;
  nbFacturesActives: number;
  chains: { nom: string; spec: string; ouv: number; pcs: number; rend: number; color: string }[];
  week: { d: string; iso: string; v: number }[];
};

export async function getCockpitData(vue: VueDevise = "par-devise"): Promise<CockpitData> {
  const [commandes, prepa, magasin, factures, chaines, journees, modeles, taux] =
    await Promise.all([
      listCommandes(),
      listPreparation(),
      listCommandesAval({ archived: false }),
      getFactures(),
      getChaines(),
      getJournees(),
      getModeles(),
      listTauxChange(),
    ]);

  const actives = commandes.filter((c) => c.statutKey !== "livree");

  // Le pipeline lit désormais les feux : « matières » = tissu pas encore
  // conforme, « prépa » = tête de série pas encore OK production.
  const feu = (r: (typeof prepa)[number], id: string) => r.feux.find((f) => f.id === id)!;
  /* Un OF rattaché n'alerte pas sur sa matière : son porteur le fait pour tout
     le groupe. Compter les quatre OF d'une même référence annoncerait quatre
     tissus manquants là où il n'en manque qu'un — et enverrait le magasin
     chercher trois réceptions qui n'existent pas. */
  const tissusPending = prepa.filter((r) => !r.lancee && !r.porteurOf && feu(r, "tissu").etat.kind !== "ok");
  const beNoOk = prepa.filter((r) => !r.lancee && !r.okPro);
  const pretes = prepa.filter((r) => r.pret && !r.lancee);
  const late = commandes.filter((c) => c.statutKey === "retard");
  const unassigned = commandes.filter((c) => !c.assigne);

  const sansModele = commandesSansModeleGpao(commandes, prepa, modeles);

  /* Valeurs propres : une commande découpée apparaît dans la liste avec sa
   * mère et ses parts, et additionner les deux compterait deux fois les
   * pièces réparties. Sans découpe, le propre est le tout. */
  // Une commande encore ouverte n'a pas de date de vente : on la convertit au taux du jour.
  const jour = aujourdhui();
  const caEnCours = totaliser(
    actives.map((c) => ({ devise: c.devise, montant: c.caPropre, date: jour })),
    vue,
    taux,
  );
  const margeBrute = totaliser(
    commandes.map((c) => ({ devise: c.devise, montant: c.margePropre, date: jour })),
    vue,
    taux,
  );
  // Une facture, elle, au taux de sa date.
  const factureNet = totaliser(
    factures
      .filter((f) => f.type !== "proforma")
      .map((f) => ({ devise: f.devise, date: f.date, montant: f.type === "avoir" ? -f.total : f.total })),
    vue,
    taux,
  );
  const nbFactures = factures.filter((f) => f.type === "facture").length;

  // GPAO chains: latest journée per chaîne → pieces + rendement (mirrors store.ts).
  const modeleSam = new Map(modeles.map((m) => [m.id, m.sam]));
  const latestByChaine = new Map<number, (typeof journees)[number]>();
  for (const j of journees) {
    const prev = latestByChaine.get(j.chaineId);
    if (!prev || j.date > prev.date) latestByChaine.set(j.chaineId, j);
  }
  const STAGE_COLORS = ["var(--s1)", "var(--s2)", "var(--s4)", "var(--s3)", "var(--s5)"];
  const chains = chaines.map((c, i) => {
    const j = latestByChaine.get(c.id);
    let pcs = 0;
    let rend = 0;
    if (j) {
      for (const col of j.cols) {
        const v = (j.sortie as Record<string, number>)[col];
        if (typeof v === "number") pcs += v;
      }
      const sam = modeleSam.get(j.modeleId) ?? 0;
      const dispo = j.effectif * j.nbHeures * 3600;
      rend = dispo > 0 ? Math.round(((pcs * sam) / dispo) * 100) : 0;
    }
    return { nom: c.nom, spec: c.chef || "—", ouv: c.ouvrieres.length, pcs, rend, color: STAGE_COLORS[i % STAGE_COLORS.length] };
  });

  // Production over the last 7 days from GPAO journées' sortie totals.
  const today = new Date();
  const week = Array.from({ length: 7 }, (_, k) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (6 - k));
    const iso = d.toISOString().slice(0, 10);
    let v = 0;
    for (const j of journees) {
      if (j.date !== iso) continue;
      for (const col of j.cols) {
        const val = (j.sortie as Record<string, number>)[col];
        if (typeof val === "number") v += val;
      }
    }
    return { d: WEEKDAY_FR[d.getDay()], iso, v };
  });

  return {
    pipeline: {
      commandes: actives.length,
      matieres: tissusPending.length,
      prepa: beNoOk.length,
      production: prepa.filter((r) => r.lancee).length,
      magasin: magasin.filter((m) => m.stockQte > 0 && m.etatMagasin !== "expedie").length,
    },
    insights: [
      late.length && { tone: "danger", text: `${late.length} commande(s) en retard de livraison`, href: "/commandes" },
      unassigned.length && { tone: "warning", text: `${unassigned.length} commande(s) non assignées (chaîne/façonnier)`, href: "/commandes" },
      pretes.length && { tone: "success", text: `${pretes.length} commande(s) prête(s) à lancer — tous les feux au vert`, href: "/dt" },
      tissusPending.length && { tone: "stage-2", text: `${tissusPending.length} tissu(s) non conforme(s) ou en attente de contrôle`, href: "/magtissu" },
      beNoOk.length && { tone: "stage-3", text: `${beNoOk.length} tête(s) de série en attente OK PRO client`, href: "/dt" },
      sansModele.length && {
        tone: "purple",
        text: `${sansModele.length} commande(s) lancée(s) en chaîne sans modèle GPAO relié — leur production ne remonte pas`,
        href: "/gpao_prod",
      },
    ].filter(Boolean) as CockpitData["insights"],
    kpis: {
      caEnCours: caEnCours.montants,
      margeBrute: margeBrute.montants,
      margePct: margePctParDevise(caEnCours.montants, margeBrute.montants),
      facture: factureNet.montants,
      nonConvertis: caEnCours.nonConvertis + factureNet.nonConvertis,
      nbFactures,
      enRetard: late.length,
    },
    nbCommandes: actives.length,
    nbFacturesActives: nbFactures,
    chains,
    week,
  };
}

/** Commandes lancées sur une chaîne interne, non livrées, sans modèle GPAO
 * relié. Un OF rattaché à un porteur est ignoré : c'est le porteur qui porte
 * le modèle du groupe. */
function commandesSansModeleGpao(
  commandes: Awaited<ReturnType<typeof listCommandes>>,
  prepa: Awaited<ReturnType<typeof listPreparation>>,
  modeles: { commandeId: number | null }[],
) {
  const relies = new Set(modeles.map((m) => m.commandeId).filter((id): id is number => id != null));
  const lancees = new Map(prepa.map((r) => [r.id, r]));
  return commandes.filter((c) => {
    const r = lancees.get(c.id);
    return (
      c.chaineId != null &&
      !c.faconnierId &&
      c.statutKey !== "livree" &&
      c.statutKey !== "archivee" &&
      !!r?.lancee &&
      !r.porteurOf &&
      !relies.has(c.id)
    );
  });
}

/* ─────────── Computed alertes (replaces the static seeded rows) ─────────── */
export type AlertItem = {
  iconName: string;
  tone: Tone;
  title: string;
  detail: string;
  level: [Tone, string];
};

export type AlertesData = { alerts: AlertItem[]; total: number; critiques: number; avertissements: number };

const MARGE_MINI = 0.15; // marge brute < 15 % du CA ligne → alerte

/** Absences non justifiées au-delà de 48 h (module RH) : la lettre
 * recommandée est préparée en brouillon au passage. */
async function alertesAbsences(): Promise<AlertItem[]> {
  try {
    const { genererLettresAbsence } = await import("@/lib/rh/absences-48h-db");
    const cas = await genererLettresAbsence();
    return cas.map((c) => ({
      iconName: "Clock",
      tone: "danger" as Tone,
      title: `Absence non justifiée > 48 h — ${c.nom || c.emp}${c.matricule ? ` (${c.matricule})` : ""}`,
      detail: `${c.jours.length} jour(s) d'absence depuis le ${c.debut.split("-").reverse().join("/")} sans justificatif · ${
        c.piece ? `lettre recommandée ${c.piece.ref} ${c.piece.statut === "brouillon" ? "prête à relire et envoyer" : "envoyée"}` : "lettre à préparer"
      } (RH › Dossiers disciplinaires)`,
      level: ["danger", "RH"] as [Tone, string],
    }));
  } catch {
    return [];
  }
}

export async function getAlertes(): Promise<AlertesData> {
  const [commandes, prepa, magasin, modeles, actions, lots, rel] = await Promise.all([
    listCommandes(),
    listPreparation(),
    listCommandesAval({ archived: false }),
    getModeles(),
    listActionsRegistre(),
    listLots(),
    relancesFournitures(),
  ]);
  const aRelancer = new Map(rel.clients.flatMap((r) => r.commandes.map((c) => [c.id, { ...c, client: r.client }] as const)));

  const alerts: AlertItem[] = [...(await alertesAbsences())];

  for (const c of commandes) {
    if (c.statutKey === "retard") {
      alerts.push({
        iconName: "TriangleAlert",
        tone: "danger",
        title: `Retard livraison — ${c.of}`,
        detail: `${c.client} · ${c.modele} · ${c.retard[1]}`,
        level: ["danger", "Critique"],
      });
    }
  }

  /* Les alertes matières et TDS viennent maintenant des feux : une commande
   * déjà lancée ne remonte plus, et une réception dont la date est dépassée
   * devient visible — ce que les tables d'affichage ne savaient pas faire. */
  for (const r of prepa) {
    if (r.lancee) continue;
    const tissu = r.feux.find((f) => f.id === "tissu")!;
    if (tissu.etat.kind === "ko") {
      alerts.push({
        iconName: "Layers",
        tone: "danger",
        title: `Tissu refusé — ${r.of}`,
        detail: `${r.modele} · ${r.couleur || r.client}`,
        level: ["danger", "Critique"],
      });
    } else if (tissu.etat.kind !== "ok") {
      alerts.push({
        iconName: "Layers",
        tone: "warning",
        title: `Tissu — ${r.of}`,
        detail: `${r.modele} · ${tissu.etat.label}`,
        level: ["warning", "À vérifier"],
      });
    }
    if (r.joursRetardReception != null) {
      alerts.push({
        iconName: "Clock",
        tone: "danger",
        title: `Réception tissu en retard — ${r.of}`,
        detail: `${r.modele} · prévue le ${r.receptTissu}, ${Math.abs(r.joursRetardReception)} j de retard`,
        level: ["danger", "Critique"],
      });
    }
    if (r.ecartTissu != null && r.ecartTissu < 0) {
      alerts.push({
        iconName: "AlertCircle",
        tone: "danger",
        title: `Métrage insuffisant — ${r.of}`,
        detail: `${r.modele} · manque ${Math.abs(r.ecartTissu).toFixed(1)} m sur ${r.besoinTissu.toFixed(1)} m`,
        level: ["danger", "Critique"],
      });
    }

    const four = r.feux.find((f) => f.id === "four")!;
    const relance = aRelancer.get(r.id);
    if (relance && (relance.niveau === "urgent" || relance.niveau === "retard")) {
      // L'export approche et il manque encore des fournitures : relancer le client.
      alerts.push({
        iconName: "Boxes",
        tone: "danger",
        title: `Relancer ${relance.client} — fournitures ${r.of}`,
        detail: `${relance.manques.length} référence(s) manquante(s) · export ${relance.joursRestants != null && relance.joursRestants < 0 ? `dépassé de ${-relance.joursRestants} j` : `dans ${relance.joursRestants} j`}`,
        level: ["danger", "Relance"],
      });
    } else if (four.etat.kind !== "ok") {
      alerts.push({
        iconName: "Boxes",
        tone: "warning",
        title: `Fournitures — ${r.of}`,
        detail: `${r.modele} · ${four.etat.label}`,
        level: ["warning", "À vérifier"],
      });
    }

    if (!r.okPro) {
      const derniere = r.tds.at(-1);
      alerts.push({
        iconName: "PencilRuler",
        tone: "warning",
        title: derniere
          ? `TDS${derniere.n} ${derniere.verdict === "refus" ? "refusée" : "en attente client"} — ${r.of}`
          : `Tête de série à lancer — ${r.of}`,
        detail: `${r.modele} · ${r.client}`,
        level: ["warning", derniere?.verdict === "refus" ? "À relancer" : "À suivre"],
      });
    }
  }

  // Une dérogation reste signalée après le lancement : c'est une dette de
  // conformité, pas un incident passé.
  for (const r of prepa) {
    if (r.lancement?.derogationMotif) {
      alerts.push({
        iconName: "TriangleAlert",
        tone: "danger",
        title: `Lancée par dérogation — ${r.of}`,
        detail: `${r.modele} · ${r.lancement.derogationManques.join(" · ") || r.lancement.derogationMotif}`,
        level: ["danger", "Conformité"],
      });
    }
  }

  for (const c of commandes) {
    if (!c.assigne) {
      alerts.push({
        iconName: "Clock",
        tone: "warning",
        title: `Commande non assignée — ${c.of}`,
        detail: `${c.client} · ${c.modele}`,
        level: ["warning", "À planifier"],
      });
    }
    if (c.margeUnitaire < 0) {
      alerts.push({
        iconName: "Euro",
        tone: "danger",
        title: `Marge négative — ${c.of}`,
        detail: `${c.client} · ${c.modele} · ${c.margeUnitaire.toFixed(2)} €/pcs`,
        level: ["danger", "Critique"],
      });
    } else if (c.ca > 0 && c.margePct < MARGE_MINI * 100) {
      alerts.push({
        iconName: "Euro",
        tone: "warning",
        title: `Marge faible — ${c.of}`,
        detail: `${c.client} · ${Math.round(c.margePct)}% du CA`,
        level: ["warning", "Surveiller"],
      });
    }
  }

  /* Tissu reçu en écart avec le BL du client (manque, laize, défauts) et pas
   * encore coupé : c'est maintenant qu'il faut réclamer. */
  for (const l of lots) {
    if (!l.ecarts.aReclamer || l.bilan.consomme > 0) continue;
    alerts.push({
      iconName: "Layers",
      tone: "danger",
      title: `Tissu à réclamer — lot ${l.identifiant}${l.client ? ` (${l.client})` : ""}`,
      detail: l.ecarts.motifs.slice(0, 2).join(" · "),
      level: ["danger", "Réclamation"],
    });
  }
  /* Reliquats de tissu restés en magasin après la coupe : à rendre au client. */
  for (const g of (await reliquatsTissu(lots)).groupes) {
    alerts.push({
      iconName: "Layers",
      tone: "warning",
      title: `Reliquats tissu à rendre — ${g.client}`,
      detail: `${g.saison} · ${g.lots.length} lot(s) · ${Object.entries(g.totalParUnite).map(([u, v]) => `${v} ${u}`).join(" · ")}`,
      level: ["warning", "Magasin tissu"],
    });
  }

  /* Actions qualité (contrôle, QRQC, plans) dont l'échéance est passée. */
  const jour = new Date().toISOString().slice(0, 10);
  for (const a of actions.filter((x) => enRetard(x, jour))) {
    alerts.push({
      iconName: "ShieldCheck",
      tone: a.priorite === "haute" ? "danger" : "warning",
      title: `Action qualité en retard${a.of ? ` — ${a.of}` : ""}`,
      detail: `${a.action || a.defaut || "Action sans libellé"} · ${a.responsable || "sans responsable"} · échéance ${a.echeance.split("-").reverse().join("/")}`,
      level: a.priorite === "haute" ? ["danger", "Critique"] : ["warning", "Qualité"],
    });
  }

  /* Remplace l'ancienne « Modèle sans gamme SAM », qui comparait les commandes
   * à une table de démonstration et alertait sur presque tout. Le vrai trou :
   * une commande lancée sur une chaîne interne dont aucun modèle GPAO n'est
   * relié — les pièces saisies en chaîne ne comptent pas dans son avancement. */
  for (const c of commandesSansModeleGpao(commandes, prepa, modeles)) {
    alerts.push({
      iconName: "Factory",
      tone: "warning",
      title: `Production non reliée — ${c.of}`,
      detail: `${c.modele} · ${c.chaine} : aucun modèle GPAO relié à cette commande, la production saisie ne remonte pas dans l'avancement`,
      level: ["warning", "GPAO"],
    });
  }

  /* Le magasin remonte ce qui dort : un lot complet non expédié est du CA
   * immobilisé, et un lot préparé sans bon de livraison est un oubli. */
  for (const m of magasin) {
    if (m.etatMagasin === "expedie" || m.stockQte <= 0) continue;
    // Stock réel (entré − déjà expédié) couvrant tout le reste à livrer.
    if (m.stockQte >= m.qte - m.expedieQte) {
      alerts.push({
        iconName: "Truck",
        tone: "warning",
        title: `Lot complet à expédier — ${m.of}`,
        detail: `${m.client} · ${m.modele} · ${m.stockQte} pcs au magasin`,
        level: ["warning", "À expédier"],
      });
    }
    if (m.ncAttente > 0) {
      alerts.push({
        iconName: "AlertCircle",
        tone: "warning",
        title: `Non conformes façonnier sans décision — ${m.of}`,
        detail: `${m.modele} · ${m.ncAttente} pcs à retoucher ou mettre au rebut`,
        level: ["warning", "Magasin"],
      });
    }
  }

  // Critiques first, then warnings.
  alerts.sort((a, b) => (a.level[0] === "danger" ? 0 : 1) - (b.level[0] === "danger" ? 0 : 1));

  const critiques = alerts.filter((a) => a.level[0] === "danger").length;
  return { alerts, total: alerts.length, critiques, avertissements: alerts.length - critiques };
}

export type StatsRow = {
  unite: string;
  /** Devise de `ca` et `marge` (celle de la vue quand elle est convertie). */
  devise: Devise;
  cmd: number;
  pieces: number;
  produit: number;
  av: number;
  ca: number;
  marge: number;
};

/* ─────────── Séries pour les graphiques ─────────── */

const nombreOuNull = (v: string): number | null => {
  if (v === "" || v == null) return null;
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/**
 * Aplatit factures + annotations de coût en lignes exploitables par
 * `lib/domain/graphiques`. C'est la seule jointure : le domaine ne connaît
 * ni la base ni la forme des factures.
 */
/** Lignes de facture annotées de leur coût, regroupées par devise — ou
 * converties dans la devise de la vue, chaque facture au taux de sa date. */
export async function getLignesCoutees(vue: VueDevise = "par-devise"): Promise<Map<Devise, LigneCoutee[]>> {
  const [factures, couts, taux] = await Promise.all([getFactures(), getCostLines(), listTauxChange()]);
  const out = new Map<Devise, LigneCoutee[]>();
  for (const f of factures) {
    const de = deviseOu(f.devise);
    const cible = vue === "par-devise" ? de : vue;
    const k = convertir(1, de, cible, f.date, taux);
    if (k === null) continue; // pas de taux : exclu plutôt que faux
    const annotations = couts[`${f.id}|${f.type}`]?.lines ?? {};
    const lignes = out.get(cible) ?? [];
    f.lignes.forEach((l, i) => {
      const c = annotations[i];
      const saisi = nombreOuNull(c?.cout ?? "");
      lignes.push({
        date: f.date,
        type: f.type,
        qte: l.qte,
        mt: l.mt * k,
        pu: l.pu * k,
        lieu: c?.lieu ?? "",
        faconnier: c?.fac ?? "",
        // Convention de l'écran Factures : en interne le coût vaut le prix
        // facturé (marge nulle), la case n'étant pas saisissable.
        cout: c?.lieu === "interne" ? l.pu * k : saisi === null ? null : saisi * k,
      });
    });
    out.set(cible, lignes);
  }
  return out;
}

export type GraphiquesFinance = { devise: Devise; facturation: PointFacturation[]; marges: MargesFaconniers }[];

export async function getGraphiquesFinance(vue: VueDevise = "par-devise"): Promise<GraphiquesFinance> {
  const parDevise = await getLignesCoutees(vue);
  return LISTE_DEVISES.filter((d) => parDevise.has(d)).map((devise) => {
    const lignes = parDevise.get(devise)!;
    return { devise, facturation: facturationMensuelle(lignes), marges: margesFaconniers(lignes) };
  });
}

export async function getStatsData(vue: VueDevise = "par-devise"): Promise<{
  rows: StatsRow[];
  totals: { ca: Montants; marge: Montants; pieces: number; nonConvertis: number };
  repartition: RepartitionProduction;
}> {
  const [commandes, taux] = await Promise.all([listCommandes(), listTauxChange()]);
  const jour = aujourdhui();
  const by = new Map<string, StatsRow>();
  let nonConvertis = 0;
  for (const c of commandes) {
    // Une ligne par client ET devise : des euros et des dinars ne se somment pas.
    const devise = vue === "par-devise" ? c.devise : vue;
    const kDev = convertir(1, c.devise, devise, jour, taux);
    if (kDev === null) {
      nonConvertis++;
      continue;
    }
    const k = `${c.client || "—"}|${devise}`;
    const row = by.get(k) ?? { unite: c.client || "—", devise, cmd: 0, pieces: 0, produit: 0, av: 0, ca: 0, marge: 0 };
    // Une sous-commande n'est pas une commande de plus pour le client : c'est
    // une part de la sienne. Elle pèse en pièces et en euros, pas en nombre.
    if (c.parentId == null) row.cmd += 1;
    row.pieces += c.qtePropre;
    row.produit += c.produit;
    row.ca += c.caPropre * kDev;
    row.marge += c.margePropre * kDev;
    by.set(k, row);
  }
  const rows = [...by.values()]
    .map((r) => ({ ...r, av: r.pieces > 0 ? Math.round((r.produit / r.pieces) * 100) : 0 }))
    .sort((a, b) => b.ca - a.ca);
  const totals = {
    ca: totaliser(rows.map((r) => ({ devise: r.devise, montant: r.ca, date: jour })), "par-devise").montants,
    marge: totaliser(rows.map((r) => ({ devise: r.devise, montant: r.marge, date: jour })), "par-devise").montants,
    pieces: rows.reduce((s, r) => s + r.pieces, 0),
    nonConvertis,
  };
  // La répartition ne porte que sur ce qui reste à produire : une commande
  // livrée n'occupe plus ni l'atelier ni un façonnier.
  const repartition = repartitionProduction(
    commandes.filter((c) => c.statutKey !== "livree").map((c) => ({ assigne: c.assigne ?? "", qte: c.qtePropre })),
  );
  return { rows, totals, repartition };
}
