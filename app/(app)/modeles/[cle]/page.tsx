import Link from "next/link";
import { FileStack } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionPanel } from "@/components/shared/section-panel";
import { StatusBadge } from "@/components/shared/status-badge";
import { exigerModule, userRole } from "@/lib/auth/server";
import { getRoleModules } from "@/lib/services/permissions";
import { ficheModele } from "@/lib/services/dossier-technique";
import { droitsDt } from "@/lib/dossier-technique/droits";
import { LIBELLE_FORMAT, type FormatDossier } from "@/lib/dossier-technique/modele";
import { BoutonImport } from "../_composants/bouton-import";
import { OngletsFiche } from "../_composants/onglets-fiche";

const dateFr = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
const STATUT: Record<string, { t: string; tone: "success" | "info" | "warning" | "neutral" }> = {
  brouillon: { t: "À valider", tone: "warning" },
  partiel: { t: "Validé en partie", tone: "info" },
  valide: { t: "Validé", tone: "success" },
  abandonne: { t: "Abandonné", tone: "neutral" },
};

/* Fiche modèle : identité, version de dossier en vigueur, et ce qui a été
 * VALIDÉ (nomenclature du magasin, barème QC, vigilance) — plus l'historique
 * des dépôts. Accessible depuis la DT, la nomenclature fournitures et le QC. */
export default async function FicheModelePage({ params }: { params: Promise<{ cle: string }> }) {
  const cle = decodeURIComponent((await params).cle);
  const user = await exigerModule("modeles");
  const role = userRole(user);
  const [f, modules] = await Promise.all([ficheModele(cle), getRoleModules(role)]);
  const droits = droitsDt(role, modules);
  const fi = f.fiche;
  const enCours = f.imports.find((i) => i.statut === "brouillon" || i.statut === "partiel");
  return (
    <>
      <PageHeader
        icon={FileStack}
        title={`Fiche modèle — ${f.label}`}
        description={fi ? [fi.client, fi.famille && `${fi.famille}${fi.sousFamille ? ` ${fi.sousFamille}` : ""}`, fi.saison].filter(Boolean).join(" · ") : "Aucun dossier technique importé pour ce modèle"}
        actions={droits.importer ? <BoutonImport cle={cle} label={f.label} /> : undefined}
      />
      {enCours && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          Dossier version {enCours.version} ({enCours.nomFichier}) {enCours.statut === "partiel" ? "validé en partie" : "en attente de validation"}.
          <Link className="font-semibold underline" href={`/modeles/${encodeURIComponent(cle)}/import/${enCours.id}`}>
            Ouvrir la prévisualisation →
          </Link>
        </div>
      )}
      {fi && (
        <SectionPanel title="Identité du modèle">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["Client", fi.client],
              ["Référence", fi.reference],
              ["Nom", fi.nom],
              ["Famille produit", [fi.famille, fi.sousFamille].filter(Boolean).join(" · ")],
              ["Saison", fi.saison],
              ["Tailles", `${fi.tailles.join(", ")}${fi.tailleBase ? ` (base ${fi.tailleBase})` : ""}`],
              ["Composition", fi.composition],
              ["Commandes en cours", f.commandes.map((c) => `${c.of} (${c.qte} pcs)`).join(", ") || "—"],
            ].map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="w-32 shrink-0 text-muted-foreground">{k}</dt>
                <dd className="font-medium">{v || "—"}</dd>
              </div>
            ))}
            {fi.description && (
              <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
                <dt className="w-32 shrink-0 text-muted-foreground">Description</dt>
                <dd>{fi.description}</dd>
              </div>
            )}
          </dl>
        </SectionPanel>
      )}
      <OngletsFiche
        nomenclature={f.nomenclature.map((n) => ({ id: n.id, designation: n.designation, qteParPiece: n.qteParPiece, qteParTaille: n.qteParTaille, unite: n.unite, cassePct: n.cassePct, origine: n.origine, fournisseur: n.fournisseur, reference: n.reference, couleur: n.couleur, commentaire: n.commentaire, dtImportId: n.dtImportId }))}
        bareme={f.bareme ? { id: f.bareme.id, nom: f.bareme.nom, tailles: f.bareme.tailles, tailleBase: f.bareme.tailleBase, points: f.bareme.points.map((p) => ({ id: p.id, code: p.code, label: p.label, tolerance: p.tolerance, tolMoins: p.tolMoins, valeurs: p.valeurs })) } : null}
        vigilance={f.vigilance.map((v) => ({ id: v.id, categorie: v.categorie, texte: v.texte, auteur: v.auteur, date: v.date, page: v.page }))}
        historique={
          <SectionPanel title="Historique des dossiers déposés" flush>
            {f.imports.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">Aucun dépôt.</div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
                    <th className="px-3 py-1.5 text-left">Version</th>
                    <th className="px-3 py-1.5 text-left">Fichier</th>
                    <th className="px-3 py-1.5 text-left">Format</th>
                    <th className="px-3 py-1.5 text-left">Déposé</th>
                    <th className="px-3 py-1.5 text-left">Statut</th>
                    <th className="px-3 py-1.5 text-left">Validations</th>
                  </tr>
                </thead>
                <tbody>
                  {f.imports.map((i) => (
                    <tr key={i.id} className="border-b align-top last:border-0">
                      <td className="px-3 py-1.5 font-semibold">
                        v{i.version}
                        {fi?.importCourantId === i.id && <StatusBadge tone="success" className="ml-1.5">en vigueur</StatusBadge>}
                      </td>
                      <td className="px-3 py-1.5">
                        <Link className="text-brand underline" href={`/modeles/${encodeURIComponent(cle)}/import/${i.id}`}>
                          {i.nomFichier}
                        </Link>
                      </td>
                      <td className="px-3 py-1.5">{LIBELLE_FORMAT[i.format as FormatDossier] ?? i.format}</td>
                      <td className="px-3 py-1.5">
                        {i.creePar} · {dateFr(i.creeLe)}
                      </td>
                      <td className="px-3 py-1.5">
                        <StatusBadge tone={STATUT[i.statut]?.tone ?? "neutral"}>{STATUT[i.statut]?.t ?? i.statut}</StatusBadge>
                      </td>
                      <td className="px-3 py-1.5">
                        {i.validations.length === 0
                          ? "—"
                          : i.validations.map((v, k) => (
                              <div key={k}>
                                <b>{v.onglet}</b> par {v.par} ({v.role}) le {dateFr(v.le)} — {v.resume}
                              </div>
                            ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SectionPanel>
        }
      />
    </>
  );
}
