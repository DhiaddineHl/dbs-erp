import "server-only";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rhAudit, rhMeta, rhPointage } from "@/lib/db/schema";
import { horodatage, reglagesParDefaut, type ReglagesRh } from "./outils";

/* Accès aux données RH : blocs JSON (`rh_meta`), pointage, journal d'audit.
 *
 * PilotRH sérialisait TOUTES les écritures derrière un verrou unique. Ici,
 * chaque bloc est relu et réécrit dans une transaction qui verrouille SA
 * ligne (SELECT … FOR UPDATE) : deux postes qui modifient deux blocs
 * différents ne s'attendent pas, deux postes qui touchent le même bloc
 * passent l'un après l'autre sans s'écraser. */

/** Blocs que le navigateur RH peut écrire via /state-meta. */
export const CLES_CLIENT = ["settings", "documents", "conges", "absences", "signalements", "exclus"] as const;
/** Blocs écrits par le serveur seulement (jamais envoyés tels quels). */
export const CLES_SERVEUR = ["pointeuse", "discipline", "exclus_dates", "notes", "votes"] as const;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executeur = typeof db | Tx;

const DEFAUTS: Record<string, () => unknown> = {
  settings: () => reglagesParDefaut(),
  documents: () => [],
  conges: () => [],
  absences: () => [],
  signalements: () => [],
  exclus: () => [],
  exclus_dates: () => ({}),
  pointeuse: () => ({}),
  discipline: () => ({}),
  notes: () => [],
  votes: () => [],
};

function defaut(k: string): unknown {
  return (DEFAUTS[k] ?? (() => null))();
}

export async function lireMeta<T = unknown>(k: string, ex: Executeur = db): Promise<T> {
  const [r] = await ex.select({ v: rhMeta.v }).from(rhMeta).where(eq(rhMeta.k, k));
  const v = r?.v;
  if (v === undefined || v === null) return defaut(k) as T;
  if (k === "settings" && (typeof v !== "object" || !Object.keys(v as object).length)) return defaut(k) as T;
  return v as T;
}

/** Plusieurs blocs en une requête. */
export async function lireMetas(cles: readonly string[], ex: Executeur = db): Promise<Record<string, unknown>> {
  const rows = await ex
    .select({ k: rhMeta.k, v: rhMeta.v })
    .from(rhMeta)
    .where(inArray(rhMeta.k, [...cles]));
  const out: Record<string, unknown> = {};
  for (const k of cles) out[k] = defaut(k);
  for (const r of rows) {
    if (r.v === null || r.v === undefined) continue;
    if (r.k === "settings" && (typeof r.v !== "object" || !Object.keys(r.v as object).length)) continue;
    out[r.k] = r.v;
  }
  return out;
}

export async function ecrireMeta(k: string, v: unknown, ex: Executeur = db) {
  await ex
    .insert(rhMeta)
    .values({ k, v: v as object, maj: new Date() })
    .onConflictDoUpdate({ target: rhMeta.k, set: { v: v as object, maj: new Date() } });
}

/** Lecture-modification-écriture d'un bloc, verrouillé le temps de la
 * transaction. `fn` reçoit une copie et renvoie la nouvelle valeur (ou
 * `undefined` pour ne rien écrire). */
export async function modifierMeta<T, R = void>(
  k: string,
  fn: (v: T, tx: Tx) => Promise<{ valeur?: T; retour: R }> | { valeur?: T; retour: R },
): Promise<R> {
  return db.transaction(async (tx) => {
    await tx
      .insert(rhMeta)
      .values({ k, v: defaut(k) as object })
      .onConflictDoNothing();
    const [r] = await tx.execute<{ v: unknown }>(sql`SELECT v FROM rh_meta WHERE k = ${k} FOR UPDATE`).then((x) => x.rows);
    let courant = (r?.v ?? defaut(k)) as T;
    if (k === "settings" && (!courant || typeof courant !== "object" || !Object.keys(courant as object).length)) {
      courant = defaut(k) as T;
    }
    const copie = structuredClone(courant);
    const { valeur, retour } = await fn(copie, tx);
    if (valeur !== undefined) await ecrireMeta(k, valeur, tx);
    return retour;
  });
}

export async function reglages(ex: Executeur = db): Promise<ReglagesRh> {
  return lireMeta<ReglagesRh>("settings", ex);
}

/* ─────────── pointage ─────────── */

import type { RecPointage } from "./store-types";
export type { RecPointage };

type LignePointage = typeof rhPointage.$inferSelect;

