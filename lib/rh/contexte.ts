import "server-only";
import { auth } from "@/lib/auth";
import { getRoleModules, getSetting, setSetting } from "@/lib/services/permissions";
import { egalConstant } from "./outils";
import { lireMeta } from "./store";

/* Qui appelle le module RH, et avec quels droits.
 *
 * Plus de comptes PilotRH : on se connecte à PilotPro, une seule fois. Le
 * module RH garde ses quatre niveaux (ceux que connaissent ses écrans) :
 *
 *   admin    — tout, y compris la clôture des mois et la restauration ;
 *   rh       — tout sauf l'administration des comptes ;
 *   atelier  — saisie des présences, sans paramètres ni suppression ;
 *   lecture  — consultation.
 *
 * Le niveau découle du rôle PilotPro : Administrateur → admin, rôle
 * « Ressources humaines » → rh, les autres selon le réglage `rh.niveaux`
 * (modifiable dans Sécurité & accès du module RH). Un rôle qui n'a pas le
 * module « RH » dans la matrice des droits n'entre pas du tout. */

export type NiveauRh = "admin" | "rh" | "atelier" | "lecture";
export const NIVEAUX: NiveauRh[] = ["admin", "rh", "atelier", "lecture"];

export type Acteur = {
  qui: string;
  role: NiveauRh;
  userId: string;
  login: string;
  rolePilotPro: string;
};

const NIVEAUX_DEFAUT: Record<string, NiveauRh> = { rh: "rh", resp: "atelier", chef: "atelier" };

export async function niveauxParRole(): Promise<Record<string, NiveauRh>> {
  const v = await getSetting<Record<string, NiveauRh>>("rh.niveaux", {});
  return { ...NIVEAUX_DEFAUT, ...(v ?? {}) };
}

export async function fixerNiveau(role: string, niveau: NiveauRh) {
  const v = await getSetting<Record<string, NiveauRh>>("rh.niveaux", {});
  await setSetting("rh.niveaux", { ...(v ?? {}), [role]: niveau });
}

export type Identification = { a: Acteur; refuse: false } | { a: null; refuse: boolean };

/** L'utilisateur PilotPro connecté et son niveau RH. `refuse` : connecté, mais
 * son rôle n'a pas le module RH. */
export async function identifier(req: Request): Promise<Identification> {
  const s = await auth.api.getSession({ headers: req.headers }).catch(() => null);
  const u = s?.user as { id: string; name?: string; email?: string; role?: string | null } | undefined;
  if (!u) return { a: null, refuse: false };
  const rolePP = (u.role as string) || "analyst";
  let role: NiveauRh;
  if (rolePP === "admin") role = "admin";
  else {
    const modules = await getRoleModules(rolePP);
    if (modules.rh !== true) return { a: null, refuse: true };
    role = (await niveauxParRole())[rolePP] ?? "lecture";
    if (role === "admin") role = "rh"; // l'administration reste aux administrateurs de PilotPro
  }
  return { a: { qui: u.name || u.email || "?", role, userId: u.id, login: u.email ?? "", rolePilotPro: rolePP }, refuse: false };
}

export function ipDe(req: Request): string {
  const h = req.headers;
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
}

/** Clé de l'agent d'usine (en-tête X-PilotRH-Cle). */
export async function cleAgentValide(req: Request): Promise<boolean> {
  const recu = req.headers.get("x-pilotrh-cle") ?? "";
  const p = await lireMeta<{ cle?: string }>("pointeuse");
  const cle = p?.cle ?? "";
  return !!(recu && cle) && egalConstant(recu, cle);
}
