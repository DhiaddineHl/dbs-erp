"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, CheckCircle2, FileText, Info, Loader2, OctagonAlert, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { SectionPanel } from "@/components/shared/section-panel";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { alertesCourantes, bloquantes, cleAlerte, CODES_COMMUNS } from "@/lib/dossier-technique/alertes";
import { LIBELLE_FORMAT, type Alerte, type DossierExtrait, type FormatDossier, type LigneNomenclature } from "@/lib/dossier-technique/modele";
import { prevuNomenclatureParTaille } from "@/lib/domain/fournitures";
import type { DroitsDt } from "@/lib/dossier-technique/droits";
import type { ImportDetail } from "@/lib/services/dossier-technique";
import * as A from "@/lib/actions/dossier-technique";

type Onglet = "nomenclature" | "mesures" | "vigilance" | "alertes" | "fichiers";
const nb = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });
const lireNombre = (s: string): number | null => {
  const t = s.replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const dateFr = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

const ICONE: Record<Alerte["niveau"], React.ReactNode> = {
  bloquant: <OctagonAlert className="size-3.5 shrink-0 text-red-600" />,
  attention: <AlertTriangle className="size-3.5 shrink-0 text-amber-600" />,
  info: <Info className="size-3.5 shrink-0 text-sky-600" />,
};

/* Prévisualisation éditable d'un dossier importé. Toute correction est
 * enregistrée en brouillon (dt_import.corrige) ; l'extraction d'origine reste
 * intacte. Chaque onglet se valide séparément, par la personne qui en a la
 * charge — et c'est seulement là que le magasin et le QC sont alimentés. */
export function Apercu({
  imp,
  droits,
  piecesCommande,
  ofCommande,
}: {
  imp: ImportDetail;
  droits: DroitsDt;
  piecesCommande: number;
  ofCommande: string;
}) {
  const router = useRouter();
  const [d, setD] = useState<DossierExtrait>(imp.travail);
  const [acq, setAcq] = useState<string[]>(imp.acquittees);
  const [onglet, setOnglet] = useState<Onglet>("nomenclature");
  const [etat, setEtat] = useState<"" | "modifie" | "enregistrement" | "enregistre">("");
  const [pending, start] = useTransition();

  const valides = useMemo(() => new Map(imp.validations.map((v) => [v.onglet, v])), [imp.validations]);
  const lectureSeule = imp.statut === "abandonne" || imp.statut === "valide";
  const alertes = useMemo(() => alertesCourantes(d, imp.extrait), [d, imp.extrait]);

  // enregistrement automatique du brouillon (1,2 s après la dernière frappe)
  useEffect(() => {
    if (lectureSeule || etat !== "modifie") return;
    const t = setTimeout(async () => {
      setEtat("enregistrement");
      const r = await A.enregistrerCorrection(imp.id, d);
      if (!r.ok) {
        toast.error(r.error);
        setEtat("modifie");
      } else setEtat("enregistre");
    }, 1200);
    return () => clearTimeout(t);
  }, [d, etat, imp.id, lectureSeule]);

  const maj = (f: (x: DossierExtrait) => void) => {
    setEtat("modifie");
    setD((prev) => {
      const x = structuredClone(prev);
      f(x);
      return x;
    });
  };

  function basculerVu(cle: string, vu: boolean) {
    const n = vu ? [...acq, cle] : acq.filter((c) => c !== cle);
    setAcq(n);
    void A.acquitterAlertes(imp.id, n).then((r) => !r.ok && toast.error(r.error));
  }

  function valider(o: "nomenclature" | "mesures" | "vigilance") {
    start(async () => {
      if (etat === "modifie" || etat === "enregistrement") {
        const s = await A.enregistrerCorrection(imp.id, d);
        if (!s.ok) return void toast.error(s.error);
      }
      const r = await A.validerOnglet(imp.id, o);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${o === "nomenclature" ? "Nomenclature" : o === "mesures" ? "Mesures" : "Vigilance"} validée — ${r.data?.resume ?? ""}${r.data?.synchronisees ? ` · ${r.data.synchronisees} ligne(s) de commande recalculée(s)` : ""}`);
      router.refresh();
    });
  }

  const nbAlertes = (o: Alerte["onglet"]) => alertes.filter((a) => a.onglet === o && a.niveau !== "info").length;
  const ONGLETS: { id: Onglet; label: string; n?: number; fait?: boolean }[] = [
    { id: "nomenclature", label: `Nomenclature (${d.nomenclature.filter((l) => !l.exclue).length})`, n: nbAlertes("nomenclature"), fait: valides.has("nomenclature") },
    { id: "mesures", label: `Mesures (${d.mesures.filter((m) => !m.exclue && !m.informatif).length})`, n: nbAlertes("mesures"), fait: valides.has("mesures") },
    { id: "vigilance", label: `Vigilance (${d.vigilance.filter((v) => !v.exclue).length})`, n: nbAlertes("vigilance"), fait: valides.has("vigilance") },
    { id: "alertes", label: `Alertes (${alertes.length})`, n: alertes.filter((a) => a.niveau === "bloquant").length },
    { id: "fichiers", label: `Fichiers (${imp.fichiers.length})` },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <StatusBadge tone={imp.statut === "valide" ? "success" : imp.statut === "abandonne" ? "neutral" : imp.statut === "partiel" ? "info" : "warning"}>
          {imp.statut === "brouillon" ? "À valider" : imp.statut === "partiel" ? "Validé en partie" : imp.statut === "valide" ? "Validé" : "Abandonné"}
        </StatusBadge>
        <span className="text-muted-foreground">
          Version {imp.version} · {LIBELLE_FORMAT[imp.format as FormatDossier] ?? imp.format} · analyseur {imp.analyseur} · déposé par {imp.creePar} le {dateFr(imp.creeLe)}
        </span>
        {imp.hash && (
          <a className="inline-flex items-center gap-1 text-brand underline" href={`/api/fichier/${imp.hash}`} target="_blank" rel="noreferrer">
            <FileText className="size-3.5" /> {imp.nomFichier}
          </a>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          {etat === "modifie" ? "Modifications non enregistrées…" : etat === "enregistrement" ? "Enregistrement…" : etat === "enregistre" ? "Brouillon enregistré ✓" : ""}
        </span>
        {!lectureSeule && !imp.validations.length && droits.importer && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              if (!confirm("Abandonner cet import ? Rien n'a été enregistré dans le magasin ni le QC.")) return;
              start(async () => {
                const r = await A.abandonnerImport(imp.id);
                if (!r.ok) toast.error(r.error);
                else router.refresh();
              });
            }}
          >
            <Trash2 className="size-4" /> Abandonner
          </Button>
        )}
      </div>

      <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        Rien n&apos;est enregistré dans le magasin fournitures ni dans le contrôle qualité tant que l&apos;onglet n&apos;est pas <b>validé</b>. Les corrections faites ici sont gardées en brouillon ; le dossier d&apos;origine reste intact.
      </div>

      <div className="flex flex-wrap gap-1 border-b">
        {ONGLETS.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setOnglet(o.id)}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold ${onglet === o.id ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {o.fait && <CheckCircle2 className="size-3.5 text-emerald-600" />}
            {o.label}
            {!!o.n && <span className="rounded-full bg-red-100 px-1.5 text-[10px] text-red-700">{o.n}</span>}
          </button>
        ))}
      </div>

      {(onglet === "nomenclature" || onglet === "mesures") && (
        <Tailles key={JSON.stringify([d.modele.tailles, d.taillesMesures])} d={d} maj={maj} fige={lectureSeule || (valides.has("nomenclature") && valides.has("mesures"))} />
      )}

      {(onglet === "nomenclature" || onglet === "mesures" || onglet === "vigilance") && (
        <BandeauValidation
          onglet={onglet}
          validation={valides.get(onglet)}
          bloquantes={bloquantes(d, imp.extrait, onglet, acq)}
          alertes={alertes.filter((a) => a.onglet === onglet)}
          acq={acq}
          peut={onglet === "nomenclature" ? droits.nomenclature : onglet === "mesures" ? droits.mesures : droits.vigilance}
          lectureSeule={lectureSeule}
          pending={pending}
          onVu={basculerVu}
          onValider={() => valider(onglet)}
          extrait={imp.extrait}
        />
      )}

      {onglet === "nomenclature" && (
        <TableNomenclature d={d} maj={maj} fige={lectureSeule || valides.has("nomenclature")} alertes={alertes} pieces={piecesCommande} of={ofCommande} />
      )}
      {onglet === "mesures" && <TableMesures d={d} maj={maj} fige={lectureSeule || valides.has("mesures")} alertes={alertes} />}
      {onglet === "vigilance" && <ListeVigilance d={d} maj={maj} fige={lectureSeule || valides.has("vigilance")} />}
      {onglet === "alertes" && <ListeAlertes alertes={alertes} acq={acq} onVu={lectureSeule ? undefined : basculerVu} />}
      {onglet === "fichiers" && <ListeFichiers imp={imp} d={d} />}
    </div>
  );
}

/* ───────────── tailles ───────────── */

/** Renomme une taille PARTOUT : grille du modèle, quantités et dimensions de
 * la nomenclature, valeurs du barème. */
function renommerTaille(x: DossierExtrait, ancien: string, nouveau: string) {
  if (!nouveau || nouveau === ancien) return;
  const ren = <T,>(m: Record<string, T> | null | undefined) => (m ? Object.fromEntries(Object.entries(m).map(([t, v]) => [t === ancien ? nouveau : t, v])) : m);
  x.modele.tailles = x.modele.tailles.map((t) => (t === ancien ? nouveau : t));
  if (x.modele.tailleBase === ancien) x.modele.tailleBase = nouveau;
  x.taillesMesures = x.taillesMesures.map((t) => (t === ancien ? nouveau : t));
  if (x.tailleBaseMesures === ancien) x.tailleBaseMesures = nouveau;
  for (const l of x.nomenclature) {
    l.qteParTaille = ren(l.qteParTaille) ?? null;
    l.dimensionParTaille = ren(l.dimensionParTaille) ?? null;
  }
  for (const m of x.mesures) m.valeurs = ren(m.valeurs) ?? {};
  if (x.correspondanceTailles) delete x.correspondanceTailles[ancien];
}

function Tailles({ d, maj, fige }: { d: DossierExtrait; maj: (f: (x: DossierExtrait) => void) => void; fige: boolean }) {
  const toutes: string[] = [...d.modele.tailles];
  for (const t of d.taillesMesures) if (!toutes.includes(t)) toutes.push(t);
  for (const l of d.nomenclature) for (const t of Object.keys(l.qteParTaille ?? {})) if (!toutes.includes(t)) toutes.push(t);
  const prop = Object.entries(d.correspondanceTailles ?? {}).filter(([a, b]) => b && a !== b && toutes.includes(a));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs">
      <span className="font-semibold">Tailles du dossier</span>
      {toutes.map((t) => (
        <input
          key={t}
          defaultValue={t}
          disabled={fige}
          title="Renommer cette taille partout (nomenclature et mesures) pour qu'elle corresponde aux tailles des commandes"
          className={`w-14 rounded border bg-background px-1 py-0.5 text-center uppercase disabled:border-transparent ${/\?|^#|^$/.test(t) ? "border-red-400 bg-red-50" : ""}`}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== t) maj((x) => renommerTaille(x, t, v));
          }}
        />
      ))}
      {!fige && prop.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => maj((x) => prop.forEach(([a, b]) => renommerTaille(x, a, b)))}>
          Appliquer {prop.map(([a, b]) => `${a}→${b}`).join(", ")}
        </Button>
      )}
      <span className="text-muted-foreground">Les noms doivent être ceux des commandes : le besoin par taille et le contrôle QC s&apos;en servent.</span>
    </div>
  );
}

