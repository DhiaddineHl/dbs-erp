import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { personnel, rhPointage } from "@/lib/db/schema";
import { libelleStatut, moteur } from "./moteur";
import { recDepuisLigne, reglages } from "./store";

/* Le pointage vu depuis la production.
 *
 * C'est le pont entre le module RH et la GPAO : pour une date, qui est
 * présente, absente, en congé, en retard — calculé par le MÊME moteur que la
 * paie (retard après tolérance, jour férié, séance unique…). La GPAO s'en sert
 * pour afficher la présence à côté de chaque ouvrière de la journée et pour
 * marquer ABS d'un clic celles que la pointeuse n'a pas vues. */

export type Presence = {
  /** present | late | absent | leave | mission | autorisation | ferie | repos | … */
  statut: string;
  libelle: string;
  entree: string;
  sortie: string;
  /** minutes de retard (après tolérance), 0 sinon */
  retard: number;
  /** la journée n'est pas une présence : à compter absente en chaîne */
  absente: boolean;
  /** journée corrigée à la main dans le module RH */
  manuel: boolean;
};

const ABSENTES = new Set(["absent", "leave", "mission", "autorisation"]);

/** Présences d'une date, par identifiant du registre (`personnel.id`). Les
 * personnes sans pointage ce jour-là n'apparaissent pas. */
export async function presencesDuJour(date: string, personnelIds?: number[]): Promise<Record<number, Presence>> {
  const conds = [isNotNull(personnel.rhId)];
  if (personnelIds?.length) conds.push(inArray(personnel.id, personnelIds));
  const fiches = await db.select({ id: personnel.id, rhId: personnel.rhId, rh: personnel.rh }).from(personnel).where(and(...conds));
  if (!fiches.length) return {};
  const parRh = new Map(fiches.map((f) => [f.rhId as string, f]));
  const rows = await db
    .select()
    .from(rhPointage)
    .where(and(eq(rhPointage.d, date), inArray(rhPointage.emp, [...parRh.keys()])));
  if (!rows.length) return {};
  const m = moteur(await reglages());
  const out: Record<number, Presence> = {};
  for (const r of rows) {
    const f = parRh.get(r.emp);
    if (!f) continue;
    const rec = recDepuisLigne(r);
    const x = m.metrics(rec, date);
    const sexe = String((f.rh as Record<string, unknown>)?.sexe ?? "F");
    const badges = rec.punches ?? [];
    out[f.id] = {
      statut: x.statut,
      libelle: libelleStatut(x.statut, sexe),
      entree: rec.entree || badges[0] || "",
      sortie: rec.sortie || (badges.length > 1 ? badges[badges.length - 1] : ""),
      retard: x.late ? Math.round(x.retard ?? 0) : 0,
      absente: ABSENTES.has(x.statut),
      manuel: !!rec.manuel,
    };
  }
  return out;
}
