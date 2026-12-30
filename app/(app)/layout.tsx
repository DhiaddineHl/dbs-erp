import { CadreApp } from "@/components/layout/cadre-app";
import { requireUser, userRole } from "@/lib/auth/server";
import { getRoleModules, listRoles } from "@/lib/services/permissions";
import { compteursMenu } from "@/lib/services/compteurs-menu";
import { VeilleMessagerie } from "@/components/messagerie/veille";
import { moduleOuvert } from "@/lib/auth/acces";
import { assurerRapportSemaine } from "@/lib/services/rapport-ia";

export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Real auth enforcement (the proxy only does an optimistic cookie check).
  const user = await requireUser();
  const role = userRole(user);
  const [modules, roles] = await Promise.all([getRoleModules(role), listRoles()]);
  const roleLabel = roles.find((r) => r.key === role)?.label ?? role;
  const badges = await compteursMenu(modules);
  /* Rapport hebdomadaire d'amélioration : le lundi, la première ouverture de
   * PilotPro le lance en arrière-plan (une fois par semaine, sans attendre). */
  assurerRapportSemaine();

  return (
    <CadreApp modules={modules} badges={badges} user={{ name: user.name, email: user.email, role, roleLabel }}>
      {children}
      {/* Les notifications de messages : seulement si la messagerie est ouverte au rôle. */}
      {moduleOuvert("messagerie", modules, role) && <VeilleMessagerie />}
    </CadreApp>
  );
}