/* ───────────── bandeau de validation ───────────── */

function BandeauValidation({
  onglet, validation, bloquantes: bl, alertes, acq, peut, lectureSeule, pending, onVu, onValider, extrait,
}: {
  onglet: "nomenclature" | "mesures" | "vigilance";
  validation?: ImportDetail["validations"][number];
  bloquantes: Alerte[];
  alertes: Alerte[];
  acq: string[];
  peut: boolean;
  lectureSeule: boolean;
  pending: boolean;
  onVu: (cle: string, vu: boolean) => void;
  onValider: () => void;
  extrait: DossierExtrait;
}) {
  const dest = onglet === "nomenclature" ? "la nomenclature fournitures du modèle (magasin)" : onglet === "mesures" ? "le barème de mesures du modèle (contrôle qualité)" : "les points de vigilance du modèle";
  const qui = onglet === "nomenclature" ? "le magasin fournitures" : onglet === "mesures" ? "le contrôle qualité" : "la direction technique";
  if (validation) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
        <CheckCircle2 className="size-4" /> Validé par <b>{validation.par}</b> ({validation.role}) le {dateFr(validation.le)} — {validation.resume}. Cet onglet est figé.
      </div>
    );
  }
  const propres = extrait.alertes.filter((a) => a.onglet === onglet && a.niveau === "bloquant" && !CODES_COMMUNS.has(a.code));
  const visibles = alertes.filter((a) => a.niveau !== "info" && !(a.niveau === "bloquant" && !CODES_COMMUNS.has(a.code)));
  return (
    <div className="space-y-2 rounded-md border px-3 py-2 text-xs">
      {propres.map((a) => {
        const k = cleAlerte(a);
        return (
          <label key={k} className="flex items-start gap-2 text-red-800 dark:text-red-300">
            <input type="checkbox" className="mt-0.5" checked={acq.includes(k)} disabled={lectureSeule} onChange={(e) => onVu(k, e.target.checked)} />
            {ICONE.bloquant}
            <span>
              {a.message} <span className="text-muted-foreground">— cocher une fois traité</span>
            </span>
          </label>
        );
      })}
      {visibles.map((a, i) => (
        <div key={i} className="flex items-start gap-2">
          {ICONE[a.niveau]}
          <span>
            {a.ligne !== undefined && <b>Ligne {a.ligne + 1} · </b>}
            {a.message}
          </span>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" disabled={!peut || pending || lectureSeule || bl.length > 0} onClick={onValider}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          Valider et enregistrer dans {dest}
        </Button>
        {!peut && <span className="text-muted-foreground">Validation réservée à {qui}.</span>}
        {peut && bl.length > 0 && <span className="text-red-700">{bl.length} point(s) bloquant(s) à traiter avant de valider.</span>}
      </div>
    </div>
  );
}

/* ───────────── nomenclature ───────────── */

function Cellule({ v, onChange, fige, w = "w-full", centre, alerte }: { v: string; onChange: (s: string) => void; fige: boolean; w?: string; centre?: boolean; alerte?: boolean }) {
  return (
    <input
      value={v}
      disabled={fige}
      onChange={(e) => onChange(e.target.value)}
      className={`${w} rounded border bg-background px-1.5 py-0.5 text-xs disabled:border-transparent disabled:bg-transparent ${centre ? "text-center tabular-nums" : ""} ${alerte ? "border-red-400 bg-red-50 dark:bg-red-950/30" : ""}`}
    />
  );
}

function TableNomenclature({ d, maj, fige, alertes, pieces, of }: { d: DossierExtrait; maj: (f: (x: DossierExtrait) => void) => void; fige: boolean; alertes: Alerte[]; pieces: number; of: string }) {
  const tailles: string[] = [];
  for (const l of d.nomenclature) for (const t of Object.keys(l.qteParTaille ?? {})) if (!tailles.includes(t)) tailles.push(t);
  // ordre de la grille du modèle quand elle est connue
  tailles.sort((a, b) => (d.modele.tailles.indexOf(a) + 1 || 99) - (d.modele.tailles.indexOf(b) + 1 || 99));
  const variables = d.nomenclature.some((l) => {
    const v = Object.values(l.qteParTaille ?? {});
    return v.length > 0 && (v.some((x) => x !== v[0]) || v.length !== tailles.length);
  });
  const enAlerte = new Set(alertes.filter((a) => a.onglet === "nomenclature" && a.ligne !== undefined && a.niveau !== "info").map((a) => a.ligne!));
  const set = (i: number, f: (l: LigneNomenclature) => void) => maj((x) => f(x.nomenclature[i]));
  const perteGlobale = (s: string) => {
    const n = lireNombre(s);
    if (n !== null) maj((x) => x.nomenclature.forEach((l) => (l.perte = n)));
  };

  return (
    <SectionPanel
      flush
      title="Nomenclature — à valider par le magasin fournitures"
      actions={
        !fige && (
          <label className="flex items-center gap-1.5 text-[11px] font-normal text-muted-foreground">
            % de perte pour toutes les lignes
            <input className="w-14 rounded border bg-background px-1 py-0.5 text-center text-xs" placeholder="—" onBlur={(e) => perteGlobale(e.target.value)} />
          </label>
        )
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
              <th className="w-6 px-1" title="Inclure">✓</th>
              <th className="px-1.5 py-1.5 text-left">Famille</th>
              <th className="px-1.5 py-1.5 text-left">Composant</th>
              <th className="px-1.5 py-1.5 text-left">Emplacement</th>
              <th className="px-1.5 py-1.5 text-left">Fournisseur · réf.</th>
              <th className="px-1.5 py-1.5 text-left">Couleur</th>
              <th className="px-1.5 py-1.5 text-center">Conso / pièce</th>
              {variables &&
                tailles.map((t) => (
                  <th key={t} className="px-1 py-1.5 text-center">
                    {t}
                  </th>
                ))}
              <th className="px-1.5 py-1.5 text-center">Unité</th>
              <th className="px-1.5 py-1.5 text-center">Perte %</th>
              <th className="px-1.5 py-1.5 text-left">Fourni par</th>
              {pieces > 0 && <th className="px-1.5 py-1.5 text-right">Besoin {of} ({nb.format(pieces)} pcs)</th>}
              <th className="px-1.5 py-1.5 text-left">Commentaires du dossier</th>
              <th className="px-1 py-1.5">p.</th>
            </tr>
          </thead>
          <tbody>
            {d.nomenclature.map((l, i) => {
              const pt = l.qteParTaille ?? {};
              const besoin = prevuNomenclatureParTaille({ qteParPiece: l.qteParPiece ?? Math.max(0, ...Object.values(pt)), qteParTaille: null, cassePct: l.perte ?? 0, unite: l.unite }, pieces, {});
              return (
                <tr key={i} className={`border-b align-top last:border-0 ${l.exclue ? "opacity-40" : ""} ${enAlerte.has(i) ? "bg-red-50/60 dark:bg-red-950/20" : ""}`}>
                  <td className="px-1 py-1 text-center">
                    <input type="checkbox" checked={!l.exclue} disabled={fige} onChange={(e) => set(i, (x) => (x.exclue = !e.target.checked))} />
                  </td>
                  <td className="w-24 px-1 py-1"><Cellule v={l.famille} fige={fige} onChange={(s) => set(i, (x) => (x.famille = s))} /></td>
                  <td className="min-w-56 px-1 py-1">
                    <Cellule v={l.composant} fige={fige} onChange={(s) => set(i, (x) => (x.composant = s))} alerte={/\?{2,}/.test(l.composant)} />
                    {l.code && <div className="px-1.5 text-[10px] text-muted-foreground">code {l.code}{l.laize ? ` · laize ${l.laize}` : ""}</div>}
                  </td>
                  <td className="min-w-28 px-1 py-1"><Cellule v={[l.partie, l.emplacement].filter(Boolean).join(" · ")} fige onChange={() => {}} /></td>
                  <td className="min-w-32 px-1 py-1">
                    <Cellule v={l.fournisseur} fige={fige} onChange={(s) => set(i, (x) => (x.fournisseur = s))} />
                    <Cellule v={l.reference} fige={fige} onChange={(s) => set(i, (x) => (x.reference = s))} alerte={/\?{2,}/.test(l.reference)} />
                  </td>
                  <td className="min-w-32 px-1 py-1"><Cellule v={l.couleur} fige={fige} onChange={(s) => set(i, (x) => (x.couleur = s))} /></td>
                  <td className="w-20 px-1 py-1">
                    <Cellule
                      v={l.qteParPiece === null ? "" : String(l.qteParPiece).replace(".", ",")}
                      centre
                      fige={fige}
                      alerte={!l.exclue && (l.qteParPiece === 0 || (l.qteParPiece === null && !Object.keys(pt).length))}
                      onChange={(s) =>
                        set(i, (x) => {
                          x.qteParPiece = lireNombre(s);
                          // une conso générale saisie remplace les quantités par taille identiques
                          if (x.qteParTaille && Object.values(x.qteParTaille).every((v, _k, a) => v === a[0])) x.qteParTaille = null;
                        })
                      }
                    />
                  </td>
                  {variables &&
                    tailles.map((t) => (
                      <td key={t} className="w-14 px-0.5 py-1">
                        <Cellule
                          v={pt[t] === undefined ? "" : String(pt[t]).replace(".", ",")}
                          centre
                          fige={fige}
                          alerte={pt[t] === 0}
                          onChange={(s) =>
                            set(i, (x) => {
                              const n = lireNombre(s);
                              const m = { ...(x.qteParTaille ?? {}) };
                              if (n === null) delete m[t];
                              else m[t] = n;
                              x.qteParTaille = m;
                            })
                          }
                        />
                        {l.dimensionParTaille?.[t] && <div className="text-center text-[9.5px] text-muted-foreground">{l.dimensionParTaille[t]}</div>}
                      </td>
                    ))}
                  <td className="w-16 px-1 py-1"><Cellule v={l.unite} centre fige={fige} onChange={(s) => set(i, (x) => (x.unite = s))} /></td>
                  <td className="w-14 px-1 py-1"><Cellule v={String(l.perte ?? 0).replace(".", ",")} centre fige={fige} onChange={(s) => set(i, (x) => (x.perte = lireNombre(s) ?? 0))} /></td>
                  <td className="w-24 px-1 py-1">
                    <select value={l.fourniPar ?? "client"} disabled={fige} onChange={(e) => set(i, (x) => (x.fourniPar = e.target.value))} className="w-full rounded border bg-background px-1 py-0.5 text-xs disabled:border-transparent disabled:bg-transparent">
                      <option value="client">Client</option>
                      <option value="dbs">Acheté Lassanis Tunisie</option>
                    </select>
                  </td>
                  {pieces > 0 && <td className="px-1.5 py-1 text-right tabular-nums">{nb.format(besoin)} {l.unite}</td>}
                  <td className="min-w-48 px-1.5 py-1 text-[11px]">
                    {l.commentaires.map((c, k) => (
                      <div key={k} className={/v[ée]rifi/i.test(c) ? "font-semibold text-amber-700" : ""}>{c}</div>
                    ))}
                    {l.repartition.length > 0 && <div className="text-muted-foreground">Répartition : {l.repartition.map((r) => `${r.libelle} ×${r.qte}`).join(", ")}</div>}
                  </td>
                  <td className="px-1 py-1 text-center text-muted-foreground">{l.origine.page ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="border-t px-3 py-2 text-[11px] text-muted-foreground">
        Besoin = consommation × pièces commandées × (1 + % de perte), arrondi au-dessus pour les unités entières. Quand la consommation varie selon la taille, le besoin de chaque commande est calculé avec sa grille de tailles.
      </div>
    </SectionPanel>
  );
}

/* ───────────── mesures ───────────── */

function TableMesures({ d, maj, fige, alertes }: { d: DossierExtrait; maj: (f: (x: DossierExtrait) => void) => void; fige: boolean; alertes: Alerte[] }) {
  const enAlerte = new Set(alertes.filter((a) => a.onglet === "mesures" && a.ligne !== undefined && a.niveau !== "info").map((a) => a.ligne!));
  const retirer = (i: number) =>
    maj((x) => {
      const t = x.taillesMesures[i];
      x.taillesMesures.splice(i, 1);
      for (const m of x.mesures) delete m.valeurs[t];
    });
  const tol = (s: string) => Math.abs(lireNombre(s) ?? 0);

  return (
    <SectionPanel flush title={`Barème de mesures — à valider par le contrôle qualité · taille de base ${d.tailleBaseMesures || "—"}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
              <th className="w-6 px-1">✓</th>
              <th className="px-1.5 py-1.5 text-left">Code</th>
              <th className="px-1.5 py-1.5 text-left">Point de mesure</th>
              <th className="px-1 py-1.5 text-center">Tol −</th>
              <th className="px-1 py-1.5 text-center">Tol +</th>
              {d.taillesMesures.map((t, i) => (
                <th key={`${t}-${i}`} className={`px-0.5 py-1.5 text-center ${t === d.tailleBaseMesures ? "text-brand" : ""}`}>
                  {fige ? (
                    t
                  ) : (
                    <div className="flex items-center justify-center gap-0.5">
                      <span className={/\?|^#|^$/.test(t) ? "rounded bg-red-100 px-1 text-red-700" : ""}>{t}</span>
                      <button type="button" title="Retirer cette taille" className="text-muted-foreground hover:text-red-600" onClick={() => retirer(i)}>
                        ×
                      </button>
                    </div>
                  )}
                </th>
              ))}
              <th className="px-1 py-1.5">p.</th>
            </tr>
          </thead>
          <tbody>
            {d.mesures.map((m, i) => (
              <tr key={i} className={`border-b last:border-0 ${m.exclue || m.informatif ? "opacity-40" : ""} ${enAlerte.has(i) ? "bg-red-50/60 dark:bg-red-950/20" : ""}`}>
                <td className="px-1 py-1 text-center">
                  <input type="checkbox" checked={!m.exclue && !m.informatif} disabled={fige || m.informatif} onChange={(e) => maj((x) => (x.mesures[i].exclue = !e.target.checked))} />
                </td>
                <td className="w-20 px-1 py-1">
                  <Cellule v={[m.code2, m.code].filter(Boolean).join(" ")} fige onChange={() => {}} />
                </td>
                <td className="min-w-64 px-1 py-1">
                  <Cellule v={m.libelle} fige={fige} onChange={(s) => maj((x) => (x.mesures[i].libelle = s))} />
                  {m.libelleEn && m.libelleEn !== m.libelle && <div className="px-1.5 text-[10px] text-muted-foreground">{m.libelleEn}</div>}
                </td>
                <td className="w-14 px-0.5 py-1"><Cellule v={String(m.tolMoins).replace(".", ",")} centre fige={fige} onChange={(s) => maj((x) => (x.mesures[i].tolMoins = tol(s)))} /></td>
                <td className="w-14 px-0.5 py-1"><Cellule v={String(m.tolPlus).replace(".", ",")} centre fige={fige} onChange={(s) => maj((x) => (x.mesures[i].tolPlus = tol(s)))} /></td>
                {d.taillesMesures.map((t, k) => (
                  <td key={`${t}-${k}`} className={`w-14 px-0.5 py-1 ${t === d.tailleBaseMesures ? "bg-accent/40" : ""}`}>
                    <Cellule
                      v={m.valeurs[t] === undefined ? "" : String(m.valeurs[t]).replace(".", ",")}
                      centre
                      fige={fige}
                      alerte={!m.exclue && !m.informatif && m.valeurs[t] === undefined}
                      onChange={(s) =>
                        maj((x) => {
                          const n = lireNombre(s);
                          if (n === null) delete x.mesures[i].valeurs[t];
                          else x.mesures[i].valeurs[t] = n;
                        })
                      }
                    />
                  </td>
                ))}
                <td className="px-1 py-1 text-center text-muted-foreground">{m.origine.page ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t px-3 py-2 text-[11px] text-muted-foreground">
        À la validation, ces points deviennent le barème QC du modèle : le contrôleur saisit la mesure relevée, l&apos;écart et le verdict (OK / hors tolérance) se calculent avec Tol − et Tol +.
      </div>
    </SectionPanel>
  );
}

/* ───────────── vigilance ───────────── */

const CATEGORIES = ["essayage", "evaluation", "consigne", "couture", "montage"];

function ListeVigilance({ d, maj, fige }: { d: DossierExtrait; maj: (f: (x: DossierExtrait) => void) => void; fige: boolean }) {
  return (
    <SectionPanel
      title="Points de vigilance — à valider par la direction technique"
      actions={
        !fige && (
          <Button size="sm" variant="outline" onClick={() => maj((x) => x.vigilance.push({ categorie: "consigne", texte: "", auteur: "", date: "", origine: {} }))}>
            Ajouter un point
          </Button>
        )
      }
    >
      {d.vigilance.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">Aucun point de vigilance lu dans le dossier.</div>
      ) : (
        <div className="space-y-2">
          {d.vigilance.map((v, i) => (
            <div key={i} className={`flex items-start gap-2 rounded border p-2 text-xs ${v.exclue ? "opacity-40" : ""} ${v.mesure ? "border-amber-300" : ""}`}>
              <input type="checkbox" className="mt-1" checked={!v.exclue} disabled={fige} onChange={(e) => maj((x) => (x.vigilance[i].exclue = !e.target.checked))} />
              <select value={v.categorie} disabled={fige} onChange={(e) => maj((x) => (x.vigilance[i].categorie = e.target.value))} className="rounded border bg-background px-1 py-0.5 text-xs disabled:border-transparent">
                {[...new Set([...CATEGORIES, v.categorie])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <div className="min-w-0 flex-1">
                <textarea
                  value={v.texte}
                  disabled={fige}
                  rows={Math.min(4, Math.max(1, Math.ceil(v.texte.length / 120)))}
                  onChange={(e) => maj((x) => (x.vigilance[i].texte = e.target.value))}
                  className="w-full resize-y rounded border bg-background px-1.5 py-1 text-xs disabled:border-transparent disabled:bg-transparent"
                />
                <div className="text-[10.5px] text-muted-foreground">
                  {[v.auteur, v.date, v.origine.page ? `p. ${v.origine.page}` : ""].filter(Boolean).join(" · ")}
                  {v.mesure && (
                    <span className="ml-2 font-semibold text-amber-700">
                      {v.mesure.code} : {v.mesure.mesure} pour {v.mesure.cible} ({v.mesure.ecart > 0 ? "+" : ""}
                      {v.mesure.ecart}, tol. −{v.mesure.tolMoins}/+{v.mesure.tolPlus})
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionPanel>
  );
}

/* ───────────── alertes, fichiers ───────────── */

function ListeAlertes({ alertes, acq, onVu }: { alertes: Alerte[]; acq: string[]; onVu?: (cle: string, vu: boolean) => void }) {
  return (
    <SectionPanel title="Toutes les alertes">
      {alertes.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">Aucune alerte.</div>
      ) : (
        <div className="space-y-1.5 text-xs">
          {alertes.map((a, i) => {
            const k = cleAlerte(a);
            const acquittable = a.niveau === "bloquant" && !CODES_COMMUNS.has(a.code);
            return (
              <div key={i} className="flex items-start gap-2">
                {acquittable && onVu ? <input type="checkbox" className="mt-0.5" checked={acq.includes(k)} onChange={(e) => onVu(k, e.target.checked)} /> : <span className="w-[13px]" />}
                {ICONE[a.niveau]}
                <span>
                  <span className="mr-1 rounded bg-muted px-1 text-[10px] uppercase">{a.onglet}</span>
                  {a.ligne !== undefined && <b>Ligne {a.ligne + 1} · </b>}
                  {a.message}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </SectionPanel>
  );
}

function ListeFichiers({ imp, d }: { imp: ImportDetail; d: DossierExtrait }) {
  const fichiers = imp.fichiers.length ? imp.fichiers : d.fichiers.map((f, i) => ({ id: i, hash: "", nom: f.nom, role: f.role, taille: f.taille }));
  return (
    <SectionPanel title="Fichiers joints au modèle">
      {fichiers.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">Aucun fichier conservé (stockage non configuré).</div>
      ) : (
        <table className="w-full text-xs">
          <tbody>
            {fichiers.map((f) => (
              <tr key={f.id} className="border-b last:border-0">
                <td className="py-1.5">
                  <Paperclip className="mr-1 inline size-3.5 text-muted-foreground" />
                  {f.hash ? (
                    <a className="text-brand underline" href={`/api/fichier/${f.hash}`} target="_blank" rel="noreferrer">
                      {f.nom}
                    </a>
                  ) : (
                    f.nom
                  )}
                </td>
                <td className="py-1.5 text-muted-foreground">{f.role}</td>
                <td className="py-1.5 text-right tabular-nums text-muted-foreground">{nb.format(Math.round(f.taille / 1024))} Ko</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SectionPanel>
  );
}
