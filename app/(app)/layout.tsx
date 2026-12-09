import Link from "next/link";
import { CadreApp } from "@/components/layout/cadre-app";
import { SocieteInit } from "@/components/layout/societe-init";
import { requireUser, userRole } from "@/lib/auth/server";
import { getRoleModules, listRoles } from "@/lib/services/permissions";
import { compteursMenu } from "@/lib/services/compteurs-menu";
import { getSociete } from "@/lib/services/societe";
import { societeComplete } from "@/lib/societe";
import { VeilleMessagerie } from "@/components/messagerie/veille";

export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Real auth enforcement (the proxy only does an optimistic cookie check).
  const user = await requireUser();
  const role = userRole(user);
  const [modules, roles, societe] = await Promise.all([getRoleModules(role), listRoles(), getSociete()]);
  const roleLabel = roles.find((r) => r.key === role)?.label ?? role;
  const badges = await compteursMenu(modules);

  return (
    <CadreApp modules={modules} badges={badges} user={{ name: user.name, email: user.email, role, roleLabel }}>
      <SocieteInit societe={societe} />
      {role === "admin" && !societeComplete(societe) && (
        <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 print:hidden">
          <b>Création de l&apos;entreprise :</b> saisissez l&apos;adresse et le matricule fiscal de {societe.raisonSociale}.
          <Link href="/parametres#societe" className="font-semibold underline">
            Compléter la fiche société →
          </Link>
        </div>
      )}
      {children}
      <VeilleMessagerie />
    </CadreApp>
  );
}