export function recDepuisLigne(r: Pick<LignePointage, "statut" | "entree" | "sortie" | "punches" | "hM" | "hsM" | "manuel" | "src">): RecPointage {
  const rec: RecPointage = { statut: r.statut, entree: r.entree || "", sortie: r.sortie || "" };
  if (Array.isArray(r.punches) && r.punches.length) rec.punches = r.punches;
  if (r.hM !== null && r.hM !== undefined) rec.hM = r.hM;
  if (r.hsM !== null && r.hsM !== undefined) rec.hsM = r.hsM;
  if (r.manuel) rec.manuel = 1;
  if (r.src) rec.src = r.src;
  return rec;
}

function entierOuNul(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : null;
}

/** Ligne à écrire, à partir de ce qu'envoie l'interface (même règles que
 * PilotRH `_rec_row`). */
export function ligneDepuisRec(d: string, emp: string, r: Record<string, unknown>, par: string, src?: string | null) {
  const punches = Array.isArray(r.punches) && r.punches.length ? (r.punches as unknown[]).map(String) : null;
  return {
    d,
    emp,
    statut: String(r.statut || "absent").slice(0, 30),
    entree: String(r.entree ?? "").slice(0, 20),
    sortie: String(r.sortie ?? "").slice(0, 20),
    punches,
    hM: entierOuNul(r.hM),
    hsM: entierOuNul(r.hsM),
    manuel: !!r.manuel && r.manuel !== "0",
    src: (src !== undefined && src !== null ? src : (r.src as string | undefined)) || null,
    maj: new Date(),
    par: String(par || "").slice(0, 120),
  };
}

export type LigneAEcrire = ReturnType<typeof ligneDepuisRec>;

const LOT = 1500;

export async function ecrirePointages(lignes: LigneAEcrire[], ex: Executeur = db): Promise<number> {
  for (let i = 0; i < lignes.length; i += LOT) {
    const lot = lignes.slice(i, i + LOT);
    await ex
      .insert(rhPointage)
      .values(lot)
      .onConflictDoUpdate({
        target: [rhPointage.d, rhPointage.emp],
        set: {
          statut: sql`excluded.statut`,
          entree: sql`excluded.entree`,
          sortie: sql`excluded.sortie`,
          punches: sql`excluded.punches`,
          hM: sql`excluded.h_m`,
          hsM: sql`excluded.hs_m`,
          manuel: sql`excluded.manuel`,
          src: sql`excluded.src`,
          maj: sql`excluded.maj`,
          par: sql`excluded.par`,
        },
      });
  }
  return lignes.length;
}

/** Pointages d'une plage, au format { date: { emp: rec } }. */
export async function lirePointages(du?: string, au?: string, emp?: string): Promise<Record<string, Record<string, RecPointage>>> {
  const conds = [];
  if (du) conds.push(gte(rhPointage.d, du));
  if (au) conds.push(lte(rhPointage.d, au));
  if (emp) conds.push(eq(rhPointage.emp, emp));
  const rows = await db
    .select({
      d: rhPointage.d,
      emp: rhPointage.emp,
      statut: rhPointage.statut,
      entree: rhPointage.entree,
      sortie: rhPointage.sortie,
      punches: rhPointage.punches,
      hM: rhPointage.hM,
      hsM: rhPointage.hsM,
      manuel: rhPointage.manuel,
      src: rhPointage.src,
    })
    .from(rhPointage)
    .where(conds.length ? and(...conds) : undefined);
  const out: Record<string, Record<string, RecPointage>> = {};
  for (const r of rows) (out[r.d] ??= {})[r.emp] = recDepuisLigne(r);
  return out;
}

/** Journées d'un salarié sur une plage : { date: rec }. */
export async function joursSalarie(emp: string, du: string, au: string): Promise<Record<string, RecPointage>> {
  const p = await lirePointages(du, au, emp);
  const out: Record<string, RecPointage> = {};
  for (const d in p) if (p[d][emp]) out[d] = p[d][emp];
  return out;
}

/* ─────────── audit ─────────── */

export async function audit(qui: string, action: string, role = "", ip = "") {
  try {
    await db.insert(rhAudit).values({
      qui: String(qui).slice(0, 120),
      role: String(role).slice(0, 40),
      ip: String(ip).slice(0, 60),
      action: String(action).slice(0, 1000),
    });
  } catch (e) {
    console.error("[rh] échec d'écriture du journal d'audit", e);
  }
}

export async function lireAudit(limite: number) {
  const rows = await db.select().from(rhAudit).orderBy(desc(rhAudit.id)).limit(limite);
  return rows.map((r) => ({ ts: horodatage(r.ts), qui: r.qui, role: r.role, ip: r.ip, action: r.action }));
}

/* ─────────── clôtures ─────────── */

export async function moisClos(dates: string[]): Promise<string[]> {
  const cl = new Set((await reglages()).clotures ?? []);
  return [...new Set(dates.map((d) => String(d).slice(0, 7)).filter((m) => cl.has(m)))].sort();
}
