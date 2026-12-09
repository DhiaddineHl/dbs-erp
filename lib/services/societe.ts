import "server-only";
import { getSetting, setSetting } from "@/lib/services/permissions";
import { SOCIETE_DEFAUT, type Societe } from "@/lib/societe";

export async function getSociete(): Promise<Societe> {
  const s = await getSetting<Partial<Societe>>("societe", {});
  return { ...SOCIETE_DEFAUT, ...s };
}

export async function setSociete(s: Societe) {
  const propre = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const val: Societe = {
    raisonSociale: propre(s.raisonSociale, 120) || SOCIETE_DEFAUT.raisonSociale,
    adresse: propre(s.adresse, 200),
    matriculeFiscal: propre(s.matriculeFiscal, 40).toUpperCase(),
    telephone: propre(s.telephone, 40),
    email: propre(s.email, 120),
  };
  await setSetting("societe", val);
  return val;
}
