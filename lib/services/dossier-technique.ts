import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  dtImport,
  dtImportFichier,
  dtValidation,
  fournitureNomenclature,
  modeleFiche,
  modeleVigilance,
  qcBareme,
  qcBaremePoint,
  commande,
  client,
} from "@/lib/db/schema";
import * as fo from "@/lib/domain/fournitures";
import { analyserFichier } from "@/lib/dossier-technique/detection";
import { alertesCourantes, bloquantes } from "@/lib/dossier-technique/alertes";
import { uniteNormale, type DossierExtrait, type LigneNomenclature } from "@/lib/dossier-technique/modele";
import { enregistrerFichier } from "@/lib/services/fichiers";
import { stockageConfigure } from "@/lib/services/stockage";
import { synchroniserModele } from "@/lib/services/fournitures";

/* Import des dossiers techniques — persistance et validation.
 *
 * Cycle d'un dépôt :
 *   importer()            analyse + fichiers joints → dt_import « brouillon »
 *   enregistrerCorrection() la prévisualisation éditée (corrige)
 *   validerOnglet()       nomenclature → magasin fournitures
 *                         mesures      → barème QC du modèle
 *                         vigilance    → points de vigilance du modèle
 *   (statut « partiel » puis « valide » quand tout ce qui a du contenu l'est)
 *
 * Un nouveau dépôt pour le même modèle crée la version suivante ; sa
 * validation REMPLACE la nomenclature / le barème / la vigilance du modèle,
 * l'ancienne version restant consultable dans l'historique. */

export type Auteur = { id: string; name: string; role: string };
export type Onglet = "nomenclature" | "mesures" | "vigilance";

export const TAILLE_MAX_DT = 40 * 1024 * 1024;

