"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "./gpao.css";
import * as gpao from "./actions";
import { relireJournee, saisirProduction } from "@/lib/actions/saisie-gpao";
import type { Saisie } from "@/lib/domain/saisie-gpao";
import * as pq from "@/lib/domain/paquets-heure";
import { normaliserEcartPoste, normaliserSeuilEquilibrage } from "@/lib/domain/alertes-gpao";
import { annulerPassage, finirAuPoste, passagesJournee } from "@/lib/actions/paquets";
import type { BesoinChoix, PassageVue } from "@/lib/services/paquets";
import { RecapFinis } from "@/components/gpao/paquets-poste";
import {
  type Chaine,
  type GpaoState,
  type Journee,
  type Modele,
  type Ouvriere,
  SEUIL_B,
  SEUIL_H,
  SEUIL_ALERTE_DEFAUT,
  SEUIL_RET,
  TV_ROTATION_DEFAUT,
  alertesRendement,
  desequilibre,
  alertesRetouche,
  bilanSam,
  cellDetail,
  chObjH,
  chObjJour,
  chRend,
  chRetTotal,
  chSortieTotal,
  cumulModele,
  dayOuvrieres,
  derniereDateModele,
  findC,
  findDayOuv,
  findJ,
  findM,
  fmtDate,
  nextDayOuvId,
  ouvCellQte,
  ouvHasMulti,
  ouvObjAjuste,
  ouvObjH,
  ouvProd,
  ouvRend,
  ouvRet,
  ouvRetPct,
  ouvSamAt,
  rbarCls,
  rcls,
  rcol,
  retcol,
  rosterPourEdition,
  useGpaoStore,
} from "./store";
import { cleNom } from "@/lib/domain/atelier";
import { assurerOperations } from "@/lib/actions/atelier";
import type { CommandeInterne } from "./store";
import { ChaineModal, ModeleModal, NewDayModal, OuvriereModal } from "./modals";
import { ImportOuvrieresModal } from "./import-ouvrieres";
import { PostesHeureModal } from "./postes-heure";
import { ArretsModal } from "./arrets";
import { HistoView } from "./histo";
import { GardeRobeView } from "./garde-robe";
import { SimulationView } from "./simulation";
import { RentabiliteView } from "./rentabilite";
import { coutHoraireStandard, type ParamsUsine } from "@/lib/domain/cout-usine";
import { prixPlancher } from "@/lib/domain/rentabilite";
import { EquilibragePanel } from "./equilibrage-panel";
import { ReglagesAnnonceVocale } from "./annonce-vocale";
import type { ReglagesAnnonce } from "@/lib/domain/annonce-vocale";
import { ArretsRetouchesView } from "./arrets-retouches";
import { TvMode } from "./tv-mode";
import { imprimerFicheModele, imprimerResumeProduction } from "./impressions";

type View = "jours" | "jour" | "chaines" | "modeles" | "cumul" | "histo" | "garderobe" | "simulation" | "arrets" | "rentabilite";

/** Map a DB journée row (objManuel is nullable) to the client Journee shape. */
/** Message quand l'appel au serveur n'a pas abouti du tout. */
const ECHEC_APPEL = "⚠ Saisie NON enregistrée — vérifiez la connexion puis rechargez la page";

function normJournee(row: Record<string, unknown>): Journee {
  const r = row as Journee & { objManuel: number | null };
  return { ...r, objManuel: r.objManuel ?? undefined };
}

