"use client";

import { useState } from "react";
import Link from "next/link";
import { SectionPanel } from "@/components/shared/section-panel";

const nb = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });

type Nomen = { id: number; designation: string; qteParPiece: number; qteParTaille: Record<string, number> | null; unite: string; cassePct: number; origine: string; fournisseur: string; reference: string; couleur: string; commentaire: string; dtImportId: number | null };
type Bareme = { id: number; nom: string; tailles: string[]; tailleBase: string; points: { id: number; code: string; label: string; tolerance: number; tolMoins: number | null; valeurs: Record<string, number> }[] };
type Vigi = { id: number; categorie: string; texte: string; auteur: string; date: string; page: number | null };

/* Ce qui est EN VIGUEUR pour le modèle (validé), onglet par onglet. */
export function OngletsFiche({ nomenclature, bareme, vigilance, historique }: { nomenclature: Nomen[]; bareme: Bareme | null; vigilance: Vigi[]; historique: React.ReactNode }) {
  const [o, setO] = useState<"nomenclature" | "mesures" | "vigilance" | "historique">("nomenclature");
  const onglets = [
    { id: "nomenclature", label: `Nomenclature (${nomenclature.length})` },
    { id: "mesures", label: `Mesures (${bareme?.points.length ?? 0})` },
    { id: "vigilance", label: `Vigilance (${vigilance.length})` },
    { id: "historique", label: "Historique" },
  ] as const;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 border-b">
        {onglets.map((x) => (
          <button key={x.id} type="button" onClick={() => setO(x.id)} className={`-mb-px border-b-2 px-3 py-2 text-xs font-semibold ${o === x.id ? "border-brand" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {x.label}
          </button>
        ))}
      </div>
      {o === "nomenclature" && (
        <SectionPanel flush title="Nomenclature fournitures en vigueur" actions={<Link href="/magfour/nomenclature" className="text-[11px] font-normal text-brand underline">Magasin fournitures →</Link>}>
          {nomenclature.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">Pas encore de nomenclature pour ce modèle.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
                    <th className="px-2 py-1.5 text-left">Fourniture</th>
                    <th className="px-2 py-1.5 text-left">Réf. · couleur</th>
                    <th className="px-2 py-1.5 text-right">Conso / pièce</th>
                    <th className="px-2 py-1.5 text-left">Par taille</th>
                    <th className="px-2 py-1.5 text-right">Perte %</th>
                    <th className="px-2 py-1.5 text-left">Fourni par</th>
                    <th className="px-2 py-1.5 text-left">Commentaire</th>
                    <th className="px-2 py-1.5 text-left">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {nomenclature.map((n) => (
                    <tr key={n.id} className="border-b align-top last:border-0">
                      <td className="px-2 py-1.5 font-medium">{n.designation}</td>
                      <td className="px-2 py-1.5">{[n.fournisseur, n.reference, n.couleur].filter(Boolean).join(" · ")}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {nb.format(n.qteParPiece)} {n.unite}
                      </td>
                      <td className="px-2 py-1.5">{n.qteParTaille ? Object.entries(n.qteParTaille).map(([t, q]) => `${t}: ${nb.format(q)}`).join(" · ") : "—"}</td>
                      <td className="px-2 py-1.5 text-right">{nb.format(n.cassePct)}</td>
                      <td className="px-2 py-1.5">{n.origine === "dbs" ? "Acheté Lassanis Tunisie" : "Client"}</td>
                      <td className="max-w-80 px-2 py-1.5 text-[11px] text-muted-foreground">{n.commentaire}</td>
                      <td className="px-2 py-1.5 text-muted-foreground">{n.dtImportId ? "dossier technique" : "saisie"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionPanel>
      )}
      {o === "mesures" && (
        <SectionPanel flush title={bareme ? `Barème QC : ${bareme.nom}` : "Barème QC"} actions={<Link href="/qc?onglet=baremes" className="text-[11px] font-normal text-brand underline">Contrôle qualité →</Link>}>
          {!bareme ? (
            <div className="py-6 text-center text-xs text-muted-foreground">Pas de barème validé pour ce modèle.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
                    <th className="px-2 py-1.5 text-left">Point de mesure</th>
                    <th className="px-2 py-1.5 text-center">Tolérance</th>
                    {bareme.tailles.map((t) => (
                      <th key={t} className={`px-2 py-1.5 text-center ${t === bareme.tailleBase ? "text-brand" : ""}`}>
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bareme.points.map((p) => (
                    <tr key={p.id} className="border-b last:border-0">
                      <td className="px-2 py-1.5">{p.label}</td>
                      <td className="px-2 py-1.5 text-center">{p.tolMoins != null ? `−${nb.format(p.tolMoins)} / +${nb.format(p.tolerance)}` : `±${nb.format(p.tolerance)}`}</td>
                      {bareme.tailles.map((t) => (
                        <td key={t} className="px-2 py-1.5 text-center tabular-nums">
                          {p.valeurs[t] !== undefined ? nb.format(p.valeurs[t]) : ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionPanel>
      )}
      {o === "vigilance" && (
        <SectionPanel title="Points de vigilance">
          {vigilance.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">Aucun point de vigilance validé.</div>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {vigilance.map((v) => (
                <li key={v.id} className="flex gap-2">
                  <span className="w-20 shrink-0 rounded bg-muted px-1.5 py-0.5 text-center text-[10px] uppercase">{v.categorie}</span>
                  <span>
                    {v.texte}
                    <span className="ml-1 text-muted-foreground">{[v.auteur, v.date, v.page ? `p. ${v.page}` : ""].filter(Boolean).join(" · ")}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionPanel>
      )}
      {o === "historique" && historique}
    </div>
  );
}
