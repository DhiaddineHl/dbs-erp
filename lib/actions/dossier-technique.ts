"use server";

import { revalidatePath } from "next/cache";
import { assertModule, userRole } from "@/lib/auth/server";
import * as fx from "@/lib/domain/feux";
import { journaliser } from "@/lib/services/activite";
import { getRoleModules } from "@/lib/services/permissions";
import * as svc from "@/lib/services/dossier-technique";
import type { DossierExtrait } from "@/lib/dossier-technique/modele";
import { droitsDt } from "@/lib/dossier-technique/droits";

export type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const fail = (e: unknown): Result<never> => ({ ok: false, error: e instanceof Error ? e.message : "Erreur" });

async function auteur() {
  const user = await assertModule("modeles");
  const role = userRole(user);
  const droits = droitsDt(role, await getRoleModules(role));
  return { a: { id: user.id, name: user.name, role }, droits };
}

function revalider(cle?: string) {
  revalidatePath("/modeles");
  if (cle) revalidatePath(`/modeles/${encodeURIComponent(cle)}`);
  for (const p of ["/magfour/nomenclature", "/magfour", "/qc", "/dt"]) revalidatePath(p);
}

export async function enregistrerCorrection(id: number, corrige: DossierExtrait): Promise<Result> {
  try {
    const { droits } = await auteur();
    if (!droits.importer) throw new Error("Droit insuffisant");
    await svc.enregistrerCorrection(id, corrige);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function acquitterAlertes(id: number, cles: string[]): Promise<Result> {
  try {
    const { droits } = await auteur();
    if (!droits.importer) throw new Error("Droit insuffisant");
    await svc.acquitter(id, cles);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function validerOnglet(id: number, onglet: svc.Onglet): Promise<Result<{ resume: string; synchronisees: number }>> {
  try {
    const { a, droits } = await auteur();
    const peut = onglet === "nomenclature" ? droits.nomenclature : onglet === "mesures" ? droits.mesures : droits.vigilance;
    if (!peut) {
      const qui = onglet === "nomenclature" ? fx.RESPONSABLE_DOMAINE.four : onglet === "mesures" ? "le contrôle qualité" : "la direction technique / le bureau modélisme";
      throw new Error(`Validation réservée à ${qui}`);
    }
    const r = await svc.validerOnglet(id, onglet, a);
    const imp = await svc.lireImport(id);
    await journaliser("modification", `Dossier technique ${imp?.modeleCle ?? ""} v${imp?.version ?? ""}`, `Onglet ${onglet} validé : ${r.resume}`);
    revalider(imp?.modeleCle);
    return { ok: true, data: r };
  } catch (e) {
    return fail(e);
  }
}

export async function abandonnerImport(id: number): Promise<Result> {
  try {
    const { droits } = await auteur();
    if (!droits.importer) throw new Error("Droit insuffisant");
    const imp = await svc.lireImport(id);
    await svc.abandonner(id);
    await journaliser("suppression", `Dossier technique ${imp?.modeleCle ?? ""} v${imp?.version ?? ""}`, "Import abandonné");
    revalider(imp?.modeleCle);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function changerModeleImport(id: number, cle: string): Promise<Result> {
  try {
    const { droits } = await auteur();
    if (!droits.importer) throw new Error("Droit insuffisant");
    await svc.changerModele(id, cle);
    revalider(cle);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