/** Durée lisible : « 90s » → « 1 min 30 s ». */
function fmtDuree(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}min${s}` : `${m}min`;
}

export default function GpaoApp({
  initialState,
  clients,
  commandesInternes = [],
}: {
  initialState: GpaoState;
  clients: string[];
  commandesInternes?: CommandeInterne[];
}) {
  const router = useRouter();
  const { state, mutate } = useGpaoStore(initialState);

  const [view, setView] = useState<View>("jours");
  const [currentDayId, setCurrentDayId] = useState<number | null>(null);
  const [currentChaineId, setCurrentChaineId] = useState<number | null>(null);
  const [tvOpen, setTvOpen] = useState(false);
  const [savedAt, setSavedAt] = useState<string>("");

  // modal state
  const [newDay, setNewDay] = useState(false);
  const [chaineModal, setChaineModal] = useState<{ open: boolean; edit: Chaine | null }>({ open: false, edit: null });
  const [modeleModal, setModeleModal] = useState<{ open: boolean; edit: Modele | null }>({ open: false, edit: null });
  const [ouvModal, setOuvModal] = useState<{ open: boolean; chaineId: number; ouv: Ouvriere | null }>({
    open: false,
    chaineId: 0,
    ouv: null,
  });
  /** Édition de l'effectif du jour — distincte de `ouvModal`, qui touche la chaîne. */
  const [ouvJourModal, setOuvJourModal] = useState<{ open: boolean; ouv: Ouvriere | null }>({
    open: false,
    ouv: null,
  });
  const [posteHeureOuv, setPosteHeureOuv] = useState<number | null>(null);
  const [arretsOuv, setArretsOuv] = useState<number | null>(null);

  /* Enregistre la liste d'arrêts d'une ouvrière pour la journée courante. */
  const saveArrets = (ouvId: number, liste: { motif: string; secondes: number }[]) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j || j.cloture) return;
    const arrets = { ...(j.arrets || {}) };
    if (liste.length) arrets[ouvId] = liste;
    else delete arrets[ouvId];
    saisir(j.id, [{ type: "arrets", ouvId, liste }], { arrets });
  };
  const [importOuv, setImportOuv] = useState<number | null>(null);

  // toast
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((m: string) => {
    setToastMsg(m);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(""), 2600);
  }, []);

  const markSaved = useCallback(() => {
    setSavedAt("✓ " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
  }, []);

  const go = (p: View) => setView(p);

  /** Persist a partial journée patch to the shared DB (optimistic UI already
   * applied by the caller). Errors surface as a toast + refresh from server. */
  const persistDay = useCallback(
    (id: number, patch: Partial<Journee>) => {
      gpao
        .updateDay(id, patch as Record<string, unknown>)
        .then((res) => {
          if (!res.ok) {
            toast("⚠ " + (res.error || "Échec de l'enregistrement"));
            router.refresh();
          }
        })
        // L'appel lui-même a échoué (réseau, ou page restée ouverte pendant
        // une mise à jour) : sans ce catch, la saisie disparaissait en silence.
        .catch(() => toast(ECHEC_APPEL));
    },
    [router, toast],
  );
  /** Apply an optimistic patch onto the current journée then persist it. */
  const patchDay = (id: number, patch: Partial<Journee>) => {
    mutate((s) => {
      const j = findJ(s, id);
      if (j) Object.assign(j, patch);
    });
    markSaved();
    persistDay(id, patch);
  };

  /* ─────────── saisie de production : case par case ───────────
     La tablette de l'agent de méthode écrit dans la même journée. On n'envoie
     donc plus la matrice entière (qui écrasait ses cases) mais la seule case
     modifiée ; le serveur l'applique sur la version à jour et renvoie la
     journée complète — saisies de la tablette comprises. */
  const enVol = useRef(0);
  const saisir = (id: number, saisies: Saisie[], optimiste: Partial<Journee>) => {
    mutate((s) => {
      const j = findJ(s, id);
      if (j) Object.assign(j, optimiste);
    });
    enVol.current++;
    saisirProduction(id, saisies)
      .then((res) => {
        enVol.current--;
        if (!res.ok) {
          toast("⚠ " + res.error);
          void relireJournee(id).then((r) => r.ok && remplacerJournee(r.journee)).catch(() => {});
          return;
        }
        markSaved();
        // Une réponse plus ancienne ne doit pas effacer une frappe encore en vol.
        if (enVol.current === 0) remplacerJournee(res.journee);
      })
      .catch(() => {
        enVol.current--;
        setSavedAt("");
        toast(ECHEC_APPEL);
      });
  };
  const remplacerJournee = (row: Record<string, unknown>) => {
    const nj = normJournee(row);
    mutate((s) => {
      const i = s.journees.findIndex((x) => x.id === nj.id);
      if (i >= 0) s.journees[i] = nj;
    });
  };

  /* La journée ouverte se relit toute seule : ce que l'agent tape sur la
   * tablette apparaît ici sans recharger la page. */
  useEffect(() => {
    if (view !== "jour" || currentDayId == null) return;
    const id = currentDayId;
    const t = setInterval(() => {
      if (enVol.current > 0 || document.hidden) return;
      relireJournee(id)
        .then((r) => {
          if (r.ok && enVol.current === 0) remplacerJournee(r.journee);
        })
        .catch(() => {
          /* relecture manquée : la suivante rattrapera */
        });
    }, 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, currentDayId]);

  /* ─────────── data ops ─────────── */
  const createDay = async (d: { date: string; chaineId: number; modeleId: number; effectif: number; nbHeures: number }) => {
    const res = await gpao.createDay(d);
    if (!res.ok) return toast("⚠ " + res.error);
    const j = normJournee(res.row);
    mutate((s) => s.journees.push(j));
    markSaved();
    setNewDay(false);
    setCurrentDayId(j.id);
    setView("jour");
    toast("✅ Journée créée");
  };
  const delDay = async (id: number) => {
    if (!confirm("Supprimer cette journée et toutes ses données ?")) return;
    const res = await gpao.deleteDay(id);
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => (s.journees = s.journees.filter((j) => j.id !== id)));
    markSaved();
    toast("🗑 Journée supprimée");
  };
  const setSortie = (col: string, val: string) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j || j.cloture) return;
    const sortie = { ...j.sortie };
    const v = val.trim();
    let valeur: number | null = null;
    if (v === "") delete sortie[col];
    else {
      const n = parseFloat(v.replace(",", "."));
      valeur = isNaN(n) ? 0 : n;
      sortie[col] = valeur;
    }
    if ((j.sortie[col] ?? null) === valeur) return;
    saisir(j.id, [{ type: "sortie", col, valeur }], { sortie });
  };
  const setOp = (ouvId: number, col: string, val: string) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j || j.cloture) return;
    const ops = { ...j.ops, [ouvId]: { ...(j.ops[ouvId] || {}) } };
    const v = val.trim().toUpperCase();
    let valeur: number | "RI" | "ABS" | null = null;
    if (v === "") delete ops[ouvId][col];
    else if (v === "RI" || v === "ABS") valeur = ops[ouvId][col] = v;
    else {
      const n = parseFloat(v.replace(",", "."));
      valeur = ops[ouvId][col] = isNaN(n) ? 0 : n;
    }
    if ((j.ops[ouvId]?.[col] ?? null) === valeur) return;
    saisir(j.id, [{ type: "op", ouvId, col, valeur }], { ops });
  };
  const setRet = (ouvId: number, val: string) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j || j.cloture) return;
    const ret = { ...(j.ret || {}) };
    const v = val.trim();
    let valeur: number | null = null;
    if (v === "") delete ret[ouvId];
    else {
      const n = parseFloat(v.replace(",", "."));
      valeur = ret[ouvId] = isNaN(n) ? 0 : n;
    }
    if ((j.ret?.[ouvId] ?? null) === valeur) return;
    saisir(j.id, [{ type: "ret", ouvId, valeur }], { ret });
  };
  const setObjManuel = (val: string) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    const v = val.trim().replace(",", ".");
    const n = parseFloat(v);
    const objManuel = v === "" || isNaN(n) || n <= 0 ? undefined : n;
    patchDay(j.id, { objManuel });
    toast(objManuel ? `🎯 Objectif fixé à ${objManuel} p/h` : "Objectif remis en automatique");
  };
  /** Corrige les heures de la journée ouverte (ex. samedi 5 h au lieu de
   * 8,25 h). Le serveur garde toutes les colonnes qui portent une saisie. */
  const setHeuresJour = (val: string) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    const id = j.id;
    gpao
      .changerHeuresDay(id, val)
      .then((res) => {
        if (!res.ok) {
          toast("⚠ " + (res.error || "Échec de l'enregistrement"));
          router.refresh();
          return;
        }
        mutate((s) => {
          const d = findJ(s, id);
          if (d) {
            d.nbHeures = res.nbHeures;
            d.cols = res.cols;
          }
        });
        markSaved();
        toast(`🕒 Journée passée à ${String(res.nbHeures).replace(".", ",")} h — objectif recalculé`);
      })
      .catch(() => toast(ECHEC_APPEL));
  };
  const toggleCloture = () => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    const nowClosed = !j.cloture;
    saisir(j.id, [{ type: "cloture", valeur: nowClosed }], { cloture: nowClosed });
    toast(nowClosed ? "✓ Journée clôturée" : "🔓 Journée réouverte");
  };
  /* ─────────── effectif du jour ───────────
     Ces trois opérations ne touchent QUE la journée ouverte : la chaîne et les
     autres journées ne bougent pas. Une journée qui n'avait pas encore
     d'effectif propre le fige au premier changement (rosterPourEdition). */

  /** Rattache un nom à sa fiche du registre quand la correspondance est sûre.
   * Un homonyme au registre ⇒ on ne choisit pas (même règle que
   * `rapprocherParNom` : relier la mauvaise personne fausse un rendement
   * individuel sans que personne ne le voie). */
  const lierAuRegistre = (nom: string): number | null => {
    const c = cleNom(nom);
    if (!c) return null;
    const trouves = state.personnes.filter((p) => !p.sortie && cleNom(p.nom) === c);
    return trouves.length === 1 ? trouves[0].id : null;
  };

  const saveOuvJour = async (data: { nom: string; poste: string; sam: number }) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    if (j.cloture) return toast("Journée clôturée — rouvrez-la pour modifier");
    if (!data.nom) return toast("⚠ Nom requis");

    const roster = rosterPourEdition(state, j);
    const editId = ouvJourModal.ouv?.id;
    let cibleId: number;
    if (editId != null) {
      const o = roster.find((x) => x.id === editId);
      if (!o) return;
      // Même nom → même fiche ; nom changé → c'est une autre personne, on relie le nouveau nom.
      const memePersonne = cleNom(o.nom) === cleNom(data.nom);
      Object.assign(o, data, { personnelId: memePersonne ? (o.personnelId ?? lierAuRegistre(data.nom)) : lierAuRegistre(data.nom) });
      cibleId = editId;
    } else {
      cibleId = nextDayOuvId(roster);
      roster.push({ id: cibleId, ...data, personnelId: lierAuRegistre(data.nom) });
    }

    /* Passe par le serveur plutôt que par patchDay : c'est lui qui complète le
     * catalogue d'opérations et le registre du personnel, et qui renvoie
     * l'effectif enrichi du rattachement qu'il a pu établir. */
    setOuvJourModal({ open: false, ouv: null });
    const res = await gpao.enregistrerEffectifJour(j.id, roster, cibleId);
    if (!res.ok) {
      toast("⚠ " + res.error);
      router.refresh();
      return;
    }
    mutate((s) => {
      const cible = findJ(s, j.id);
      if (cible) cible.ouvrieres = res.roster;
    });
    markSaved();
    if (res.personne.creee) {
      toast(`✅ Enregistrée · fiche personnel créée (matricule provisoire ${res.personne.matricule})`);
      router.refresh();
    } else {
      toast(editId != null ? "✅ Ouvrière du jour modifiée" : "✅ Ouvrière ajoutée à cette journée");
    }
  };

  const delOuvJour = (ouvId: number) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    if (j.cloture) return toast("Journée clôturée — rouvrez-la pour modifier");
    const o = findDayOuv(state, j, ouvId);
    if (!confirm(`Retirer ${o?.nom ?? "cette ouvrière"} de cette journée uniquement ?`)) return;
    const roster = rosterPourEdition(state, j).filter((x) => x.id !== ouvId);
    /* La saisie de l'ouvrière retirée part avec elle : la laisser en place
     * gonflerait la sortie chaîne sans qu'aucune ligne ne l'explique. */
    const sansOuv = <T,>(m: Record<number, T> | undefined) => {
      const out = { ...(m || {}) };
      delete out[ouvId];
      return out;
    };
    saisir(j.id, [{ type: "retirerOuvriere", ouvId }], {
      ouvrieres: roster,
      ops: sansOuv(j.ops),
      ret: sansOuv(j.ret),
      opsSam: sansOuv(j.opsSam),
      opsPoste: sansOuv(j.opsPoste),
      opsDetail: sansOuv(j.opsDetail),
      arrets: sansOuv(j.arrets),
    });
    toast("🗑 Retirée de cette journée");
  };

  const dupDay = async (id: number) => {
    const src = findJ(state, id);
    if (!src) return;
    const nd = prompt("Date de la nouvelle journée (AAAA-MM-JJ) :", new Date().toISOString().slice(0, 10));
    if (!nd) return;
    const res = await gpao.duplicateDay({
      date: nd,
      chaineId: src.chaineId,
      modeleId: src.modeleId,
      effectif: src.effectif,
      nbHeures: src.nbHeures,
      cols: src.cols.slice(),
      ouvrieres: dayOuvrieres(state, src).map((o) => ({ ...o })),
      objManuel: src.objManuel || null,
    });
    if (!res.ok) return toast("⚠ " + res.error);
    const nj = normJournee(res.row);
    mutate((s) => s.journees.push(nj));
    markSaved();
    setCurrentDayId(nj.id);
    setView("jour");
    toast("⎘ Journée dupliquée — chaîne et ouvrières conservées, saisie vierge");
  };
  /** Persist the postes-par-heure editor output (computed in the modal). */
  const savePosteHeure = (
    ouvId: number,
    result: {
      ops: Record<string, number | null>;
      sm: Record<string, number>;
      pm: Record<string, string>;
      dt: Record<string, { poste: string; sam: number; qte: number }[]>;
    },
  ) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    const ops = { ...j.ops, [ouvId]: { ...(j.ops[ouvId] || {}) } };
    const opsSam = { ...(j.opsSam || {}) };
    const opsPoste = { ...(j.opsPoste || {}) };
    const opsDetail = { ...(j.opsDetail || {}) };
    for (const [hour, qte] of Object.entries(result.ops)) {
      if (qte === null) delete ops[ouvId][hour];
      else ops[ouvId][hour] = qte;
    }
    if (Object.keys(result.sm).length) opsSam[ouvId] = result.sm;
    else delete opsSam[ouvId];
    if (Object.keys(result.pm).length) opsPoste[ouvId] = result.pm;
    else delete opsPoste[ouvId];
    if (Object.keys(result.dt).length) opsDetail[ouvId] = result.dt;
    else delete opsDetail[ouvId];
    // Même contenu, exprimé heure par heure pour le serveur.
    const o = findDayOuv(state, j, ouvId);
    const heures: Record<string, { poste: string; sam: number; qte: number }[]> = {};
    for (const [hour, qte] of Object.entries(result.ops)) {
      if (qte === null) continue;
      heures[hour] = result.dt[hour] ?? [{ poste: result.pm[hour] ?? o?.poste ?? "", sam: result.sm[hour] ?? o?.sam ?? 0, qte }];
    }
    saisir(j.id, [{ type: "postesJour", ouvId, heures }], { ops, opsSam, opsPoste, opsDetail });
    setPosteHeureOuv(null);
    toast("✅ Opérations par heure enregistrées");

    /* Les libellés tapés ici entrent au catalogue. C'est le point de saisie qui
     * en produisait le plus de variantes : une ouvrière qui dépanne ailleurs
     * tape le poste de la collègue, à sa façon. */
    const postes = [
      ...Object.entries(result.pm).map(([h, nom]) => ({ nom, sam: result.sm[h] ?? 0 })),
      ...Object.values(result.dt).flatMap((d) => d.map((x) => ({ nom: x.poste, sam: x.sam }))),
    ];
    if (postes.length) void assurerOperations(postes);
  };
  const resetPosteHeure = (ouvId: number) => {
    const j = currentDayId != null ? findJ(state, currentDayId) : null;
    if (!j) return;
    const opsSam = { ...(j.opsSam || {}) };
    const opsPoste = { ...(j.opsPoste || {}) };
    const opsDetail = { ...(j.opsDetail || {}) };
    delete opsSam[ouvId];
    delete opsPoste[ouvId];
    delete opsDetail[ouvId];
    saisir(j.id, [{ type: "postesReset", ouvId }], { opsSam, opsPoste, opsDetail });
    setPosteHeureOuv(null);
    toast("Réinitialisé");
  };

  const saveChaine = async (data: { nom: string; chef: string; effectif: number }) => {
    if (!data.nom) return toast("⚠ Nom requis");
    const editId = chaineModal.edit?.id;
    const res = await gpao.saveChaine({ id: editId, nom: data.nom, chef: data.chef, effectif: data.effectif });
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => {
      if (editId) {
        const c = findC(s, editId);
        if (c) {
          c.nom = data.nom;
          c.chef = data.chef;
          c.effectif = data.effectif;
        }
      } else {
        s.chaines.push({ id: res.id, nom: data.nom, chef: data.chef, effectif: data.effectif, ouvrieres: [] });
      }
    });
    if (!editId) setCurrentChaineId(res.id);
    markSaved();
    setChaineModal({ open: false, edit: null });
    toast("✅ Chaîne enregistrée");
  };
  const delChaine = async (id: number) => {
    const used = state.journees.some((j) => j.chaineId === id);
    if (used && !confirm("Cette chaîne a des journées enregistrées. Supprimer quand même ?")) return;
    if (!used && !confirm("Supprimer cette chaîne ?")) return;
    const res = await gpao.deleteChaine(id);
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => (s.chaines = s.chaines.filter((c) => c.id !== id)));
    if (currentChaineId === id) setCurrentChaineId(null);
    markSaved();
    toast("🗑 Chaîne supprimée");
  };
  const saveOuv = async (data: { nom: string; poste: string; sam: number }) => {
    if (!data.nom) return toast("⚠ Nom requis");
    const editId = ouvModal.ouv?.id;
    const chaineId = ouvModal.chaineId;
    const res = await gpao.saveOuvriere({ id: editId, chaineId, ...data });
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => {
      const c = findC(s, chaineId);
      if (!c) return;
      if (editId) {
        const o = c.ouvrieres.find((x) => x.id === editId);
        if (o) {
          const memePersonne = cleNom(o.nom) === cleNom(data.nom) && o.personnelId != null;
          Object.assign(o, data, memePersonne ? {} : { personnelId: res.personne.personnelId });
        }
      } else {
        c.ouvrieres.push({ id: res.id, ...data, personnelId: res.personne.personnelId });
      }
    });
    markSaved();
    setOuvModal({ open: false, chaineId: 0, ouv: null });
    if (res.personne.creee) {
      toast(`✅ Enregistrée · fiche personnel créée (matricule provisoire ${res.personne.matricule})`);
      router.refresh();
    } else toast("✅ Ouvrière enregistrée");
  };
  /** Cadence de rotation TV : réglée une fois, partagée par tous les postes. */
  const majTvRotSec = async (v: number) => {
    const tvRotSec = Math.max(3, Math.min(300, Math.round(v) || TV_ROTATION_DEFAUT));
    if (tvRotSec === state.reglages.tvRotSec) return;
    mutate((s) => {
      s.reglages.tvRotSec = tvRotSec;
    });
    const res = await gpao.enregistrerReglages({ tvRotSec });
    if (!res.ok) return toast("⚠ " + res.error);
    toast(`⏱ Rotation TV : ${tvRotSec} s par chaîne`);
  };

  /** Seuil d'alerte de rendement, commun à tous les postes. */
  const majSeuilAlerte = async (v: number) => {
    const seuilAlerte = Math.max(1, Math.min(200, Math.round(v) || SEUIL_ALERTE_DEFAUT));
    if (seuilAlerte === state.reglages.seuilAlerte) return;
    mutate((s) => {
      s.reglages.seuilAlerte = seuilAlerte;
    });
    const res = await gpao.enregistrerReglages({ seuilAlerte });
    if (!res.ok) return toast("⚠ " + res.error);
    toast(`⚠ Alerte rendement sous ${seuilAlerte} %`);
  };

  /** Seuils des alertes d'équilibrage (écart d'un poste à la moyenne, indice
   * minimum de la chaîne) : communs à tous les postes et à l'écran Alertes. */
  const majReglagesEquilibrage = async (r: { ecartPoste?: number; seuilEquilibrage?: number }) => {
    const ecartPoste = r.ecartPoste !== undefined ? normaliserEcartPoste(r.ecartPoste) : state.reglages.ecartPoste;
    const seuilEquilibrage =
      r.seuilEquilibrage !== undefined ? normaliserSeuilEquilibrage(r.seuilEquilibrage) : state.reglages.seuilEquilibrage;
    if (ecartPoste === state.reglages.ecartPoste && seuilEquilibrage === state.reglages.seuilEquilibrage) return;
    mutate((s) => {
      s.reglages.ecartPoste = ecartPoste;
      s.reglages.seuilEquilibrage = seuilEquilibrage;
    });
    const res = await gpao.enregistrerReglages({ ecartPoste, seuilEquilibrage });
    if (!res.ok) return toast("⚠ " + res.error);
    toast(`⚖️ Alerte si un poste s'écarte de ${ecartPoste} % de la moyenne ou si l'indice passe sous ${seuilEquilibrage} %`);
  };

  /** Annonce vocale horaire de l'écran d'atelier : un seul réglage pour l'usine. */
  const majAnnonce = async (annonce: ReglagesAnnonce) => {
    if (JSON.stringify(annonce) === JSON.stringify(state.reglages.annonce)) return;
    const avant = state.reglages.annonce;
    mutate((s) => {
      s.reglages.annonce = annonce;
    });
    const res = await gpao.enregistrerReglages({ annonce });
    if (!res.ok) return toast("⚠ " + res.error);
    if (avant?.actif !== annonce.actif)
      toast(annonce.actif ? `🔊 Annonce vocale activée (chaque heure à :${String(annonce.minute).padStart(2, "0")})` : "🔇 Annonce vocale désactivée");
    else toast("🔊 Annonce vocale enregistrée");
  };

  /** Relevé des paquets : allumé ou éteint pour toute l'usine. Éteint, les
   * écrans redeviennent exactement ceux d'avant — rien n'est perdu. */
  const majSuiviPaquets = async (v: boolean) => {
    if (v === state.reglages.suiviPaquets) return;
    mutate((s) => {
      s.reglages.suiviPaquets = v;
    });
    const res = await gpao.enregistrerReglages({ suiviPaquets: v });
    if (!res.ok) return toast("⚠ " + res.error);
    toast(v ? "🏷 Relevé des paquets activé" : "Relevé des paquets masqué (rien n'est effacé)");
  };
  /** Pièces par paquet de l'usine, quand le modèle n'en fixe pas. */
  const majTaillePaquet = async (v: number) => {
    const taillePaquet = Math.max(1, Math.min(pq.PAQUET_MAX, Math.round(v) || pq.TAILLE_PAQUET_DEFAUT));
    if (taillePaquet === state.reglages.taillePaquet) return;
    mutate((s) => {
      s.reglages.taillePaquet = taillePaquet;
    });
    const res = await gpao.enregistrerReglages({ taillePaquet });
    if (!res.ok) return toast("⚠ " + res.error);
    toast(`🏷 Paquets de ${taillePaquet} pièces par défaut`);
  };

  const importerOuvrieres = async (chaineId: number, lignes: { nom: string; poste: string; sam: number }[]) => {
    setImportOuv(null);
    const res = await gpao.importerOuvrieres(chaineId, lignes);
    if (!res.ok) return toast("⚠ " + res.error);
    markSaved();
    router.refresh();
    toast(
      `✅ ${res.creees} ouvrière(s) importée(s)` +
        (res.fiches ? ` · ${res.fiches} fiche(s) personnel créée(s)` : ""),
    );
  };

  const delOuv = async (chId: number, ouvId: number) => {
    if (!confirm("Supprimer cette ouvrière de la chaîne ?")) return;
    const res = await gpao.deleteOuvriere(ouvId);
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => {
      const c = findC(s, chId);
      if (c) c.ouvrieres = c.ouvrieres.filter((o) => o.id !== ouvId);
    });
    markSaved();
    toast("🗑 Supprimée");
  };
  const saveModele = async (data: {
    nom: string;
    ref: string;
    client: string;
    sam: number;
    qte: number;
    estimEff: number;
    commandeId: number | null;
  }) => {
    if (!data.nom) return toast("⚠ Nom requis");
    const editId = modeleModal.edit?.id;
    const res = await gpao.saveModele({ id: editId, ...data });
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => {
      if (editId) {
        const m = findM(s, editId);
        if (m) Object.assign(m, data);
      } else {
        s.modeles.push({ id: res.id, ...data, archive: false });
      }
    });
    markSaved();
    setModeleModal({ open: false, edit: null });
    toast("✅ Modèle enregistré");
  };
  /** Archiver n'efface rien : le modèle quitte les listes actives et le choix
   * d'une nouvelle journée, et se retrouve par le filtre « Archivés ». */
  const archiverModele = async (m: Modele) => {
    if (!m.archive) {
      const prod = cumulModele(state, m.id);
      const pct = m.qte > 0 ? Math.round((prod / m.qte) * 100) : 0;
      if (
        pct < 100 &&
        !confirm(
          `Ce modèle n'est qu'à ${pct} % (${prod}/${m.qte}).\nL'archiver quand même ?\n\n` +
            "Il restera consultable dans le filtre « Archivés » : rien n'est supprimé.",
        )
      )
        return;
    }
    const res = await gpao.archiverModele(m.id, !m.archive);
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => {
      const cible = findM(s, m.id);
      if (cible) cible.archive = !m.archive;
    });
    markSaved();
    toast(m.archive ? "♻ Modèle réactivé" : "📦 Modèle archivé — filtre « Archivés » pour le retrouver");
  };

  const delModele = async (id: number) => {
    if (state.journees.some((j) => j.modeleId === id))
      return toast("⚠ Modèle utilisé dans des journées — suppression impossible");
    if (!confirm("Supprimer ce modèle ?")) return;
    const res = await gpao.deleteModele(id);
    if (!res.ok) return toast("⚠ " + res.error);
    mutate((s) => (s.modeles = s.modeles.filter((m) => m.id !== id)));
    markSaved();
    toast("🗑 Modèle supprimé");
  };

  const openNewDay = () => {
    if (!state.chaines.length) {
      toast("⚠ Créez d'abord une chaîne");
      return setView("chaines");
    }
    if (!state.modeles.length) {
      toast("⚠ Créez d'abord un modèle");
      return setView("modeles");
    }
    setNewDay(true);
  };

  const printReport = () => printJournee(state, currentDayId!);

  const NAV: { id: View; label: string }[] = [
    { id: "jours", label: "📅 Journées" },
    { id: "chaines", label: "🧵 Chaînes" },
    { id: "modeles", label: "👔 Modèles" },
    { id: "cumul", label: "📊 Cumul production" },
    { id: "histo", label: "🕓 Historique ouvrière" },
    { id: "garderobe", label: "👗 Garde-robe" },
    { id: "arrets", label: "🛠 Arrêts & retouches" },
    { id: "simulation", label: "🧮 Simulation" },
    { id: "rentabilite", label: "💰 Rentabilité" },
  ];

  const journee = currentDayId !== null ? findJ(state, currentDayId) : null;

  return (
    <div className="gp -mx-7 -my-6 min-h-[calc(100vh-60px)]">
      <header className="hdr">
        <span style={{ fontSize: 20 }}>🏭</span>
        <h1>GPAO Production</h1>
        <span className="tag">AGENT DE MÉTHODE — DBS FASHION</span>
        <div className="right">
          <span className="saved">{savedAt}</span>
          <a
            className="btn sm"
            href="/gpao_prod/qr-saisie"
            target="_blank"
            rel="noreferrer"
            title="QR à scanner avec la tablette : saisie de production heure par heure en chaîne"
            style={{ background: "#1a2540", color: "#fff", borderColor: "#2a3f6e" }}
          >
            📱 QR saisie tablette
          </a>
          <button
            className="btn green sm"
            onClick={() => {
              router.refresh();
              toast("💾 Données synchronisées (partagées)");
            }}
          >
            💾 Synchroniser
          </button>
        </div>
      </header>

      <nav className="nav">
        {NAV.map((n) => (
          <div
            key={n.id}
            className={`t${view === n.id || (view === "jour" && n.id === "jours") ? " on" : ""}`}
            onClick={() => go(n.id)}
          >
            {n.label}
          </div>
        ))}
      </nav>

      {view === "jours" && (
        <JoursView
          state={state}
          onOpen={(id) => {
            setCurrentDayId(id);
            setView("jour");
          }}
          onDelete={delDay}
          onNew={openNewDay}
        />
      )}

      {view === "jour" && journee && (
        <JourDetail
          state={state}
          journee={journee}
          onBack={() => setView("jours")}
          onSortie={setSortie}
          onOp={setOp}
          onSuiviPaquets={majSuiviPaquets}
          toast={toast}
          onTaillePaquet={majTaillePaquet}
          onRet={setRet}
          onObjManuel={setObjManuel}
          onHeures={setHeuresJour}
          onPostesHeure={setPosteHeureOuv}
          onArrets={setArretsOuv}
          onDup={dupDay}
          onToggleCloture={toggleCloture}
          onPrint={printReport}
          onTv={() => setTvOpen(true)}
          onAddOuvJour={() => setOuvJourModal({ open: true, ouv: null })}
          onEditOuvJour={(o) => setOuvJourModal({ open: true, ouv: o })}
          onDelOuvJour={delOuvJour}
          onTvRotSec={majTvRotSec}
          onSeuilAlerte={majSeuilAlerte}
          onReglagesEquilibrage={majReglagesEquilibrage}
          onAnnonce={majAnnonce}
        />
      )}

      {view === "chaines" && (
        <ChainesView
          state={state}
          currentChaineId={currentChaineId}
          onSelect={setCurrentChaineId}
          onNewChaine={() => setChaineModal({ open: true, edit: null })}
          onEditChaine={(c) => setChaineModal({ open: true, edit: c })}
          onDeleteChaine={delChaine}
          onNewOuv={(chId) => setOuvModal({ open: true, chaineId: chId, ouv: null })}
          onEditOuv={(chId, o) => setOuvModal({ open: true, chaineId: chId, ouv: o })}
          onDeleteOuv={delOuv}
          onImport={(chId) => setImportOuv(chId)}
        />
      )}

      {view === "modeles" && (
        <ModelesView
          state={state}
          onNew={() => setModeleModal({ open: true, edit: null })}
          onEdit={(m) => setModeleModal({ open: true, edit: m })}
          onDelete={delModele}
        />
      )}

      {view === "cumul" && (
        <CumulView
          state={state}
          onArchiver={archiverModele}
          onOpenDay={(id) => {
            setCurrentDayId(id);
            setView("jour");
          }}
        />
      )}

      {view === "histo" && (
        <HistoView
          state={state}
          onOpenDay={(id) => {
            setCurrentDayId(id);
            setView("jour");
          }}
        />
      )}

      {view === "garderobe" && <GardeRobeView state={state} />}

      {view === "arrets" && <ArretsRetouchesView state={state} />}

      {view === "simulation" && <SimulationView />}

      {view === "rentabilite" && <RentabiliteView state={state} />}

      {/* modals */}
      {newDay && <NewDayModal state={state} onClose={() => setNewDay(false)} onCreate={createDay} />}
      {chaineModal.open && (
        <ChaineModal edit={chaineModal.edit} onClose={() => setChaineModal({ open: false, edit: null })} onSave={saveChaine} />
      )}
      {modeleModal.open && (
        <ModeleModal
          edit={modeleModal.edit}
          clients={clients}
          commandesInternes={commandesInternes}
          effectifDefaut={
            (currentChaineId !== null ? findC(state, currentChaineId)?.effectif : 0) ||
            state.chaines[0]?.effectif ||
            undefined
          }
          onClose={() => setModeleModal({ open: false, edit: null })}
          onSave={saveModele}
        />
      )}

      {importOuv !== null && (
        <ImportOuvrieresModal
          chaines={state.chaines}
          chaineId={importOuv}
          onClose={() => setImportOuv(null)}
          onImport={importerOuvrieres}
        />
      )}
      {ouvModal.open && (
        <OuvriereModal
          edit={ouvModal.ouv}
          noms={state.personnes.filter((p) => !p.sortie).map((p) => p.nom)}
          operations={state.operations}
          onClose={() => setOuvModal({ open: false, chaineId: 0, ouv: null })}
          onSave={saveOuv}
        />
      )}

      {ouvJourModal.open && (
        <OuvriereModal
          edit={ouvJourModal.ouv}
          noms={state.personnes.filter((p) => !p.sortie).map((p) => p.nom)}
          operations={state.operations}
          titre={ouvJourModal.ouv ? "✏ Ouvrière — cette journée" : "👤 Ajouter une ouvrière — cette journée"}
          aide="Ne modifie que cette journée : ni la chaîne, ni les autres jours."
          onClose={() => setOuvJourModal({ open: false, ouv: null })}
          onSave={saveOuvJour}
        />
      )}

      {posteHeureOuv !== null && journee && (
        <PostesHeureModal
          journee={journee}
          roster={dayOuvrieres(state, journee)}
          operations={state.operations}
          ouvId={posteHeureOuv}
          onClose={() => setPosteHeureOuv(null)}
          onSave={savePosteHeure}
          onReset={resetPosteHeure}
        />
      )}

      {arretsOuv !== null && journee && (
        <ArretsModal
          journee={journee}
          roster={dayOuvrieres(state, journee)}
          ouvId={arretsOuv}
          onClose={() => setArretsOuv(null)}
          onSave={(liste) => {
            saveArrets(arretsOuv, liste);
            setArretsOuv(null);
          }}
        />
      )}

      {tvOpen && journee && <TvMode state={state} journee={journee} onExit={() => setTvOpen(false)} />}

      {toastMsg && <div className="gp-toast show">{toastMsg}</div>}
    </div>
  );
}