const MIMES: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
const mimeDe = (nom: string) => MIMES[nom.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
const TOUS_MIMES = new Set([...Object.values(MIMES), "application/octet-stream"]);
const normDesig = (s: string) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/* ═══════════ modèles connus ═══════════ */

export type ModeleConnu = { cle: string; label: string; client: string; aFiche: boolean };

/** Modèles proposés à l'import : ceux des commandes, ceux qui ont déjà une
 * nomenclature ou une fiche. */
export async function modelesConnus(): Promise<ModeleConnu[]> {
  const [cmds, nomen, fiches] = await Promise.all([
    db.select({ ref: commande.refArticle, modele: commande.modele, client: client.nom }).from(commande).leftJoin(client, eq(commande.clientId, client.id)).where(eq(commande.archived, false)),
    db.selectDistinct({ cle: fournitureNomenclature.modeleCle, label: fournitureNomenclature.modeleLabel }).from(fournitureNomenclature),
    db.select().from(modeleFiche),
  ]);
  const m = new Map<string, ModeleConnu>();
  for (const c of cmds) {
    const cle = fo.cleModele(c.ref, c.modele);
    if (cle && !m.has(cle)) m.set(cle, { cle, label: fo.libelleModele(c.ref, c.modele), client: c.client ?? "", aFiche: false });
  }
  for (const n of nomen) if (!m.has(n.cle)) m.set(n.cle, { cle: n.cle, label: n.label || n.cle, client: "", aFiche: false });
  for (const f of fiches) {
    const x = m.get(f.modeleCle) ?? { cle: f.modeleCle, label: fo.libelleModele(f.reference, f.nom), client: f.client, aFiche: true };
    x.aFiche = true;
    if (!x.client) x.client = f.client;
    m.set(f.modeleCle, x);
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

/** Clé proposée pour un dossier : le modèle existant dont la référence
 * apparaît dans le dossier, sinon la référence du dossier. */
export async function cleProposee(d: DossierExtrait): Promise<{ cle: string; label: string; existe: boolean }> {
  const ref = d.modele.reference.trim();
  const tous = await modelesConnus();
  const R = fo.cleModele(ref, "");
  const nom = fo.cleModele(d.modele.nom, "");
  const trouve =
    tous.find((m) => m.cle === R) ??
    tous.find((m) => R && (m.cle.includes(R) || R.includes(m.cle))) ??
    tous.find((m) => nom && m.cle.includes(nom));
  if (trouve) return { cle: trouve.cle, label: trouve.label, existe: true };
  return { cle: fo.cleModele(ref, d.modele.nom), label: fo.libelleModele(ref, d.modele.nom), existe: false };
}

/* ═══════════ import ═══════════ */

export async function importer(nom: string, data: Buffer, auteur: Auteur, cleForcee?: { cle: string; label: string }): Promise<{ id: number; cle: string }> {
  if (!data.length) throw new Error("Fichier vide");
  if (data.length > TAILLE_MAX_DT) throw new Error("Fichier trop volumineux (40 Mo maximum)");
  const r = await analyserFichier({ nom, data: new Uint8Array(data) });
  const d = r.dossier;
  const cible = cleForcee?.cle ? cleForcee : await cleProposee(d);
  if (!cible.cle) throw new Error("Référence du modèle introuvable dans le dossier : choisissez le modèle.");

  // valeurs par défaut des champs « magasin » : reprises de la nomenclature actuelle
  const actuelle = await db.select().from(fournitureNomenclature).where(eq(fournitureNomenclature.modeleCle, cible.cle));
  for (const l of d.nomenclature) {
    const deja = actuelle.find((a) => normDesig(a.designation) === normDesig(designation(l)) || (l.code && a.code === l.code && a.emplacement === l.emplacement));
    l.perte = deja?.cassePct ?? 0;
    l.fourniPar = deja?.origine ?? "client";
  }

  // fichiers : l'original, et chaque fichier d'une archive
  const pieces: { hash: string; nom: string; role: string; taille: number }[] = [];
  if (stockageConfigure()) {
    for (const p of r.pieces) {
      try {
        const f = await enregistrerFichier(Buffer.from(p.data), mimeDe(p.nom), { mimes: TOUS_MIMES, max: TAILLE_MAX_DT, libelle: "PDF, Excel, ZIP, patrons Lectra" });
        pieces.push({ hash: f.hash, nom: p.nom, role: p.role, taille: p.data.length });
      } catch (e) {
        d.alertes.push({ niveau: "attention", code: "piece_jointe", onglet: "general", message: `« ${p.nom} » non conservé : ${e instanceof Error ? e.message : "erreur"}.` });
      }
    }
  } else {
    d.alertes.push({ niveau: "info", code: "piece_jointe", onglet: "general", message: "Stockage des fichiers non configuré sur ce serveur : le dossier est analysé mais le fichier n'est pas joint au modèle." });
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(dtImport).where(eq(dtImport.modeleCle, cible.cle));
  const [row] = await db
    .insert(dtImport)
    .values({
      modeleCle: cible.cle,
      version: n + 1,
      format: d.format,
      analyseur: d.analyseur,
      nature: r.nature,
      nomFichier: nom,
      hash: pieces.find((p) => p.role === "source")?.hash ?? null,
      extrait: d,
      corrige: null,
      creePar: auteur.name,
    })
    .returning({ id: dtImport.id });
  if (pieces.length) await db.insert(dtImportFichier).values(pieces.map((p) => ({ importId: row.id, ...p })));
  // la fiche existe dès le premier dépôt (identité lue, non validée)
  await db
    .insert(modeleFiche)
    .values({ modeleCle: cible.cle, ...identite(d), majPar: auteur.name })
    .onConflictDoNothing();
  return { id: row.id, cle: cible.cle };
}

function identite(d: DossierExtrait) {
  const m = d.modele;
  return {
    client: m.client, reference: m.reference, nom: m.nom, saison: m.saison, famille: m.famille, sousFamille: m.sousFamille,
    description: m.description, composition: m.composition, tailles: m.tailles, tailleBase: m.tailleBase,
  };
}

/* ═══════════ lecture ═══════════ */

export type ImportDetail = {
  id: number;
  modeleCle: string;
  version: number;
  format: string;
  analyseur: string;
  nature: string;
  nomFichier: string;
  hash: string | null;
  statut: string;
  creePar: string;
  creeLe: string;
  extrait: DossierExtrait;
  /** Version de travail : corrigée si elle existe, sinon l'extraction. */
  travail: DossierExtrait;
  acquittees: string[];
  fichiers: { id: number; hash: string; nom: string; role: string; taille: number }[];
  validations: { onglet: string; par: string; role: string; le: string; nbLignes: number; resume: string }[];
};

export async function lireImport(id: number): Promise<ImportDetail | null> {
  const [r] = await db.select().from(dtImport).where(eq(dtImport.id, id));
  if (!r) return null;
  const [fichiers, validations] = await Promise.all([
    db.select().from(dtImportFichier).where(eq(dtImportFichier.importId, id)).orderBy(asc(dtImportFichier.id)),
    db.select().from(dtValidation).where(eq(dtValidation.importId, id)).orderBy(asc(dtValidation.le)),
  ]);
  const extrait = r.extrait as DossierExtrait;
  return {
    id: r.id, modeleCle: r.modeleCle, version: r.version, format: r.format, analyseur: r.analyseur, nature: r.nature,
    nomFichier: r.nomFichier, hash: r.hash, statut: r.statut, creePar: r.creePar, creeLe: r.creeLe.toISOString(),
    extrait, travail: (r.corrige as DossierExtrait | null) ?? extrait, acquittees: r.acquittees,
    fichiers: fichiers.map((f) => ({ id: f.id, hash: f.hash, nom: f.nom, role: f.role, taille: f.taille })),
    validations: validations.map((v) => ({ onglet: v.onglet, par: v.par, role: v.role, le: v.le.toISOString(), nbLignes: v.nbLignes, resume: v.resume })),
  };
}

export type FicheModele = {
  cle: string;
  label: string;
  fiche: typeof modeleFiche.$inferSelect | null;
  imports: { id: number; version: number; format: string; nomFichier: string; statut: string; creePar: string; creeLe: string; validations: ImportDetail["validations"] }[];
  nomenclature: (typeof fournitureNomenclature.$inferSelect)[];
  bareme: { id: number; nom: string; tailles: string[]; tailleBase: string; dtImportId: number | null; points: (typeof qcBaremePoint.$inferSelect)[] } | null;
  vigilance: (typeof modeleVigilance.$inferSelect)[];
  commandes: { id: number; of: string; client: string; qte: number }[];
};

export async function ficheModele(cle: string): Promise<FicheModele> {
  const [fiche] = await db.select().from(modeleFiche).where(eq(modeleFiche.modeleCle, cle));
  const [imports, nomenclature, baremes, vigilance, cmds] = await Promise.all([
    db.select().from(dtImport).where(eq(dtImport.modeleCle, cle)).orderBy(desc(dtImport.version)),
    db.select().from(fournitureNomenclature).where(eq(fournitureNomenclature.modeleCle, cle)).orderBy(asc(fournitureNomenclature.ordre)),
    db.select().from(qcBareme).where(eq(qcBareme.modeleCle, cle)),
    db.select().from(modeleVigilance).where(and(eq(modeleVigilance.modeleCle, cle), eq(modeleVigilance.actif, true))).orderBy(asc(modeleVigilance.ordre)),
    db.select({ id: commande.id, of: commande.ofNumber, ref: commande.refArticle, modele: commande.modele, client: client.nom, qte: commande.qte }).from(commande).leftJoin(client, eq(commande.clientId, client.id)).where(eq(commande.archived, false)),
  ]);
  const validations = imports.length
    ? await db.select().from(dtValidation).where(sql`${dtValidation.importId} in (${sql.join(imports.map((i) => sql`${i.id}`), sql`, `)})`).orderBy(asc(dtValidation.le))
    : [];
  const b = baremes[0];
  const points = b ? await db.select().from(qcBaremePoint).where(eq(qcBaremePoint.baremeId, b.id)).orderBy(asc(qcBaremePoint.ordre)) : [];
  const label = fiche ? fo.libelleModele(fiche.reference, fiche.nom) : nomenclature[0]?.modeleLabel || cle;
  return {
    cle,
    label,
    fiche: fiche ?? null,
    imports: imports.map((i) => ({
      id: i.id, version: i.version, format: i.format, nomFichier: i.nomFichier, statut: i.statut, creePar: i.creePar, creeLe: i.creeLe.toISOString(),
      validations: validations.filter((v) => v.importId === i.id).map((v) => ({ onglet: v.onglet, par: v.par, role: v.role, le: v.le.toISOString(), nbLignes: v.nbLignes, resume: v.resume })),
    })),
    nomenclature,
    bareme: b ? { id: b.id, nom: b.nom, tailles: b.tailles, tailleBase: b.tailleBase, dtImportId: b.dtImportId, points } : null,
    vigilance,
    commandes: cmds.filter((c) => fo.cleModele(c.ref, c.modele) === cle).map((c) => ({ id: c.id, of: c.of, client: c.client ?? "", qte: Number(c.qte) || 0 })),
  };
}

/* ═══════════ édition de la prévisualisation ═══════════ */

async function brouillon(id: number) {
  const [r] = await db.select().from(dtImport).where(eq(dtImport.id, id));
  if (!r) throw new Error("Import introuvable");
  if (r.statut === "abandonne") throw new Error("Import abandonné");
  return r;
}

export async function enregistrerCorrection(id: number, corrige: DossierExtrait) {
  const r = await brouillon(id);
  const deja = await db.select({ onglet: dtValidation.onglet }).from(dtValidation).where(eq(dtValidation.importId, id));
  // un onglet validé est figé : on garde sa version validée
  const avant = (r.corrige as DossierExtrait | null) ?? (r.extrait as DossierExtrait);
  const fige = new Set(deja.map((v) => v.onglet));
  const out: DossierExtrait = {
    ...corrige,
    nomenclature: fige.has("nomenclature") ? avant.nomenclature : corrige.nomenclature,
    mesures: fige.has("mesures") ? avant.mesures : corrige.mesures,
    taillesMesures: fige.has("mesures") ? avant.taillesMesures : corrige.taillesMesures,
    vigilance: fige.has("vigilance") ? avant.vigilance : corrige.vigilance,
    alertes: (r.extrait as DossierExtrait).alertes,
  };
  await db.update(dtImport).set({ corrige: out, majLe: new Date() }).where(eq(dtImport.id, id));
}

export async function acquitter(id: number, cles: string[]) {
  await brouillon(id);
  await db.update(dtImport).set({ acquittees: [...new Set(cles)], majLe: new Date() }).where(eq(dtImport.id, id));
}

export async function abandonner(id: number) {
  const r = await brouillon(id);
  const deja = await db.select({ id: dtValidation.id }).from(dtValidation).where(eq(dtValidation.importId, id));
  if (deja.length) throw new Error("Un onglet est déjà validé : l'import ne peut plus être abandonné");
  await db.update(dtImport).set({ statut: "abandonne", majLe: new Date() }).where(eq(dtImport.id, r.id));
}

/** Rattache le dépôt à un autre modèle (avant toute validation). */
export async function changerModele(id: number, cle: string) {
  await brouillon(id);
  const deja = await db.select({ id: dtValidation.id }).from(dtValidation).where(eq(dtValidation.importId, id));
  if (deja.length) throw new Error("Un onglet est déjà validé : le modèle ne peut plus changer");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(dtImport).where(eq(dtImport.modeleCle, cle));
  await db.update(dtImport).set({ modeleCle: cle, version: n + 1 }).where(eq(dtImport.id, id));
}

/* ═══════════ validation ═══════════ */

export function designation(l: LigneNomenclature): string {
  const base = l.composant || l.code;
  return l.emplacement ? `${base} — ${l.emplacement}` : base;
}

/** Consommation à enregistrer : générale si identique pour toutes les tailles ;
 * sinon par taille (la générale = la plus forte, par sécurité ; 0 pour un
 * composant qui ne concerne que certaines tailles). */
export function consommation(l: LigneNomenclature): { qteParPiece: number; qteParTaille: Record<string, number> | null } {
  const pt = l.qteParTaille && Object.keys(l.qteParTaille).length ? l.qteParTaille : null;
  if (!pt) return { qteParPiece: l.qteParPiece ?? 0, qteParTaille: null };
  const v = Object.values(pt);
  if (v.every((x) => x === v[0]) && !l.commentaires.some((c) => /^Selon la taille/i.test(c))) return { qteParPiece: v[0], qteParTaille: null };
  const selon = l.commentaires.some((c) => /^Selon la taille/i.test(c));
  return { qteParPiece: selon ? 0 : l.qteParPiece ?? Math.max(...v), qteParTaille: pt };
}

function commentaire(l: LigneNomenclature): string {
  const rep = l.repartition.length ? `Répartition : ${l.repartition.map((r) => `${r.libelle} ×${r.qte}`).join(", ")}` : "";
  const dims = l.dimensionParTaille && Object.keys(l.dimensionParTaille).length ? `Dimensions : ${Object.entries(l.dimensionParTaille).map(([t, v]) => `${t} ${v}`).join(", ")}` : "";
  return [...l.commentaires, rep, dims].filter(Boolean).join(" ; ");
}

export async function validerOnglet(id: number, onglet: Onglet, auteur: Auteur): Promise<{ resume: string; synchronisees: number }> {
  const r = await brouillon(id);
  const extrait = r.extrait as DossierExtrait;
  const d = (r.corrige as DossierExtrait | null) ?? extrait;
  const deja = await db.select().from(dtValidation).where(and(eq(dtValidation.importId, id), eq(dtValidation.onglet, onglet)));
  if (deja.length) throw new Error("Onglet déjà validé");
  const bl = bloquantes(d, extrait, onglet, r.acquittees);
  if (bl.length) throw new Error(`${bl.length} alerte(s) bloquante(s) à traiter : ${bl.slice(0, 3).map((a) => a.message).join(" · ")}`);
  const cle = r.modeleCle;
  const label = fo.libelleModele(d.modele.reference, d.modele.nom);
  let resume = "";
  let nb = 0;
  let synchronisees = 0;

  await db.transaction(async (tx) => {
    await tx
      .insert(modeleFiche)
      .values({ modeleCle: cle, ...identite(d), majPar: auteur.name })
      .onConflictDoUpdate({ target: modeleFiche.modeleCle, set: { ...identite(d), majPar: auteur.name, majLe: new Date() } });

    if (onglet === "nomenclature") {
      const lignes = d.nomenclature.filter((l) => !l.exclue);
      if (!lignes.length) throw new Error("Aucune ligne à valider");
      const existantes = await tx.select().from(fournitureNomenclature).where(eq(fournitureNomenclature.modeleCle, cle));
      const prises = new Set<number>();
      let ajout = 0, maj = 0;
      for (const [i, l] of lignes.entries()) {
        const des = designation(l);
        const c = consommation(l);
        const valeurs = {
          modeleCle: cle, modeleLabel: label, designation: des, qteParPiece: c.qteParPiece, qteParTaille: c.qteParTaille,
          unite: uniteNormale(l.unite) || "pcs", cassePct: Math.max(0, l.perte ?? 0), origine: fo.origineFourniture(l.fourniPar ?? "client"),
          fournisseur: l.fournisseur, ordre: i, code: l.code, reference: l.reference, couleur: l.couleur, laize: l.laize,
          partie: l.partie, emplacement: l.emplacement, commentaire: commentaire(l), dtImportId: id,
        };
        const e = existantes.find((x) => !prises.has(x.id) && (normDesig(x.designation) === normDesig(des) || (!!l.code && x.code === l.code && x.emplacement === l.emplacement)));
        if (e) {
          prises.add(e.id);
          await tx.update(fournitureNomenclature).set(valeurs).where(eq(fournitureNomenclature.id, e.id));
          maj++;
        } else {
          await tx.insert(fournitureNomenclature).values(valeurs);
          ajout++;
        }
      }
      const retirees = existantes.filter((x) => !prises.has(x.id));
      for (const x of retirees) await tx.delete(fournitureNomenclature).where(eq(fournitureNomenclature.id, x.id));
      nb = lignes.length;
      resume = `${nb} ligne(s) : ${ajout} ajoutée(s), ${maj} mise(s) à jour, ${retirees.length} retirée(s)`;
    }

    if (onglet === "mesures") {
      const points = d.mesures.filter((m) => !m.exclue && !m.informatif);
      if (!points.length) throw new Error("Aucun point de mesure à valider");
      const tailles = d.taillesMesures;
      const [b] = await tx.select().from(qcBareme).where(eq(qcBareme.modeleCle, cle));
      const entete = {
        nom: `${label} — dossier v${r.version}`, client: d.modele.client, refs: [d.modele.reference, d.modele.nom].filter(Boolean),
        tailles, modeleCle: cle, dtImportId: id, tailleBase: d.tailleBaseMesures || d.modele.tailleBase,
      };
      let baremeId: number;
      if (b) {
        await tx.update(qcBareme).set(entete).where(eq(qcBareme.id, b.id));
        await tx.delete(qcBaremePoint).where(eq(qcBaremePoint.baremeId, b.id));
        baremeId = b.id;
      } else {
        const [n] = await tx.insert(qcBareme).values(entete).returning({ id: qcBareme.id });
        baremeId = n.id;
      }
      await tx.insert(qcBaremePoint).values(
        points.map((p, i) => ({
          baremeId, ordre: i, code: [p.code2, p.code].filter(Boolean).join(" "),
          label: [p.code || p.code2, p.libelle].filter(Boolean).join(" · "),
          tolerance: p.tolPlus, tolMoins: p.tolMoins !== p.tolPlus ? p.tolMoins : null,
          valeurs: Object.fromEntries(Object.entries(p.valeurs).filter(([t]) => tailles.includes(t))),
        })),
      );
      nb = points.length;
      resume = `${nb} point(s) × ${tailles.length} taille(s) (${tailles.join(", ")})${b ? " — barème remplacé" : " — barème créé"}`;
    }

    if (onglet === "vigilance") {
      const pts = d.vigilance.filter((v) => !v.exclue);
      await tx.update(modeleVigilance).set({ actif: false }).where(eq(modeleVigilance.modeleCle, cle));
      if (pts.length) {
        await tx.insert(modeleVigilance).values(
          pts.map((v, i) => ({
            modeleCle: cle, categorie: v.categorie, texte: v.texte, auteur: v.auteur, date: v.date, mesure: v.mesure ?? null,
            page: v.origine.page ?? null, dtImportId: id, ordre: i,
          })),
        );
      }
      nb = pts.length;
      resume = `${nb} point(s) de vigilance`;
    }

    await tx.insert(dtValidation).values({ importId: id, onglet, par: auteur.name, parId: auteur.id, role: auteur.role, nbLignes: nb, resume });
    const faits = new Set([...(await tx.select({ o: dtValidation.onglet }).from(dtValidation).where(eq(dtValidation.importId, id))).map((x) => x.o)]);
    const requis: Onglet[] = [];
    if (d.nomenclature.some((l) => !l.exclue)) requis.push("nomenclature");
    if (d.mesures.some((m) => !m.exclue && !m.informatif)) requis.push("mesures");
    if (d.vigilance.some((v) => !v.exclue)) requis.push("vigilance");
    const complet = requis.every((o) => faits.has(o));
    await tx.update(dtImport).set({ statut: complet ? "valide" : "partiel", majLe: new Date() }).where(eq(dtImport.id, id));
    await tx.update(modeleFiche).set({ importCourantId: id }).where(eq(modeleFiche.modeleCle, cle));
  });

  if (onglet === "nomenclature") {
    synchronisees = await synchroniserModele(cle, auteur);
    // tailles des commandes inconnues de la nomenclature : leur besoin prendra la conso générale
    const parTaille = d.nomenclature.filter((l) => !l.exclue && consommation(l).qteParTaille);
    if (parTaille.length) {
      const cmds = await db.select({ ref: commande.refArticle, modele: commande.modele, tailles: commande.tailles }).from(commande).where(eq(commande.archived, false));
      const tc = new Set(cmds.filter((c) => fo.cleModele(c.ref, c.modele) === cle).flatMap((c) => (c.tailles ?? []).filter((t) => t.qte > 0).map((t) => t.taille)));
      const connues = new Set(parTaille.flatMap((l) => Object.keys(l.qteParTaille ?? {})));
      const absentes = [...tc].filter((t) => !connues.has(t));
      if (absentes.length) resume += ` — attention : tailles des commandes absentes de la nomenclature (${absentes.join(", ")}), conso générale appliquée`;
    }
  }
  return { resume, synchronisees };
}

/** Alertes de la version de travail (pour l'écran). */
export function alertesDe(i: ImportDetail) {
  return alertesCourantes(i.travail, i.extrait);
}
