import "server-only";
import { gzipSync } from "node:zlib";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rhSauvegarde } from "@/lib/db/schema";
import { listerEmployes } from "./employes";
import { horodatage } from "./outils";
import { lireMetas, lirePointages, CLES_CLIENT, CLES_SERVEUR } from "./store";

/* Sauvegardes RH : un instantané complet (fiches + pointages + blocs), au
 * format de restauration de PilotRH, compressé, gardé en base. La base
 * PostgreSQL a par ailleurs ses propres sauvegardes chez l'hébergeur ; celles-ci
 * permettent de revenir en arrière sur le seul module RH, et de télécharger un
 * fichier lisible par l'écran « Restaurer un fichier ». */

const GARDER = Number(process.env.PILOTRH_BACKUP_KEEP || 30);
const INTERVALLE_H = Number(process.env.PILOTRH_BACKUP_HOURS || 24);

export async function instantane() {
  const [employees, meta, pointages] = await Promise.all([listerEmployes(), lireMetas([...CLES_CLIENT, ...CLES_SERVEUR]), lirePointages()]);
  return { employees, ...meta, pointages, _export: { date: horodatage(), source: "PilotPro RH" } };
}

const nomDe = (id: number, ts: Date, motif: string) => {
  const h = horodatage(ts).replace(/[-:]/g, "").replace("T", "_");
  return `pilotpro_rh_${h}_${motif}_${id}.json.gz`;
};

export async function faireSauvegarde(motif = "auto") {
  const s = await instantane();
  let n = 0;
  for (const d in s.pointages) n += Object.keys(s.pointages[d]).length;
  const brut = gzipSync(Buffer.from(JSON.stringify(s)));
  const [r] = await db.insert(rhSauvegarde).values({ motif, taille: brut.length, pointages: n, contenu: brut }).returning({ id: rhSauvegarde.id, ts: rhSauvegarde.ts });
  const vieux = await db.select({ id: rhSauvegarde.id }).from(rhSauvegarde).orderBy(desc(rhSauvegarde.id)).offset(GARDER);
  if (vieux.length) await db.delete(rhSauvegarde).where(inArray(rhSauvegarde.id, vieux.map((v) => v.id)));
  return { fichier: nomDe(r.id, r.ts, motif), taille: brut.length, ts: horodatage(r.ts), id: r.id };
}

export async function listerSauvegardes() {
  const rows = await db.select({ id: rhSauvegarde.id, ts: rhSauvegarde.ts, motif: rhSauvegarde.motif, taille: rhSauvegarde.taille, pointages: rhSauvegarde.pointages }).from(rhSauvegarde).orderBy(desc(rhSauvegarde.id));
  return rows.map((r) => ({ id: r.id, fichier: nomDe(r.id, r.ts, r.motif), taille: r.taille, date: horodatage(r.ts), pointages: r.pointages, url: `/rh/api/backup/${r.id}` }));
}

export async function lireSauvegarde(id: number) {
  const [r] = await db.select().from(rhSauvegarde).where(eq(rhSauvegarde.id, id));
  return r ? { fichier: nomDe(r.id, r.ts, r.motif), contenu: r.contenu } : null;
}

let enCours = false;
/** Sauvegarde automatique : au plus une toutes les 24 h, déclenchée par
 * l'ouverture du module (pas de minuterie en tâche de fond à entretenir). */
export async function sauvegardeAuto() {
  if (enCours) return;
  enCours = true;
  try {
    const [r] = await db.select({ age: sql<number>`extract(epoch from now() - max(${rhSauvegarde.ts}))` }).from(rhSauvegarde);
    if (r?.age !== null && r?.age !== undefined && Number(r.age) < INTERVALLE_H * 3600) return;
    await faireSauvegarde("auto");
  } finally {
    enCours = false;
  }
}
