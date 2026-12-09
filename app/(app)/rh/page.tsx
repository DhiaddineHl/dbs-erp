import { redirect } from "next/navigation";
import { requireUser, userRole } from "@/lib/auth/server";
import { getLandingPath, getRoleModules } from "@/lib/services/permissions";
import { CadreRh } from "./cadre-rh";

/* Module RH — l'ex-PilotRH, fusionné dans PilotPro.
 *
 * Les écrans RH (présences, rapports & paie, personnel, absences, retards,
 * congés, discipline, notes de service, alertes, paramètres horaires) sont
 * ceux que le service RH connaît déjà, avec le même moteur de calcul — on ne
 * touche pas à ce qui sert à la paie. Ils sont affichés dans le cadre de
 * PilotPro et travaillent sur sa base : même connexion, mêmes fiches que
 * « Personnel » et la GPAO. */

export const dynamic = "force-dynamic";

export default async function RhPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const user = await requireUser();
  const role = userRole(user);
  if (role !== "admin") {
    const modules = await getRoleModules(role);
    if (modules.rh !== true) redirect(await getLandingPath(role));
  }
  const { v } = await searchParams;
  const vue = /^[a-z]{3,20}$/.test(v ?? "") ? (v as string) : "dashboard";
  return <CadreRh vue={vue} />;
}
