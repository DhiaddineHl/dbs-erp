import "server-only";
import { horodatage } from "./outils";
import { lireMeta, modifierMeta } from "./store";
import type { StatsImport } from "./import";

/* État de la liaison avec la pointeuse : dernier contact, agent d'usine,
 * rapport du dernier import. Même structure que le bloc « pointeuse » de
 * PilotRH, pour que l'écran Sécurité & accès s'affiche sans changement. */

export const POINTEUSE_DEFAUT = { ip: "192.168.1.201", port: 4370, motdepasse: 0, intervalle: 30, alerte_h: 24, note: "" };

type Bloc = {
  cle?: string;
  reglages?: Partial<typeof POINTEUSE_DEFAUT>;
  etat?: Record<string, unknown> & { agent?: Record<string, unknown>; derniere_erreur?: Record<string, unknown> | null };
  rapport?: Record<string, unknown> & { nouvelles?: { id?: string }[]; ignores?: { badge?: string; raison?: string }[] };
};

export async function blocPointeuse(): Promise<Bloc> {
  return (await lireMeta<Bloc>("pointeuse")) ?? {};
}

export async function reglagesPointeuse() {
  return { ...POINTEUSE_DEFAUT, ...((await blocPointeuse()).reglages ?? {}) };
}

export async function noterContact(
  voie: string,
  o: { pointages?: number; jours?: number; employees?: number; erreur?: unknown; qui?: string } = {},
) {
  return modifierMeta<Bloc, Record<string, unknown>>("pointeuse", (p) => {
    const etat = { ...(p.etat ?? {}) };
    if (o.erreur) {
      etat.derniere_erreur = { ts: horodatage(), voie, message: String(o.erreur instanceof Error ? o.erreur.message : o.erreur).slice(0, 300) };
    } else {
      Object.assign(etat, {
        ts: horodatage(),
        voie,
        pointages: Math.trunc(o.pointages ?? 0),
        jours: Math.trunc(o.jours ?? 0),
        employees: Math.trunc(o.employees ?? 0),
        par: o.qui ?? "",
      });
      etat.derniere_erreur = null;
    }
    p.etat = etat;
    return { valeur: p, retour: etat };
  });
}

export async function noterAgent(b: Record<string, unknown>, ip: string) {
  const s = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  const pt = b.pointeuse && typeof b.pointeuse === "object" ? (b.pointeuse as Record<string, unknown>) : null;
  const etatAgent = s(b.etat, 20);
  return modifierMeta<Bloc, Record<string, unknown>>("pointeuse", (p) => {
    const etat = { ...(p.etat ?? {}) };
    const ancien = (etat.agent ?? {}) as Record<string, unknown>;
    const fiche: Record<string, unknown> = {
      ts: horodatage(), etat: etatAgent, code: s(b.code, 40), message: s(b.message, 300), conseil: s(b.conseil, 600),
      version: s(b.version, 12), pc: s(b.pc, 60), systeme: s(b.systeme, 60), ip,
    };
    fiche.pointeuse = pt
      ? Object.fromEntries(["nom", "serie", "liaison", "pointages", "personnes", "heure", "ecart_horloge_min", "ignores", "ip"].map((k) => [k, pt[k] ?? null]))
      : (ancien.pointeuse ?? {});
    etat.agent = fiche;
    if (etatAgent === "erreur") {
      etat.derniere_erreur = { ts: horodatage(), voie: "agent", message: fiche.message, conseil: fiche.conseil, code: fiche.code };
    } else if (etatAgent === "ok") {
      etat.ts = horodatage();
      etat.voie = "agent";
      etat.par = fiche.pc;
      if (pt?.pointages !== undefined && pt?.pointages !== null) etat.pointages = Math.trunc(Number(pt.pointages) || 0);
      etat.derniere_erreur = null;
    }
    p.etat = etat;
    return { valeur: p, retour: fiche };
  });
}

/** Garde le rapport du dernier import : nouvelles fiches (cumulées jusqu'à ce
 * que le RH les ait vues) et badges laissés de côté. */
export async function noterRapport(voie: string, st: StatsImport) {
  return modifierMeta<Bloc, Record<string, unknown>>("pointeuse", (p) => {
    const avant = (p.rapport?.nouvelles ?? []) as { id?: string }[];
    const nouvelles = st.nouvelles.slice(0, 300);
    const deja = new Set<string | undefined>(nouvelles.map((x) => x.id));
    const rap = {
      ts: horodatage(),
      voie,
      nouvelles: [...nouvelles, ...avant.filter((x) => !deja.has(x.id))].slice(0, 300),
      ignores: st.ignores.slice(0, 300),
      anciens: st.anciens,
      rattaches: st.rattaches,
    };
    p.rapport = rap;
    return { valeur: p, retour: rap };
  });
}

/** Heures écoulées depuis le dernier contact réussi (null : jamais). */
export function silenceH(etat: Record<string, unknown> | undefined): number | null {
  const t = etat?.ts;
  if (!t) return null;
  // horodatage local de l'usine sans fuseau : Africa/Tunis = UTC+1 toute l'année
  const ms = Date.parse(String(t) + "+01:00");
  if (isNaN(ms)) return null;
  return Math.max(0, (Date.now() - ms) / 3_600_000);
}

export async function resumePointeuse() {
  const p = await blocPointeuse();
  const r = { ...POINTEUSE_DEFAUT, ...(p.reglages ?? {}) };
  const e = p.etat ?? {};
  const h = silenceH(e);
  const seuil = Number(r.alerte_h) || 24;
  const ag = (e.agent ?? {}) as Record<string, unknown>;
  const err = (e.derniere_erreur ?? {}) as Record<string, unknown>;
  return {
    silence_h: h !== null ? Math.round(h * 100) / 100 : null,
    muet: h === null || h > seuil,
    seuil_h: seuil,
    voie: e.voie ?? "",
    erreur: String(err.message ?? "").slice(0, 200),
    non_importes: (p.rapport?.ignores ?? []).filter((x) => x.raison !== "badge_zero").length,
    nouvelles_fiches: (p.rapport?.nouvelles ?? []).length,
    ecart_horloge_min: ((ag.pointeuse ?? {}) as Record<string, unknown>).ecart_horloge_min ?? null,
  };
}