/* ═══════════════════ JOURNÉES (liste) ═══════════════════ */
type TriJour = "datedesc" | "dateasc" | "rend" | "sortie";

function JoursView({
  state,
  onOpen,
  onDelete,
  onNew,
}: {
  state: GpaoState;
  onOpen: (id: number) => void;
  onDelete: (id: number) => void;
  onNew: () => void;
}) {
  const [q, setQ] = useState("");
  const [modeleId, setModeleId] = useState("");
  const [etat, setEtat] = useState<"" | "encours" | "cloturees">("");
  const [tri, setTri] = useState<TriJour>("datedesc");

  /* 128 journées à l'écran : sans recherche ni filtre, retrouver « la chaîne 2
   * du 7 août » se fait à l'œil, en faisant défiler. */
  const sorted = useMemo(() => {
    const n = q.trim().toLowerCase();
    return state.journees
      .filter((j) => {
        if (modeleId && String(j.modeleId) !== modeleId) return false;
        if (etat === "encours" && j.cloture) return false;
        if (etat === "cloturees" && !j.cloture) return false;
        if (!n) return true;
        const c = findC(state, j.chaineId);
        const m = findM(state, j.modeleId);
        const texte = `${j.date} ${c?.nom ?? ""} ${m ? `${m.nom} ${m.ref} ${m.client}` : ""}`.toLowerCase();
        return texte.includes(n);
      })
      .sort((a, b) => {
        if (tri === "dateasc") return a.date.localeCompare(b.date);
        if (tri === "rend") return chRend(state, b) - chRend(state, a);
        if (tri === "sortie") return chSortieTotal(b) - chSortieTotal(a);
        return b.date.localeCompare(a.date);
      });
  }, [state, q, modeleId, etat, tri]);

  const modelesTries = useMemo(
    () => state.modeles.slice().sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
    [state.modeles],
  );

  return (
    <div className="page">
      <h2 className="sec">
        📅 Journées de production <span className="cnt">{sorted.length}</span>
        <button className="btn primary" style={{ marginLeft: "auto" }} onClick={onNew}>
          ＋ Nouvelle journée
        </button>
      </h2>

      {state.journees.length > 0 && (
        <div className="gp-filtres">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="🔎 Modèle, réf, client ou chaîne…"
            style={{ flex: 1, minWidth: 180 }}
          />
          <select value={modeleId} onChange={(e) => setModeleId(e.target.value)} style={{ maxWidth: 230 }}>
            <option value="">Tous les modèles</option>
            {modelesTries.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nom} — {m.ref}
                {m.archive ? " (archivé)" : ""}
              </option>
            ))}
          </select>
          <select value={etat} onChange={(e) => setEtat(e.target.value as typeof etat)}>
            <option value="">Toutes</option>
            <option value="encours">⏳ En cours</option>
            <option value="cloturees">✓ Clôturées</option>
          </select>
          <select value={tri} onChange={(e) => setTri(e.target.value as TriJour)}>
            <option value="datedesc">Tri : date ↓ (récent d&apos;abord)</option>
            <option value="dateasc">Tri : date ↑</option>
            <option value="rend">Tri : rendement</option>
            <option value="sortie">Tri : sortie</option>
          </select>
        </div>
      )}

      {state.journees.length > 0 && !sorted.length ? (
        <div className="empty">Aucune journée ne correspond à la recherche ou au filtre.</div>
      ) : !sorted.length ? (
        <div className="empty">
          Aucune journée de production.
          <br />
          Cliquez sur <b>＋ Nouvelle journée</b> pour commencer.
          <br />
          <br />
          <span style={{ fontSize: 11 }}>
            Vérifiez d&apos;abord que vos chaînes et modèles sont créés dans les onglets 🧵 et 👔.
          </span>
        </div>
      ) : (
        <div className="grid">
          {sorted.map((j) => {
            const c = findC(state, j.chaineId);
            const m = findM(state, j.modeleId);
            const r = chRend(state, j);
            const pcls = r >= SEUIL_H ? "g" : r >= SEUIL_B ? "a" : "r";
            const alertes = alertesRendement(state, j, state.reglages.seuilAlerte);
            const deseq = desequilibre(state, j);
            return (
              <div className="gc" key={j.id} onClick={() => onOpen(j.id)}>
                <button
                  className="btn-ic gdel"
                  title="Supprimer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(j.id);
                  }}
                >
                  🗑
                </button>
                <div className="gt">📅 {fmtDate(j.date)}</div>
                <div className="gs">
                  {c ? c.nom : "?"} · {m ? `${m.nom} (${m.ref})` : "?"}
                </div>
                <div style={{ marginTop: 8 }}>
                  <span className={`pill ${pcls}`}>Rendement {r}%</span>{" "}
                  {j.cloture ? <span className="pill b">✓ Clôturée</span> : <span className="pill a">En cours</span>}{" "}
                  {alertes.length > 0 && (
                    <span className="pill r" title={alertes.map((a) => `${a.ouv.nom} ${a.rend}%`).join(" · ")}>
                      ⚠ {alertes.length} &lt;{state.reglages.seuilAlerte}%
                    </span>
                  )}{" "}
                  {deseq?.alerte && (
                    <span
                      className="pill a"
                      title={[
                        ...deseq.sousMoyenne.map((p) => `Goulot ${p.poste} ${p.debit}/h (${p.ecartPct} %)`),
                        ...deseq.surMoyenne.map((p) => `${p.poste} ${p.debit}/h (+${p.ecartPct} %)`),
                        deseq.tauxEquilibrage != null ? `Indice ${deseq.tauxEquilibrage} %` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      ⚖️ Déséquilibre
                    </span>
                  )}
                </div>
                <div className="grow">
                  <span>
                    Sortie <b>{chSortieTotal(j)}</b>
                  </span>
                  <span>
                    Objectif <b>{chObjJour(state, j)}</b>
                  </span>
                  <span>
                    Ret. <b>{chRetTotal(j)}</b>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Carnet des vrais paquets de l'OF produit par ce modèle. `null` quand la
 * coupe de cet OF n'est pas suivie : la saisie retombe alors sur le calcul
 * théorique, et rien ne se bloque. */
function carnetDe(state: GpaoState, modeleId: number): pq.Carnet {
  return pq.carnet(state.carnets?.[modeleId] ?? []);
}

/* ═══════════════════ DÉTAIL JOURNÉE (saisie) ═══════════════════ */
function JourDetail({
  state,
  journee: j,
  onBack,
  onSortie,
  onOp,
  onSuiviPaquets,
  toast,
  onTaillePaquet,
  onRet,
  onObjManuel,
  onHeures,
  onPostesHeure,
  onArrets,
  onDup,
  onToggleCloture,
  onPrint,
  onTv,
  onAddOuvJour,
  onEditOuvJour,
  onDelOuvJour,
  onTvRotSec,
  onSeuilAlerte,
  onReglagesEquilibrage,
  onAnnonce,
}: {
  state: GpaoState;
  journee: Journee;
  onBack: () => void;
  onSortie: (col: string, val: string) => void;
  onOp: (ouvId: number, col: string, val: string) => void;
  onSuiviPaquets: (v: boolean) => void;
  toast: (m: string) => void;
  onTaillePaquet: (v: number) => void;
  onRet: (ouvId: number, val: string) => void;
  onObjManuel: (val: string) => void;
  onHeures: (val: string) => void;
  onPostesHeure: (ouvId: number) => void;
  onArrets: (ouvId: number) => void;
  onDup: (id: number) => void;
  onToggleCloture: () => void;
  onPrint: () => void;
  onTv: () => void;
  onAddOuvJour: () => void;
  onEditOuvJour: (o: Ouvriere) => void;
  onDelOuvJour: (ouvId: number) => void;
  onTvRotSec: (v: number) => void;
  onSeuilAlerte: (v: number) => void;
  onReglagesEquilibrage: (r: { ecartPoste?: number; seuilEquilibrage?: number }) => void;
  onAnnonce: (r: ReglagesAnnonce) => void;
}) {
  const c = findC(state, j.chaineId);
  const m = findM(state, j.modeleId);
  const roster = dayOuvrieres(state, j);
  const objH = chObjH(state, j);
  const objJ = chObjJour(state, j);
  const sortie = chSortieTotal(j);
  const r = chRend(state, j);
  const ecart = sortie - objJ;
  const retT = chRetTotal(j);
  const retPctCh = sortie > 0 ? Math.round((retT / sortie) * 1000) / 10 : 0;
  const kc = r >= SEUIL_H ? "g" : r >= SEUIL_B ? "a" : "r";
  const dis = j.cloture;
  const disStyle = dis ? { opacity: 0.55, pointerEvents: "none" as const } : undefined;

  /* Paquets FINIS AU POSTE dans cette journée (scannés sur la tablette ou
     tapés ici) : relus à l'ouverture et toutes les 20 s. */
  const [passages, setPassages] = useState<PassageVue[]>([]);
  const [versionPassages, setVersionPassages] = useState(0);
  useEffect(() => {
    if (!state.reglages.suiviPaquets) return;
    let actif = true;
    const lire = () =>
      void passagesJournee(j.id)
        .then((r) => actif && r.ok && setPassages(r.passages))
        .catch(() => {});
    lire();
    const t = setInterval(lire, 20000);
    return () => {
      actif = false;
      clearInterval(t);
    };
  }, [j.id, state.reglages.suiviPaquets, versionPassages]);

  /** Au bureau : on tape le n° (ou on scanne à la douchette) d'un paquet fini. */
  const ajouterFini = async (ouvId: number, col: string, scan: string) => {
    let demande: { scan: string; code?: string; morceau?: string; poste?: string } = { scan };
    for (let essai = 0; essai < 3; essai++) {
      const r = await finirAuPoste({ journeeId: j.id, ouvId, col, ...demande });
      if (!r.ok) return void toast("⚠ " + r.error);
      if (r.passage) {
        toast(`🏷 Paquet ${r.passage.numero}${r.passage.morceau ? ` · ${r.passage.morceau}` : ""} fini (${r.passage.qte} pcs)`);
        setVersionPassages((v) => v + 1);
        return;
      }
      const b = r.besoin as BesoinChoix;
      const options = b.besoin === "of" ? b.choix.map((c) => `${c.of}${c.couleur ? ` · ${c.couleur}` : ""} · T. ${c.taille}`) : b.besoin === "morceau" ? b.morceaux : b.postes;
      const rep = prompt(
        `${b.besoin === "of" ? `Paquet ${b.numero} : lequel ?` : b.besoin === "morceau" ? `Paquet ${b.numero} : quel morceau ?` : `Paquet ${b.numero} : quel poste ?`}\n` +
          options.map((o, i) => `${i + 1}. ${o}`).join("\n") +
          "\n\nTapez le numéro de la ligne :",
      );
      const i = Number(rep) - 1;
      if (!rep || !Number.isInteger(i) || i < 0 || i >= options.length) return;
      if (b.besoin === "of") demande = { ...demande, code: b.choix[i].code };
      else if (b.besoin === "morceau") demande = { ...demande, code: b.code, morceau: b.morceaux[i] };
      else demande = { ...demande, code: b.code, poste: b.postes[i] };
    }
  };

  const alertes = alertesRendement(state, j, state.reglages.seuilAlerte);
  const retouches = alertesRetouche(state, j);
  const deseq = desequilibre(state, j);
  const alerteEq = deseq?.alerte ? deseq : null;
  const sam = bilanSam(state, j);

  /* ─── relevé des paquets (facultatif) ───
     Le recoupement est une LECTURE : il compare ce qui est déjà saisi, il
     n'ajoute aucune production. Quand le relevé est éteint, rien de tout
     ceci n'est calculé ni affiché. */
  const suiviPaquets = state.reglages.suiviPaquets;
  const taillePq = pq.taillePaquet(m?.taillePaquet, state.reglages.taillePaquet);
  /* Les paquets réellement créés à la coupe pour l'OF de ce modèle. Avec eux,
     le scan d'une étiquette donne le numéro, le recoupement porte sur la
     vraie quantité du paquet, et un numéro inexistant est refusé. */
  const carnetPq = carnetDe(state, j.modeleId);
  const ctrlPaquets = suiviPaquets
    ? pq.controleJournee({
        lignes: roster.flatMap((o) =>
          j.cols.map((cn) => ({
            ouvId: o.id,
            nom: o.nom,
            col: cn,
            pieces: j.ops[o.id]?.[cn],
            poste: j.opsPoste?.[o.id]?.[cn] || o.poste,
            numeros: j.paquets?.[o.id]?.[cn] ?? [],
          })),
        ),
        qteOf: m?.qte,
        taille: taillePq,
        carnet: carnetPq,
      })
    : null;
  const nbPaquetsOf = carnetPq ? carnetPq.parNumero.size : pq.nbPaquetsOf(m?.qte, taillePq);
  /** Petite case « paquets finis » sous la quantité de l'heure : les morceaux
   * finis à ce poste dans l'heure, et une case pour en ajouter (n° tapé ou
   * douchette). Les anciens numéros « travaillé dessus » restent au survol. */
  const CasePaquets = ({ ouvId, col }: { ouvId: number; col: string }) => {
    if (!suiviPaquets) return null;
    const siens = passages.filter((p) => p.ouvId === ouvId && p.heure === col);
    const anciens = j.paquets?.[ouvId]?.[col] ?? [];
    const texte = siens.map((p) => `${p.numero}${p.morceau && p.morceau !== "Complet" ? `·${p.morceau.slice(0, 4)}` : ""}`).join(" ");
    return (
      <div style={{ margin: "2px auto 0", width: 64 }}>
        {siens.length > 0 && (
          <div
            title={siens.map((p) => `Paquet ${p.numero} · ${p.morceau} · ${p.of} T. ${p.taille} · ${p.qte} pcs — ${p.poste} (clic droit : annuler)`).join("\n")}
            style={{ fontSize: 9.5, fontWeight: 700, color: "#047857", lineHeight: 1.15, cursor: dis ? undefined : "context-menu" }}
            onContextMenu={(e) => {
              if (dis) return;
              e.preventDefault();
              const p = siens[siens.length - 1];
              if (!confirm(`Annuler « paquet ${p.numero} · ${p.morceau} fini au poste ${p.poste} » ? Il reste dans l'historique, barré.`)) return;
              void annulerPassage(p.id, "Annulé au bureau").then((r) => (r.ok ? setVersionPassages((v) => v + 1) : toast("⚠ " + r.error)));
            }}
          >
            🏷 {texte}
          </div>
        )}
        <input
          className="hcell"
          placeholder="🏷 fini"
          disabled={dis}
          title={
            "Paquet FINI à ce poste dans l'heure : tapez son numéro ou scannez l'étiquette (douchette)." +
            (anciens.length ? `\nAncien relevé « travaillé dessus » : ${pq.formatPaquets(anciens)}` : "")
          }
          style={{ display: "block", width: 64, fontSize: 10, padding: "2px 2px", fontWeight: 500, color: "var(--muted)", ...(disStyle ?? {}) }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const el = e.target as HTMLInputElement;
            const v = el.value.trim();
            el.value = "";
            if (v) void ajouterFini(ouvId, col, v);
          }}
        />
      </div>
    );
  };

  return (
    <div className="page">
      {(alertes.length > 0 || retouches.length > 0 || alerteEq) && (
        <div className="gp-alerte">
          {alertes.length > 0 && (
            <div>
              <b>⚠ Rendement sous {state.reglages.seuilAlerte} %</b> — {alertes.map((a) => `${a.ouv.nom} (${a.rend} %)`).join(" · ")}
            </div>
          )}
          {retouches.length > 0 && (
            <div style={{ marginTop: alertes.length ? 6 : 0 }}>
              <b>🔧 Retouches au-dessus de {SEUIL_RET} %</b> —{" "}
              {retouches.map((a) => `${a.ouv.nom} (${a.pct} %)`).join(" · ")}
            </div>
          )}
          {alerteEq && (
            <div style={{ marginTop: alertes.length || retouches.length ? 6 : 0 }}>
              <b>⚖️ Chaîne déséquilibrée</b> —{" "}
              {[
                ...alerteEq.sousMoyenne.map((p) => `goulot ${p.poste} ${p.debit}/h (${p.ecartPct} % vs moyenne ${alerteEq.moyenne}/h)`),
                ...alerteEq.surMoyenne.map((p) => `${p.poste} ${p.debit}/h (+${p.ecartPct} %) attend du travail`),
                alerteEq.tauxBas ? `indice ${alerteEq.tauxEquilibrage} % (mini ${state.reglages.seuilEquilibrage} %)` : "",
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
              — détail en bas de page.
            </div>
          )}
        </div>
      )}
      <div className="daybar">
        <button
          className="btn sm"
          style={{ background: "#2a3f6e", color: "#fff", borderColor: "#2a3f6e" }}
          onClick={onBack}
        >
          ← Journées
        </button>
        <div>
          <div className="dbl">Date</div>
          <div className="dbv">{fmtDate(j.date)}</div>
        </div>
        <div>
          <div className="dbl">Chaîne</div>
          <div className="dbv">{c ? c.nom : "?"}</div>
        </div>
        <div>
          <div className="dbl">Modèle</div>
          <div className="dbv">
            {m ? m.nom : "?"}{" "}
            <span style={{ fontSize: 12, color: "#8fa3c8" }}>
              {m ? m.ref : ""} · SAM {m ? m.sam : 0}s
            </span>
          </div>
        </div>
        <div>
          <div className="dbl">Effectif / Heures ✎</div>
          <div className="dbv">
            {j.effectif}{" "}
            <span style={{ fontSize: 12, color: "#8fa3c8" }}>
              ×{" "}
              <input
                key={`h-${j.id}-${j.nbHeures}`}
                type="number"
                step="0.25"
                min={0.5}
                max={16}
                defaultValue={j.nbHeures}
                disabled={j.cloture}
                title={j.cloture ? "Journée clôturée : réouvrez-la pour changer ses heures" : "Heures travaillées ce jour (ex. 5 le samedi) — l'objectif du jour se recalcule, les saisies ne bougent pas"}
                aria-label="Heures travaillées ce jour"
                onBlur={(e) => {
                  if (Number(e.target.value.replace(",", ".")) !== j.nbHeures) onHeures(e.target.value);
                }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                style={{
                  width: 58,
                  background: "#0f1830",
                  color: "#fff",
                  border: "1px dashed #2a3f6e",
                  borderRadius: 5,
                  textAlign: "center",
                  fontWeight: 700,
                }}
              />
              h
            </span>
          </div>
        </div>
        <div className="dright">
          <button className="btn amber sm" onClick={onPrint}>
            🖨 Rapport
          </button>
          <button className="btn tv sm" onClick={onTv} title="Afficher ici, en plein écran">
            📺 TV ici
          </button>
          <a
            className="btn tv sm"
            href={`/gpao_prod/tv/${j.id}`}
            target="_blank"
            rel="noreferrer"
            title="Ouvrir dans un onglet à poser sur l'écran d'atelier — il se rafraîchit tout seul"
          >
            📺 Écran séparé
          </a>
          <label
            className="btn sm"
            style={{ background: "#1a2540", color: "#9fb0d0", borderColor: "#2a3f6e", cursor: "default" }}
            title="Secondes d'affichage par chaîne avant rotation sur l'écran d'atelier"
          >
            ⏱{" "}
            <input
              type="number"
              min={3}
              max={300}
              defaultValue={state.reglages.tvRotSec}
              onBlur={(e) => onTvRotSec(+e.target.value)}
              style={{
                width: 46,
                background: "#0f1830",
                color: "#fff",
                border: "1px solid #2a3f6e",
                borderRadius: 5,
                textAlign: "center",
                fontWeight: 700,
              }}
            />{" "}
            s/chaîne
          </label>
          <button
            className="btn sm"
            style={{ background: "#5b3fae", color: "#fff", borderColor: "#5b3fae" }}
            onClick={() => onDup(j.id)}
          >
            ⎘ Dupliquer
          </button>
          <button
            className="btn sm"
            style={{ background: "#0f7a52", color: "#fff", borderColor: "#0f7a52" }}
            onClick={onAddOuvJour}
            disabled={j.cloture}
            title="Ajouter une ouvrière pour cette journée seulement (renfort, remplaçante)"
          >
            ＋ Ouvrière (jour)
          </button>
          {j.cloture ? (
            <button className="btn sm" onClick={onToggleCloture}>
              🔓 Réouvrir
            </button>
          ) : (
            <button className="btn green sm" onClick={onToggleCloture}>
              ✓ Clôturer
            </button>
          )}
        </div>
      </div>

      <div className="kpis">
        <div className="kpi">
          <div className="l">Objectif /H ✎</div>
          <div className="v">
            <input
              key={`obj-${j.id}-${j.objManuel ?? "auto"}`}
              type="number"
              step="0.1"
              defaultValue={objH.toFixed(1)}
              onBlur={(e) => onObjManuel(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              style={{
                width: 92,
                font: "inherit",
                fontWeight: 800,
                color: "inherit",
                border: "1px dashed #9bb",
                borderRadius: 6,
                textAlign: "center",
                background: "#f8fbff",
              }}
            />
          </div>
          <div className="s">{j.objManuel ? "objectif manuel · vider=auto" : "(eff×3600)/SAM · modifiable"}</div>
        </div>
        <div className="kpi">
          <div className="l">Objectif jour</div>
          <div className="v">{objJ}</div>
          <div className="s">sur {j.nbHeures}h</div>
        </div>
        <div className="kpi">
          <div className="l">Sortie chaîne</div>
          <div className="v" style={{ color: "var(--blue)" }}>
            {sortie}
          </div>
          <div className="s">pièces sorties</div>
        </div>
        <div className={`kpi ${kc}`}>
          <div className="l">Rendement chaîne</div>
          <div className="v" style={{ color: rcol(r) }}>
            {r}%
          </div>
          <div className="s">(sortie × SAM) / capacité</div>
        </div>
        <div className={`kpi ${ecart >= 0 ? "g" : "r"}`}>
          <div className="l">Écart</div>
          <div className="v" style={{ color: ecart >= 0 ? "var(--green)" : "var(--red)" }}>
            {ecart >= 0 ? "+" : ""}
            {ecart}
          </div>
          <div className="s">vs objectif</div>
        </div>
        <div className={`kpi ${retPctCh > SEUIL_RET ? "r" : retPctCh > 2 ? "a" : "g"}`}>
          <div className="l">Retouches</div>
          <div className="v" style={{ color: retcol(retPctCh) }}>
            {retT}
          </div>
          <div className="s">{retPctCh}% de la sortie</div>
        </div>
      </div>

      <div className="twrap">
        <table key={j.id}>
          <thead>
            <tr>
              <th style={{ width: 26 }}>#</th>
              <th style={{ textAlign: "left" }}>Ouvrière / Poste</th>
              <th>
                SAM<small>sec</small>
              </th>
              <th>Obj/H</th>
              {j.cols.map((cn) => (
                <th key={cn}>{cn}</th>
              ))}
              <th>Total</th>
              <th>
                Obj.<small>ajusté</small>
              </th>
              <th>Rend.</th>
              <th>
                Ret.<small>pcs</small>
              </th>
              <th>
                % Ret.<small>/prod</small>
              </th>
              <th>
                Arrêts<small>motif·s</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {/* SORTIE DE CHAÎNE */}
            <tr className="sortie-row">
              <td>🏁</td>
              <td className="lft">
                <div className="opname" style={{ color: "var(--blue)" }}>
                  SORTIE DE CHAÎNE
                </div>
                <div className="oppost">objectif {Math.round(objH)} p/h</div>
              </td>
              <td />
              <td style={{ fontWeight: 800, color: "var(--blue)" }}>{objH.toFixed(1)}</td>
              {j.cols.map((cn) => {
                const sv = j.sortie[cn];
                let scls = "";
                if (typeof sv === "number" && objH > 0) {
                  const p = (sv / objH) * 100;
                  scls = p >= SEUIL_H ? "ok" : p >= SEUIL_B ? "mid" : "bad";
                }
                return (
                  <td key={cn}>
                    <input
                      key={`s-${cn}-${sv ?? ""}`}
                      className={`hcell out ${scls}`}
                      defaultValue={sv === undefined ? "" : sv}
                      placeholder="·"
                      disabled={dis}
                      style={disStyle}
                      onBlur={(e) => onSortie(cn, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    />
                  </td>
                );
              })}
              <td style={{ fontWeight: 800, fontSize: 16, color: "var(--blue)" }}>{sortie}</td>
              <td style={{ fontWeight: 700, color: "var(--muted)" }}>{objJ}</td>
              <td>
                <div className="rendcell">
                  <span className="rendpct" style={{ color: rcol(r) }}>
                    {r}%
                  </span>
                  <div className="rbar">
                    <div className="rfill" style={{ width: `${Math.min(r, 100)}%`, background: rcol(r) }} />
                  </div>
                </div>
              </td>
              <td style={{ fontWeight: 800, color: retcol(retPctCh) }}>{retT}</td>
              <td style={{ fontWeight: 800, color: retcol(retPctCh) }}>{retPctCh}%</td>
            </tr>

            {/* ouvrières — effectif figé de la journée, pas celui de la chaîne */}
            {roster.map((o, k) => {
              const oH = ouvObjH(o);
              const d = j.ops[o.id] || {};
              const prod = ouvProd(j, o.id);
              const oA = Math.round(ouvObjAjuste(j, o));
              const ro = ouvRend(j, o);
              const ret = ouvRet(j, o.id);
              const retP = ouvRetPct(j, o.id);
              const multi = ouvHasMulti(j, o);
              return (
                <tr key={o.id}>
                  <td style={{ color: "#aab", fontSize: 12 }}>{k + 1}</td>
                  <td className="lft">
                    <div className="opname">
                      {o.nom}{" "}
                      <button
                        className="btn-ic"
                        style={{ padding: "0 4px", fontSize: 12 }}
                        title="Postes par heure (si elle change de poste)"
                        onClick={() => onPostesHeure(o.id)}
                      >
                        ⚙
                      </button>{" "}
                      <button
                        className="btn-ic"
                        style={{ padding: "0 4px", fontSize: 11 }}
                        title="Modifier nom / poste / SAM — cette journée seulement"
                        onClick={() => onEditOuvJour(o)}
                        disabled={dis}
                      >
                        ✏
                      </button>{" "}
                      <button
                        className="btn-ic"
                        style={{ padding: "0 4px", fontSize: 11, color: "#c33" }}
                        title="Retirer de cette journée"
                        onClick={() => onDelOuvJour(o.id)}
                        disabled={dis}
                      >
                        ×
                      </button>
                    </div>
                    <div className="oppost">
                      {o.poste}
                      {multi && (
                        <>
                          {" · "}
                          <span style={{ color: "var(--blue)", fontWeight: 700 }}>multi-postes</span>
                        </>
                      )}
                    </div>
                  </td>
                  <td style={{ fontWeight: 600 }}>{o.sam}</td>
                  <td style={{ fontWeight: 700, color: "var(--blue)" }}>{oH.toFixed(1)}</td>
                  {j.cols.map((cn) => {
                    const det = cellDetail(j, o.id, cn);
                    if (det && det.length) {
                      const qH = det.reduce((t, x) => t + (+x.qte || 0), 0);
                      const eH = det.reduce((t, x) => t + (+x.qte || 0) * (+x.sam || 0), 0);
                      const ppd = (eH / 3600) * 100;
                      const cls = ppd >= SEUIL_H ? "ok" : ppd >= SEUIL_B ? "mid" : "bad";
                      const lab = det.map((x) => `${x.poste || "op"} ${x.qte}p@${x.sam}s`).join(" + ");
                      return (
                        <td key={cn}>
                          <input
                            key="multi"
                            className={`hcell ${cls}`}
                            value={qH}
                            readOnly
                            title={lab}
                            disabled={dis}
                            style={{ boxShadow: "inset 0 0 0 2px #5b3fae", borderRadius: 4, cursor: "pointer" }}
                            onClick={() => onPostesHeure(o.id)}
                          />
                          <CasePaquets ouvId={o.id} col={cn} />
                        </td>
                      );
                    }
                    const v = d[cn];
                    const samC = ouvSamAt(j, o, cn);
                    const ohc = samC > 0 ? 3600 / samC : 0;
                    const over = !!j.opsSam?.[o.id]?.[cn];
                    let cls = "";
                    if (v === "RI" || v === "ABS") cls = "special";
                    else if (typeof v === "number" && ohc > 0) {
                      const pp = (v / ohc) * 100;
                      cls = pp >= SEUIL_H ? "ok" : pp >= SEUIL_B ? "mid" : "bad";
                    }
                    const tt = over ? `Poste: ${j.opsPoste?.[o.id]?.[cn] || "autre"} - SAM ${samC}s` : undefined;
                    return (
                      <td key={cn}>
                        <input
                          key={`single-${v ?? ""}`}
                          className={`hcell ${cls}`}
                          defaultValue={v === undefined ? "" : v}
                          placeholder="·"
                          title={tt}
                          disabled={dis}
                          style={{
                            ...(over ? { boxShadow: "inset 0 0 0 2px var(--blue)", borderRadius: 4 } : {}),
                            ...(disStyle ?? {}),
                          }}
                          onBlur={(e) => onOp(o.id, cn, e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                        />
                        <CasePaquets ouvId={o.id} col={cn} />
                      </td>
                    );
                  })}
                  <td style={{ fontWeight: 800, color: "var(--navy)" }}>{prod}</td>
                  <td style={{ color: "var(--muted)", fontWeight: 600 }}>{oA}</td>
                  <td>
                    {ro !== null ? (
                      <div className="rendcell">
                        <span className={`rendpct ${rcls(ro)}`}>{ro}%</span>
                        <div className="rbar">
                          <div className={`rfill ${rbarCls(ro)}`} style={{ width: `${Math.min(ro, 100)}%` }} />
                        </div>
                      </div>
                    ) : (
                      <span style={{ color: "#ccc" }}>—</span>
                    )}
                  </td>
                  <td>
                    <input
                      key={`r-${o.id}-${ret}`}
                      className="hcell ret"
                      defaultValue={ret || ""}
                      placeholder="·"
                      disabled={dis}
                      style={disStyle}
                      onBlur={(e) => onRet(o.id, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    />
                  </td>
                  <td style={{ fontWeight: 800, color: retcol(retP) }}>{retP === null ? "—" : `${retP}%`}</td>
                  <td>
                    {(() => {
                      const arr = j.arrets?.[o.id] ?? [];
                      const totSec = arr.reduce((s, a) => s + (a.secondes || 0), 0);
                      return (
                        <button
                          type="button"
                          className="btn"
                          disabled={dis}
                          title={
                            arr.length
                              ? arr.map((a) => `${a.motif} : ${a.secondes}s`).join("\n")
                              : "Aucun arrêt — cliquer pour ajouter"
                          }
                          style={{
                            padding: "2px 8px",
                            fontSize: 12,
                            background: totSec > 0 ? "#fde8e8" : undefined,
                            color: totSec > 0 ? "#b42318" : undefined,
                            fontWeight: totSec > 0 ? 700 : 500,
                          }}
                          onClick={() => onArrets(o.id)}
                        >
                          {totSec > 0 ? `⏱ ${fmtDuree(totSec)}` : "⏱ +"}
                        </button>
                      );
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="gp-sam">
        <b>⏱ SAM du modèle « {m ? m.nom : "—"} »</b>
        <div>
          Total SAM saisi (temps standard) : <b>{sam.sommeSam} s</b> = <b>{(sam.sommeSam / 60).toFixed(2)} min / pièce</b>{" "}
          sur {sam.nbOperations} opérations
          {m && m.sam > 0 && sam.sommeSam > 0 && (
            <span
              style={{ marginLeft: 8, color: Math.abs(sam.sommeSam - m.sam) > m.sam * 0.1 ? "var(--red)" : "var(--muted)" }}
            >
              (SAM déclaré du modèle : {m.sam} s — écart {sam.sommeSam - m.sam >= 0 ? "+" : ""}
              {sam.sommeSam - m.sam} s)
            </span>
          )}
        </div>
        <div>
          SAM produit ce jour : <b>{sam.minutesJour.toFixed(0)} min</b> pour <b>{sortie}</b> pièces sorties
        </div>
        <div>
          SAM produit cumulé (toutes les journées de ce modèle) : <b>{sam.minutesCumul.toFixed(0)} min</b> pour{" "}
          <b>{sam.piecesCumul}</b> pièces
        </div>
      </div>

      {suiviPaquets && passages.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <RecapFinis passages={passages} roster={roster} m={{ ops: j.ops, opsDetail: j.opsDetail ?? {} }} cols={j.cols} taille={taillePq} />
        </div>
      )}
      {suiviPaquets && ctrlPaquets && ctrlPaquets.utilise && (
        <div
          style={{
            marginTop: 10,
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "#fff",
            padding: "10px 12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
            <b style={{ fontSize: 13 }}>🏷 Ancien relevé des paquets (numéros « travaillé dessus »)</b>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {carnetPq ? (
                <>
                  <b>{carnetPq.parNumero.size}</b> paquets créés à la coupe
                </>
              ) : (
                <>
                  paquets de <b>{taillePq}</b> pièces
                </>
              )}
              {!carnetPq && nbPaquetsOf > 0 && (
                <>
                  {" · "}OF de {m?.qte} pièces = <b>{nbPaquetsOf}</b> paquets
                </>
              )}
              {ctrlPaquets.couverture.nbVus > 0 && (
                <>
                  {" · "}vus aujourd&apos;hui : <b>{ctrlPaquets.couverture.nbVus}</b> (
                  {pq.formatPaquets(ctrlPaquets.couverture.vus)})
                </>
              )}
            </span>
          </div>

          {!ctrlPaquets.utilise ? (
            <div style={{ fontSize: 11, color: "var(--muted)" }}>
              Aucun numéro noté pour l&apos;instant. Dans la petite case <b>🏷</b> sous chaque heure, scannez
              l&apos;étiquette du paquet — une douchette suffit, elle tape le code toute seule — ou tapez le numéro :{" "}
              <b>12, 13</b> ou <b>12-15</b>. C&apos;est facultatif, et cela ne change rien au comptage de la
              production.
            </div>
          ) : (
            <>
              {ctrlPaquets.alertes.length > 0 ? (
                <ul style={{ margin: "0 0 8px", paddingLeft: 18, fontSize: 11.5 }}>
                  {ctrlPaquets.alertes.map((a, i) => (
                    <li key={i} style={{ color: a.niveau === "erreur" ? "#b91c1c" : "#b45309", fontWeight: 600 }}>
                      {a.niveau === "erreur" ? "⛔" : "⚠"} {a.nom ? `${a.nom}${a.col ? ` · ${a.col}` : ""} — ` : ""}
                      {a.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ fontSize: 11.5, color: "#15803d", fontWeight: 600, marginBottom: 8 }}>
                  ✓ Les pièces déclarées tiennent dans les paquets notés.
                </div>
              )}
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                <thead>
                  <tr style={{ color: "var(--muted)", textAlign: "left" }}>
                    <th style={{ padding: "2px 4px" }}>Ouvrière</th>
                    <th style={{ padding: "2px 4px", textAlign: "right" }}>Pièces</th>
                    <th style={{ padding: "2px 4px" }}>Paquets notés</th>
                    <th style={{ padding: "2px 4px", textAlign: "right" }}>Contenu</th>
                    <th style={{ padding: "2px 4px", textAlign: "right" }}>Écart</th>
                  </tr>
                </thead>
                <tbody>
                  {ctrlPaquets.bilans
                    .filter((b) => b.paquets.length > 0)
                    .map((b) => (
                      <tr key={b.ouvId} style={{ borderTop: "1px solid var(--border)" }}>
                        <td style={{ padding: "2px 4px", fontWeight: 600 }}>{b.nom}</td>
                        <td style={{ padding: "2px 4px", textAlign: "right" }}>{b.pieces}</td>
                        <td style={{ padding: "2px 4px", color: "var(--muted)" }}>
                          {b.paquets.length} — {pq.formatPaquets(b.paquets)}
                        </td>
                        <td style={{ padding: "2px 4px", textAlign: "right" }}>{b.capacite}</td>
                        <td
                          style={{
                            padding: "2px 4px",
                            textAlign: "right",
                            fontWeight: 700,
                            color: b.alerte ? (b.alerte.niveau === "erreur" ? "#b91c1c" : "#b45309") : "var(--muted)",
                          }}
                        >
                          {b.ecart > 0 ? `+${b.ecart}` : b.ecart}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <div style={{ marginTop: 6, fontSize: 10.5, color: "var(--muted)" }}>
                Un écart négatif est normal : un paquet entamé en fin d&apos;heure se finit à l&apos;heure suivante. Ce
                qui est impossible, c&apos;est de produire plus de pièces que les paquets notés n&apos;en contiennent.
                {carnetPq
                  ? " Les quantités sont celles des vrais paquets créés à la coupe, pas une moyenne."
                  : " Faute de paquets créés à la coupe, le calcul utilise la taille de paquet réglée."}{" "}
                Ce tableau ne compte pas la production : elle reste celle de la sortie de chaîne.
              </div>
            </>
          )}
        </div>
      )}

      <EquilibragePanel state={state} journee={j} onReglages={onReglagesEquilibrage} />
      <ReglagesAnnonceVocale state={state} journee={j} onSave={onAnnonce} />

      <div className="note" style={{ marginTop: 10 }}>
        💡 <b>RI</b>/<b>ABS</b> dans une cellule = heure exclue de l&apos;objectif ajusté. Le bouton <b>⚙</b> d&apos;une
        ouvrière ouvre la saisie <b>multi-postes / poste par heure</b> (rendement = temps standard gagné ÷ temps
        travaillé). La colonne <b>Ret.</b> = pièces retouchées dans la journée ; <b>% Ret.</b> = retouches ÷ production
        (alerte rouge &gt; {SEUIL_RET}%). L&apos;objectif /H est modifiable directement. Sauvegarde automatique à chaque
        saisie.
        <br />
        👥 L&apos;effectif ci-dessus appartient à <b>cette journée</b> : les boutons ✏ et × et «&nbsp;＋ Ouvrière
        (jour)&nbsp;» ne touchent ni la chaîne {c ? <b>{c.nom}</b> : null} ni les autres jours.
        <br />⚠ Une ouvrière est signalée en tête de journée et sur l&apos;écran d&apos;atelier sous{" "}
        <input
          type="number"
          min={1}
          max={200}
          defaultValue={state.reglages.seuilAlerte}
          onBlur={(e) => onSeuilAlerte(+e.target.value)}
          title="Seuil d'alerte de rendement, commun à tous les postes"
          style={{
            width: 52,
            padding: "1px 4px",
            border: "1px solid var(--border)",
            borderRadius: 5,
            textAlign: "center",
            fontWeight: 700,
            fontSize: 11,
          }}
        />{" "}
        % de rendement — réglage commun à tous les postes.
        <br />
        🏷{" "}
        <label style={{ cursor: "pointer", fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={suiviPaquets}
            onChange={(e) => onSuiviPaquets(e.target.checked)}
            style={{ verticalAlign: "middle", marginRight: 4 }}
          />
          Relever les numéros de paquets
        </label>{" "}
        — une petite case sous chaque heure. L&apos;agent y <b>scanne l&apos;étiquette du paquet</b> (douchette au
        bureau, caméra sur la tablette) ou tape le numéro ; un scan veut dire « on a travaillé dessus cette heure-ci »,
        pas « c&apos;est fini ». Le passage remonte tout seul dans l&apos;écran Suivi paquets. Paquets de{" "}
        <input
          type="number"
          min={1}
          max={999}
          defaultValue={state.reglages.taillePaquet}
          onBlur={(e) => onTaillePaquet(+e.target.value)}
          title="Pièces par paquet dans l'usine — un modèle peut en fixer une autre dans sa fiche"
          style={{
            width: 48,
            padding: "1px 4px",
            border: "1px solid var(--border)",
            borderRadius: 5,
            textAlign: "center",
            fontWeight: 700,
            fontSize: 11,
          }}
        />{" "}
        pièces par défaut{m && m.taillePaquet ? ` (ce modèle : ${m.taillePaquet})` : ""}. Ce relevé ne compte jamais la
        production.
      </div>
    </div>
  );
}

/* ═══════════════════ CHAÎNES ═══════════════════ */
function ChainesView({
  state,
  currentChaineId,
  onSelect,
  onNewChaine,
  onEditChaine,
  onDeleteChaine,
  onNewOuv,
  onEditOuv,
  onDeleteOuv,
  onImport,
}: {
  state: GpaoState;
  currentChaineId: number | null;
  onSelect: (id: number) => void;
  onNewChaine: () => void;
  onEditChaine: (c: Chaine) => void;
  onDeleteChaine: (id: number) => void;
  onNewOuv: (chId: number) => void;
  onEditOuv: (chId: number, o: Ouvriere) => void;
  onDeleteOuv: (chId: number, ouvId: number) => void;
  onImport: (chId: number) => void;
}) {
  const c = currentChaineId !== null ? findC(state, currentChaineId) : null;
  return (
    <div className="page">
      <h2 className="sec">
        🧵 Chaînes de production <span className="cnt">{state.chaines.length}</span>
        <button className="btn primary" style={{ marginLeft: "auto" }} onClick={onNewChaine}>
          ＋ Nouvelle chaîne
        </button>
      </h2>
      {!state.chaines.length ? (
        <div className="empty">Aucune chaîne. Créez-en une.</div>
      ) : (
        <div className="grid">
          {state.chaines.map((ch) => {
            const nbJ = state.journees.filter((j) => j.chaineId === ch.id).length;
            return (
              <div
                className="gc"
                key={ch.id}
                style={currentChaineId === ch.id ? { borderColor: "var(--blue)" } : undefined}
                onClick={() => onSelect(ch.id)}
              >
                <button
                  className="btn-ic gdel"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteChaine(ch.id);
                  }}
                >
                  🗑
                </button>
                <div className="gt">🧵 {ch.nom}</div>
                <div className="gs">{ch.chef ? `Chef : ${ch.chef}` : "—"}</div>
                <div className="grow">
                  <span>
                    Effectif chaîne <b>{ch.effectif ?? 0}</b>
                  </span>
                  <span>
                    Ouvrières enreg. <b>{ch.ouvrieres.length}</b>
                  </span>
                  <span>
                    Journées <b>{nbJ}</b>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {c && (
        <div style={{ marginTop: 18 }}>
          <h2 className="sec">
            👥 Ouvrières — {c.nom} <span className="cnt">{c.ouvrieres.length}</span>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => onEditChaine(c)}>
              ✏ Modifier chaîne
            </button>
            <button className="btn sm" onClick={() => onImport(c.id)} title="Depuis un fichier Excel ou un copier-coller">
              📥 Importer
            </button>
            <button className="btn primary sm" onClick={() => onNewOuv(c.id)}>
              ＋ Ouvrière
            </button>
          </h2>
          <div className="twrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 26 }}>#</th>
                  <th style={{ textAlign: "left" }}>Nom</th>
                  <th style={{ textAlign: "left" }}>Poste / Opération</th>
                  <th>SAM (s)</th>
                  <th>Obj/H = 3600/SAM</th>
                  <th style={{ width: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {c.ouvrieres.map((o, i) => (
                  <tr key={o.id}>
                    <td style={{ color: "#aab" }}>{i + 1}</td>
                    <td className="lft" style={{ fontWeight: 600 }}>
                      {o.nom}
                    </td>
                    <td className="lft">{o.poste}</td>
                    <td style={{ fontWeight: 600 }}>{o.sam}</td>
                    <td style={{ fontWeight: 700, color: "var(--blue)" }}>{ouvObjH(o).toFixed(1)} p/h</td>
                    <td>
                      <button className="btn-ic" onClick={() => onEditOuv(c.id, o)}>
                        ✏
                      </button>
                      <button className="btn-ic" onClick={() => onDeleteOuv(c.id, o.id)}>
                        🗑
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════ MODÈLES ═══════════════════ */
function ModelesView({
  state,
  onNew,
  onEdit,
  onDelete,
}: {
  state: GpaoState;
  onNew: () => void;
  onEdit: (m: Modele) => void;
  onDelete: (id: number) => void;
}) {
  /* Prix plancher de chaque modèle : SAM ÷ rendement cible × coût standard de
   * l'heure usine, puis marge cible — réglés dans Simulation / Rentabilité. */
  const [usine, setUsine] = useState<ParamsUsine | null>(null);
  useEffect(() => {
    gpao.lireParamsUsine().then((r) => r.ok && setUsine(r.params));
  }, []);
  const tauxH = usine ? coutHoraireStandard(usine) : null;
  const eur2 = (x: number) => x.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="page">
      <h2 className="sec">
        👔 Modèles / Articles <span className="cnt">{state.modeles.length}</span>
        <button className="btn primary" style={{ marginLeft: "auto" }} onClick={onNew}>
          ＋ Nouveau modèle
        </button>
      </h2>
      {!state.modeles.length ? (
        <div className="empty">Aucun modèle. Créez votre premier modèle (SAM total + quantité commandée).</div>
      ) : (
        <div className="grid">
          {state.modeles.map((m) => {
            const prod = cumulModele(state, m.id);
            const pct = m.qte > 0 ? Math.min(Math.round((prod / m.qte) * 100), 100) : 0;
            return (
              <div className="gc" key={m.id} onClick={() => onEdit(m)}>
                <button
                  className="btn-ic gdel"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(m.id);
                  }}
                >
                  🗑
                </button>
                <div className="gt">👔 {m.nom}</div>
                <div className="gs">
                  Réf <b>{m.ref}</b>
                  {m.client ? ` · ${m.client}` : ""}
                </div>
                <div className="grow">
                  <span>
                    SAM <b>{m.sam}s</b>
                  </span>
                  <span>
                    Commande <b>{m.qte}</b>
                  </span>
                  <span>
                    Produit <b>{prod}</b>
                  </span>
                </div>
                <div style={{ marginTop: 8 }}>
                  <div className="prog">
                    <div className="progf" style={{ width: `${pct}%` }} />
                  </div>
                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>{pct}% de la commande réalisée</div>
                </div>
                {(() => {
                  if (!usine || tauxH == null) return null;
                  const pp = prixPlancher({
                    samSec: m.sam,
                    coutHoraire: tauxH,
                    rendement: usine.rendementCible / 100,
                    marge: usine.margeCible / 100,
                  });
                  if (!pp) return null;
                  return (
                    <div
                      title={`${eur2(pp.minutesSam)} min SAM ÷ ${usine.rendementCible} % = ${eur2(pp.minutesPayees)} min payées × ${eur2(tauxH)} €/h, puis ${usine.margeCible} % de marge sur le prix`}
                      style={{ marginTop: 8, display: "flex", justifyContent: "space-between", fontSize: 12, background: "#f5f7fc", borderRadius: 8, padding: "5px 8px" }}
                    >
                      <span>
                        Coût <b>{eur2(pp.cout)} €</b>
                      </span>
                      <span>
                        Prix plancher <b style={{ color: "#1d59ad" }}>{eur2(pp.prix)} €</b>
                      </span>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════ CUMUL ═══════════════════ */
type EtatCumul = "actifs" | "encours" | "finis" | "archives" | "tous";
type TriCumul = "recent" | "nom" | "pct" | "reste" | "prod";

const LIBELLE_ETAT: Record<EtatCumul, string> = {
  actifs: "Modèles actifs",
  encours: "Modèles en cours",
  finis: "Modèles finis",
  archives: "Modèles archivés",
  tous: "Tous les modèles",
};

function CumulView({
  state,
  onOpenDay,
  onArchiver,
}: {
  state: GpaoState;
  onOpenDay: (id: number) => void;
  onArchiver: (m: Modele) => void;
}) {
  const [q, setQ] = useState("");
  const [etat, setEtat] = useState<EtatCumul>("actifs");
  const [tri, setTri] = useState<TriCumul>("recent");

  const liste = useMemo(() => {
    const n = q.trim().toLowerCase();
    return state.modeles
      .map((m) => {
        const prod = cumulModele(state, m.id);
        return {
          m,
          prod,
          pct: m.qte > 0 ? Math.round((prod / m.qte) * 100) : 0,
          reste: Math.max(m.qte - prod, 0),
          derniere: derniereDateModele(state, m.id),
        };
      })
      .filter((x) => !n || `${x.m.nom} ${x.m.ref} ${x.m.client}`.toLowerCase().includes(n))
      .filter((x) => {
        if (etat === "archives") return x.m.archive;
        if (etat === "tous") return true;
        if (x.m.archive) return false; // actifs / en cours / finis excluent les archivés
        if (etat === "encours") return x.pct < 100;
        if (etat === "finis") return x.pct >= 100;
        return true;
      })
      .sort((a, b) => {
        if (tri === "nom") return a.m.nom.localeCompare(b.m.nom, "fr");
        if (tri === "pct") return b.pct - a.pct;
        if (tri === "reste") return b.reste - a.reste;
        if (tri === "prod") return b.prod - a.prod;
        return (b.derniere || "").localeCompare(a.derniere || "");
      });
  }, [state, q, etat, tri]);

  return (
    <div className="page">
      <h2 className="sec">
        📊 Cumul de production par modèle <span className="cnt">{liste.length}</span>
        <button
          className="btn amber"
          style={{ marginLeft: "auto" }}
          disabled={!liste.length}
          onClick={() => imprimerResumeProduction(state, liste.map((x) => x.m), LIBELLE_ETAT[etat])}
        >
          🖨 Résumé de production
        </button>
      </h2>

      {state.modeles.length > 0 && (
        <div className="gp-filtres">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="🔎 Modèle, réf ou client…"
            style={{ flex: 1, minWidth: 180 }}
          />
          <select value={etat} onChange={(e) => setEtat(e.target.value as EtatCumul)}>
            <option value="actifs">Actifs (non archivés)</option>
            <option value="encours">⏳ En cours (&lt;100%)</option>
            <option value="finis">✅ Finis (≥100%)</option>
            <option value="archives">📦 Archivés</option>
            <option value="tous">Tous</option>
          </select>
          <select value={tri} onChange={(e) => setTri(e.target.value as TriCumul)}>
            <option value="recent">Tri : activité récente</option>
            <option value="nom">Tri : nom A→Z</option>
            <option value="pct">Tri : % avancement</option>
            <option value="reste">Tri : reste à produire</option>
            <option value="prod">Tri : pièces produites</option>
          </select>
        </div>
      )}

      {!state.modeles.length ? (
        <div className="empty">Aucun modèle créé.</div>
      ) : !liste.length ? (
        <div className="empty">Aucun modèle ne correspond à la recherche ou au filtre.</div>
      ) : (
        liste.map(({ m }) => {
          const jours = state.journees
            .filter((j) => j.modeleId === m.id)
            .sort((a, b) => a.date.localeCompare(b.date));
          const prod = cumulModele(state, m.id);
          const pct = m.qte > 0 ? Math.round((prod / m.qte) * 100) : 0;
          const reste = Math.max(m.qte - prod, 0);
          const avgJ = jours.length ? Math.round(prod / jours.length) : 0;
          const joursRestants = avgJ > 0 ? Math.ceil(reste / avgJ) : null;
          let run = 0;
          return (
            <div
              key={m.id}
              style={{
                background: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 13,
                padding: 18,
                marginBottom: 16,
                opacity: m.archive ? 0.65 : 1,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
                <div style={{ fontWeight: 800, fontSize: 15, color: "var(--navy)" }}>
                  👔 {m.nom} — {m.ref}
                </div>
                {m.client && <span className="pill b">{m.client}</span>}
                <span className={`pill ${pct >= 100 ? "g" : pct >= 50 ? "b" : "a"}`}>{pct}%</span>
                {m.archive && <span className="pill">📦 Archivé</span>}
                <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                  <button
                    className="btn sm"
                    title="Imprimer la fiche complète : résumé et toutes les journées"
                    onClick={() => imprimerFicheModele(state, m)}
                  >
                    🖨 Fiche
                  </button>
                  <button
                    className="btn sm"
                    title={m.archive ? "Remettre ce modèle dans les listes actives" : "Ranger ce modèle fini (rien n'est supprimé)"}
                    onClick={() => onArchiver(m)}
                  >
                    {m.archive ? "♻ Réactiver" : "📦 Archiver"}
                  </button>
                </span>
              </div>
              <div className="prog" style={{ height: 16, marginBottom: 8 }}>
                <div
                  className="progf"
                  style={{ width: `${Math.min(pct, 100)}%`, background: pct >= 100 ? "var(--green)" : "var(--blue)" }}
                />
              </div>
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 13, marginBottom: 12 }}>
                <span>
                  Commande : <b>{m.qte}</b>
                </span>
                <span>
                  Produit cumulé : <b style={{ color: "var(--blue)" }}>{prod}</b>
                </span>
                <span>
                  Reste : <b style={{ color: reste > 0 ? "var(--red)" : "var(--green)" }}>{reste}</b>
                </span>
                <span>
                  Moyenne/jour : <b>{avgJ}</b>
                </span>
                {joursRestants !== null && reste > 0 && (
                  <span>
                    Estimation : <b>{joursRestants} jour(s) restant(s)</b>
                  </span>
                )}
              </div>
              {jours.length ? (
                <div className="twrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ textAlign: "left" }}>Date</th>
                        <th>Chaîne</th>
                        <th>Effectif</th>
                        <th>Objectif jour</th>
                        <th>Sortie</th>
                        <th>Écart</th>
                        <th>Rendement</th>
                        <th>Ret.</th>
                        <th>Cumul</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {jours.map((j) => {
                        const cc = findC(state, j.chaineId);
                        const s = chSortieTotal(j);
                        const oj = chObjJour(state, j);
                        const rr = chRend(state, j);
                        const e = s - oj;
                        const ret = chRetTotal(j);
                        run += s;
                        return (
                          <tr key={j.id}>
                            <td className="lft">
                              {j.date}
                              {j.cloture && (
                                <span className="pill b" style={{ fontSize: 9 }}>
                                  ✓
                                </span>
                              )}
                            </td>
                            <td>{cc ? cc.nom : "?"}</td>
                            <td>{j.effectif}</td>
                            <td>{oj}</td>
                            <td style={{ fontWeight: 800, color: "var(--blue)" }}>{s}</td>
                            <td style={{ fontWeight: 700, color: e >= 0 ? "var(--green)" : "var(--red)" }}>
                              {e >= 0 ? "+" : ""}
                              {e}
                            </td>
                            <td>
                              <span className="rendpct" style={{ color: rcol(rr) }}>
                                {rr}%
                              </span>
                            </td>
                            <td style={{ color: ret ? retcol(s > 0 ? Math.round((ret / s) * 1000) / 10 : 0) : undefined }}>
                              {ret || "—"}
                            </td>
                            <td style={{ fontWeight: 800 }}>{run}</td>
                            <td>
                              <button className="btn sm" onClick={() => onOpenDay(j.id)}>
                                Ouvrir
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--muted)" }}>Aucune journée de production pour ce modèle.</div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

/* ═══════════════════ RAPPORT JOURNALIER (impression) ═══════════════════ */
function printJournee(state: GpaoState, dayId: number) {
  const j = findJ(state, dayId);
  if (!j) return;
  const c = findC(state, j.chaineId);
  const m = findM(state, j.modeleId);
  const objH = chObjH(state, j);
  const objJ = chObjJour(state, j);
  const sortie = chSortieTotal(j);
  const r = chRend(state, j);
  const ecart = sortie - objJ;
  const retT = chRetTotal(j);
  const retPctCh = sortie > 0 ? Math.round((retT / sortie) * 1000) / 10 : 0;
  const esc = (s: unknown) =>
    String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  let h = `<h1>RAPPORT JOURNALIER DE PRODUCTION</h1>`;
  h += `<div class="psub">DBS Fashion — Suivi de rendement chaîne · Document agent de méthode</div>`;
  h += `<div class="pmeta"><span><b>Date :</b> ${fmtDate(j.date)}</span><span><b>Chaîne :</b> ${esc(
    c?.nom ?? "?",
  )}${c?.chef ? ` (${esc(c.chef)})` : ""}</span><span><b>Modèle :</b> ${esc(m?.nom ?? "?")} — Réf ${esc(
    m?.ref ?? "",
  )}</span><span><b>Client :</b> ${esc(m?.client ?? "")}</span><span><b>SAM :</b> ${m?.sam ?? 0} s</span><span><b>Effectif :</b> ${
    j.effectif
  }</span><span><b>Heures :</b> ${j.nbHeures}</span></div>`;
  h += `<table><thead><tr><th>Objectif général /H</th><th>Objectif jour</th><th>Sortie chaîne</th><th>Écart</th><th>RENDEMENT CHAÎNE</th><th>Retouches</th></tr></thead><tbody><tr><td>${objH.toFixed(
    1,
  )} p/h</td><td>${objJ}</td><td><b>${sortie}</b></td><td>${ecart >= 0 ? "+" : ""}${ecart}</td><td style="font-size:14px"><b>${r} %</b></td><td><b>${retT}</b> (${retPctCh}%)</td></tr></tbody></table>`;
  h += `<table><thead><tr><th>Sortie / heure</th>${j.cols.map((x) => `<th>${esc(x)}</th>`).join("")}<th>Total</th></tr></thead><tbody><tr><td><b>Pièces sorties</b></td>${j.cols
    .map((x) => `<td>${j.sortie[x] === undefined ? "—" : j.sortie[x]}</td>`)
    .join("")}<td><b>${sortie}</b></td></tr></tbody></table>`;
  h += `<table><thead><tr><th>N°</th><th style="text-align:left">Ouvrière</th><th style="text-align:left">Poste</th><th>SAM</th><th>Obj/H</th>${j.cols
    .map((x) => `<th>${esc(x)}</th>`)
    .join("")}<th>Total</th><th>Obj.aj.</th><th>Rend.%</th><th>Ret.</th><th>%Ret.</th><th>Arrêts</th></tr></thead><tbody>`;
  /* Les ouvrières viennent de LA JOURNÉE, comme à l'écran — sinon le rapport
   * sort vide, ou faux, dès que l'effectif de la chaîne a changé depuis. */
  dayOuvrieres(state, j).forEach((o, k) => {
    const d = j.ops[o.id] || {};
    const ro = ouvRend(j, o);
    const retP = ouvRetPct(j, o.id);
    const arr = j.arrets?.[o.id] ?? [];
    const arrSec = arr.reduce((s, a) => s + (a.secondes || 0), 0);
    const arrTxt = arr.length ? `${fmtDuree(arrSec)} — ${arr.map((a) => esc(a.motif)).join(", ")}` : "—";
    h += `<tr><td>${k + 1}</td><td style="text-align:left">${esc(o.nom)}${
      ouvHasMulti(j, o) ? " *" : ""
    }</td><td style="text-align:left">${esc(o.poste)}</td><td>${o.sam}</td><td>${ouvObjH(o).toFixed(1)}</td>${j.cols
      .map((x) => {
        const det = cellDetail(j, o.id, x);
        if (det && det.length) return `<td>${ouvCellQte(j, o.id, x)}*</td>`;
        return `<td>${d[x] === undefined ? "—" : d[x]}</td>`;
      })
      .join("")}<td><b>${ouvProd(j, o.id)}</b></td><td>${Math.round(ouvObjAjuste(j, o))}</td><td><b>${
      ro === null ? "—" : ro + "%"
    }</b></td><td>${ouvRet(j, o.id) || "—"}</td><td>${retP === null ? "—" : retP + "%"}</td><td style="text-align:left;font-size:9px">${arrTxt}</td></tr>`;
  });
  h += `</tbody></table>`;
  h += `<div class="psig"><div>Agent de méthode</div><div>Chef de chaîne</div><div>Direction production</div></div>`;
  h += `<div style="text-align:right;font-size:9px;color:#666;margin-top:8px">Imprimé le ${new Date().toLocaleString(
    "fr-FR",
  )} — GPAO DBS Fashion</div>`;

  const w = window.open("", "_blank", "width=1100,height=800");
  if (!w) return;
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rapport journalier</title><style>
    body{font-family:'Segoe UI',Arial,sans-serif;padding:10mm;font-size:11px;color:#000}
    h1{font-size:17px;text-align:center;margin:0 0 4px}
    .psub{text-align:center;font-size:11px;color:#444;margin-bottom:10px}
    .pmeta{display:flex;justify-content:space-between;border:1.5px solid #000;padding:6px 12px;margin-bottom:8px;font-size:11px;flex-wrap:wrap;gap:8px}
    table{width:100%;border-collapse:collapse;font-size:10px;margin-bottom:8px}
    th,td{border:1px solid #555;padding:3px 4px;text-align:center}th{background:#e6e6e6;font-size:9px}
    .psig{display:flex;justify-content:space-between;margin-top:18px;font-size:11px}
    .psig div{width:30%;border-top:1px solid #000;padding-top:4px;text-align:center}
    @page{size:A4 landscape;margin:8mm}
  </style></head><body>${h}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}
