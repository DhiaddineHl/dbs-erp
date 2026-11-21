import { exigerModule } from "@/lib/auth/server";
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
  // Module RÉSERVÉ (MODULES_RESERVES) : fermé à tout rôle qui ne l'a pas reçu.
  await exigerModule("rh");
  const { v } = await searchParams;
  const vue = /^[a-z]{3,20}$/.test(v ?? "") ? (v as string) : "dashboard";
  return <CadreRh vue={vue} />;
}
