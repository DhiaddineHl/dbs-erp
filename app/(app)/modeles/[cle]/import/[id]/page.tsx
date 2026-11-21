import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSearch } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { exigerModule, userRole } from "@/lib/auth/server";
import { getRoleModules } from "@/lib/services/permissions";
import { ficheModele, lireImport } from "@/lib/services/dossier-technique";
import { droitsDt } from "@/lib/dossier-technique/droits";
import { Apercu } from "../../../_composants/apercu";

export default async function ImportDossierPage({ params }: { params: Promise<{ cle: string; id: string }> }) {
  const p = await params;
  const cle = decodeURIComponent(p.cle);
  const user = await exigerModule("modeles");
  const role = userRole(user);
  const [imp, modules] = await Promise.all([lireImport(Number(p.id)), getRoleModules(role)]);
  if (!imp || imp.modeleCle !== cle) notFound();
  const fiche = await ficheModele(cle);
  const c = fiche.commandes[0];
  const m = imp.travail.modele;
  return (
    <>
      <PageHeader
        icon={FileSearch}
        title={`Dossier technique — ${[m.reference, m.nom].filter(Boolean).join(" · ") || fiche.label}`}
        description={`${m.client}${m.famille ? ` · ${m.famille}` : ""}${m.saison ? ` · ${m.saison}` : ""} — prévisualisation à vérifier, puis validation onglet par onglet`}
        actions={
          <Link href={`/modeles/${encodeURIComponent(cle)}`} className="text-xs text-brand underline">
            ← Fiche modèle {fiche.label}
          </Link>
        }
      />
      <Apercu key={imp.id} imp={imp} droits={droitsDt(role, modules)} piecesCommande={c?.qte ?? 0} ofCommande={c?.of ?? ""} />
    </>
  );
}
