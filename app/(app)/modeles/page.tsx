import Link from "next/link";
import { FileStack } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionPanel } from "@/components/shared/section-panel";
import { StatusBadge } from "@/components/shared/status-badge";
import { exigerModule, userRole } from "@/lib/auth/server";
import { db } from "@/lib/db";
import { dtImport } from "@/lib/db/schema";
import { desc } from "drizzle-orm";
import { getRoleModules } from "@/lib/services/permissions";
import { modelesConnus } from "@/lib/services/dossier-technique";
import { droitsDt } from "@/lib/dossier-technique/droits";
import { BoutonImport } from "./_composants/bouton-import";

/* Fiches modèles : point d'entrée de l'import des dossiers techniques. */
export default async function ModelesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await exigerModule("modeles");
  const role = userRole(user);
  const [modeles, imports, modules, sp] = await Promise.all([
    modelesConnus(),
    db.select({ id: dtImport.id, cle: dtImport.modeleCle, statut: dtImport.statut, version: dtImport.version, nom: dtImport.nomFichier, creeLe: dtImport.creeLe }).from(dtImport).orderBy(desc(dtImport.creeLe)),
    getRoleModules(role),
    searchParams,
  ]);
  const droits = droitsDt(role, modules);
  const parCle = new Map<string, (typeof imports)[number]>();
  for (const i of imports) if (!parCle.has(i.cle)) parCle.set(i.cle, i);
  const aValider = imports.filter((i) => i.statut === "brouillon" || i.statut === "partiel");
  const q = (sp.q ?? "").trim().toLowerCase();
  const vus = modeles.filter((m) => !q || `${m.label} ${m.client}`.toLowerCase().includes(q));
  return (
    <>
      <PageHeader
        icon={FileStack}
        title="Fiches modèles"
        description="Import des dossiers techniques clients (PDF, Excel, ZIP Lectra) → nomenclature magasin et barème QC, après validation"
        actions={droits.importer ? <BoutonImport /> : undefined}
      />
      {aValider.length > 0 && (
        <SectionPanel title={`Dossiers à valider (${aValider.length})`}>
          <ul className="space-y-1 text-xs">
            {aValider.map((i) => (
              <li key={i.id}>
                <Link className="text-brand underline" href={`/modeles/${encodeURIComponent(i.cle)}/import/${i.id}`}>
                  {modeles.find((m) => m.cle === i.cle)?.label ?? i.cle} — v{i.version} · {i.nom}
                </Link>{" "}
                <StatusBadge tone={i.statut === "partiel" ? "info" : "warning"}>{i.statut === "partiel" ? "validé en partie" : "à valider"}</StatusBadge>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}
      <SectionPanel flush title={`Modèles (${vus.length})`} actions={
        <form className="flex items-center gap-1.5">
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Rechercher…" className="h-7 w-48 rounded border bg-background px-2 text-xs" />
        </form>
      }>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">
              <th className="px-3 py-1.5 text-left">Modèle</th>
              <th className="px-3 py-1.5 text-left">Client</th>
              <th className="px-3 py-1.5 text-left">Dernier dossier</th>
            </tr>
          </thead>
          <tbody>
            {vus.map((m) => {
              const i = parCle.get(m.cle);
              return (
                <tr key={m.cle} className="border-b last:border-0">
                  <td className="px-3 py-1.5">
                    <Link className="font-medium text-brand underline" href={`/modeles/${encodeURIComponent(m.cle)}`}>
                      {m.label}
                    </Link>
                  </td>
                  <td className="px-3 py-1.5">{m.client || "—"}</td>
                  <td className="px-3 py-1.5">{i ? `v${i.version} · ${i.nom} · ${i.statut}` : <span className="text-muted-foreground">aucun</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </SectionPanel>
    </>
  );
}
