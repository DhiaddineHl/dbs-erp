/* Assemblage des badgeages de la pointeuse — fonctions PURES, sans base de
 * données (portage de mdb_import._assemble / parse_punches / _est_protege).
 * Testées seules : voir assemblage.test.ts. */
import { ajouterJours, aujourdhui } from "./outils";
import type { RecPointage } from "./store-types";

export const DU_DEFAUT = "2023-01-01";
const MIN_JOURS_ACTIF = 1;
const JOURS_ROSTER = 150;

export type UtilPointeuse = { badge: string; nom: string; prenom: string; sexe: "F" | "H" };
export type Assemble = {
  users: Map<string, UtilPointeuse>;
  actifs: Set<string>;
  /** date → uid → badgeages HH:MM nettoyés */
  dayUser: Map<string, Map<string, string[]>>;
};

export function separerNomPointeuse(name: string): { nom: string; prenom: string } {
  const p = String(name || "").trim().split(/\s+/).filter(Boolean);
  return p.length >= 2 ? { nom: p[0], prenom: p.slice(1).join(" ") } : { nom: String(name || ""), prenom: "" };
}

export function sexeDe(v: unknown): "F" | "H" {
  const s = String(v ?? "").trim().toLowerCase();
  if (s.startsWith("m") || s.startsWith("h") || s === "1") return "H";
  return "F";
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** checkins : [uid, "AAAA-MM-JJ HH:MM:SS"]. */
export function assembler(
  users: Map<string, UtilPointeuse>,
  checkins: [string, string][],
  du = DU_DEFAUT,
  au?: string | null,
  auj = aujourdhui(),
): Assemble {
  const fin = au || ajouterJours(auj, 1);
  const actifDepuis = ajouterJours(auj, -JOURS_ROSTER);
  const punches = new Map<string, string[]>(); // `${uid}|${d}`
  const recent = new Set<string>();
  for (const [uid, t0] of checkins) {
    if (!t0 || !users.has(uid)) continue;
    const t = String(t0);
    const d = t.slice(0, 10);
    const hm = t.slice(11, 16);
    if (du <= d && d <= fin && hm) {
      const k = `${uid}|${d}`;
      const l = punches.get(k);
      if (l) l.push(hm);
      else punches.set(k, [hm]);
      if (d >= actifDepuis) recent.add(uid);
    }
  }
  const joursPar = new Map<string, Set<string>>();
  for (const k of punches.keys()) {
    const [uid, d] = k.split("|");
    (joursPar.get(uid) ?? joursPar.set(uid, new Set()).get(uid)!).add(d);
  }
  const actifs = new Set([...recent].filter((u) => (joursPar.get(u)?.size ?? 0) >= MIN_JOURS_ACTIF));
  const dayUser = new Map<string, Map<string, string[]>>();
  for (const [k, liste] of punches) {
    const [uid, d] = k.split("|");
    const tri = [...new Set(liste)].sort();
    const propre: string[] = [];
    for (const t of tri) {
      if (propre.length && minutes(t) - minutes(propre[propre.length - 1]) < 5) continue;
      propre.push(t);
    }
    (dayUser.get(d) ?? dayUser.set(d, new Map()).get(d)!).set(uid, propre);
  }
  return { users, actifs, dayUser };
}

/** Lecture directe (agent d'usine / réseau) : [{badge, name, sexe}], [{badge, dt}]. */
export function assemblerPunches(
  usersRows: { badge?: unknown; uid?: unknown; name?: unknown; sexe?: unknown }[],
  punchRows: { badge?: unknown; uid?: unknown; dt?: unknown }[],
  du = DU_DEFAUT,
  au?: string | null,
  auj?: string,
): Assemble {
  const users = new Map<string, UtilPointeuse>();
  for (const u of usersRows ?? []) {
    const badge = String(u?.badge || u?.uid || "").trim();
    if (!badge) continue;
    const s = separerNomPointeuse(String(u.name ?? ""));
    users.set(badge, { badge, nom: s.nom, prenom: s.prenom, sexe: sexeDe(u.sexe) });
  }
  const checkins: [string, string][] = [];
  for (const p of punchRows ?? []) {
    const badge = String(p?.badge || p?.uid || "").trim();
    const dt = String(p?.dt ?? "").replace("T", " ");
    if (badge && dt) {
      if (!users.has(badge)) users.set(badge, { badge, nom: "", prenom: "", sexe: "F" });
      checkins.push([badge, dt]);
    }
  }
  return assembler(users, checkins, du, au, auj);
}

/** Une journée touchée à la main (ou générée par un congé validé). */
export function estProtege(rec: Partial<RecPointage> | null | undefined): boolean {
  if (!rec || typeof rec !== "object") return false;
  if (rec.manuel) return true;
  if (rec.hM !== undefined && rec.hM !== null && (rec.hM as unknown) !== "") return true;
  if (rec.hsM !== undefined && rec.hsM !== null && (rec.hsM as unknown) !== "") return true;
  return rec.src === "conge";
}

