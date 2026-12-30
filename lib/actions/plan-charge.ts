"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { client, commande, faconnier } from "@/lib/db/schema";
import { assertModule, userRole } from "@/lib/auth/server";
import { revaliderCarnet } from "@/lib/revalidation";
import { journaliser } from "@/lib/services/activite";
import { journaliserFiche } from "@/lib/services/journal-fiche";
import { updateCommande } from "@/lib/services/commandes";
import { enregistrerReglagesPlanCharge, majCapaciteFaconnier } from "@/lib/services/plan-charge-reglages";
import { lireDate, nomCommande } from "@/lib/domain/plan-charge";

/** Pages d'où ces actions s'utilisent : le rôle doit avoir au moins un de ces modules. */
const MODULES = ["planfacon", "planning", "commandes"] as const;

export type Result = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : "Erreur" });

function revalider() {
  revalidatePath("/planfacon");
  revalidatePath("/alertes");
  revalidatePath("/facon");
  revaliderCarnet();
}

/** Confie une commande sans atelier au façonnier choisi (validation de la
 * proposition, ou autre choix du bureau). Refuse si la commande a déjà un
 * atelier : on ne déplace pas un travail en cours depuis cet écran. */
export async function affecterAtelier(commandeId: number, faconnierId: number): Promise<Result> {
  try {
    const user = await assertModule(...MODULES);
    const [c] = await db.select().from(commande).where(eq(commande.id, commandeId));
    if (!c) return { ok: false, error: "Commande introuvable" };
    if (c.faconnierId != null || c.chaineId != null) return { ok: false, error: "Cette commande a déjà un atelier : changez-le depuis l'écran Commandes." };
    const [f] = await db.select({ id: faconnier.id, nom: faconnier.nom }).from(faconnier).where(eq(faconnier.id, faconnierId));
    if (!f) return { ok: false, error: "Façonnier introuvable" };

    await updateCommande(commandeId, { faconnierId: f.id }, { id: user.id, name: user.name });
    const [cl] = c.clientId != null ? await db.select({ nom: client.nom }).from(client).where(eq(client.id, c.clientId)) : [];
    const libelle = nomCommande({ modele: c.modele, client: cl?.nom ?? "" });
    await db.transaction((tx) =>
      journaliserFiche(tx, commandeId, { id: user.id, name: user.name, role: userRole(user) }, "lancement", "Atelier affecté (plan de charge)", { avant: "", apres: f.nom }),
    );
    await journaliser("modification", "Plan de charge", `${libelle} confiée à ${f.nom}`);
    revalider();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Réglages du calcul : délai, capacités par défaut et interne, samedi, jours fériés, seuils d'alerte. */
export async function enregistrerReglages(v: {
  delaiSemaines: string;
  capaciteDefaut: string;
  capaciteInterne: string;
  samedi: boolean;
  feries: string;
  joursSansAvancement: string;
  joursTissuDormant: string;
}): Promise<Result> {
  try {
    await assertModule(...MODULES);
    const dates = v.feries.split(/[\s,;]+/).filter(Boolean);
    const illisibles = dates.filter((d) => !lireDate(d));
    if (illisibles.length) return { ok: false, error: `Date(s) illisible(s) : ${illisibles.slice(0, 3).join(", ")} — écrire JJ/MM/AAAA` };
    const r = await enregistrerReglagesPlanCharge({
      delaiSemaines: Number(v.delaiSemaines),
      capaciteDefaut: Number(v.capaciteDefaut),
      capaciteInterne: Number(v.capaciteInterne),
      samedi: v.samedi,
      feries: dates.map(lireDate),
      joursSansAvancement: Number(v.joursSansAvancement),
      joursTissuDormant: Number(v.joursTissuDormant),
    });
    await journaliser(
      "modification",
      "Plan de charge",
      `Réglages : ${r.delaiSemaines} sem. après tissu, ${r.capaciteDefaut} pcs/j par façonnier, ${r.capaciteInterne} pcs/j interne, ${r.feries.length} jour(s) férié(s)${r.samedi ? ", samedi travaillé" : ""}`,
    );
    revalider();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Capacité journalière d'un façonnier. Vide = valeur par défaut ; 0 = jamais proposé. */
export async function majCapacite(faconnierId: number, valeur: string): Promise<Result> {
  try {
    await assertModule(...MODULES, "facon");
    const t = valeur.trim();
    const n = t === "" ? null : Number(t.replace(",", "."));
    if (n != null && (!Number.isFinite(n) || n < 0)) return { ok: false, error: "Un nombre de pièces par jour (0 ou plus)" };
    await majCapaciteFaconnier(faconnierId, n);
    const [f] = await db.select({ nom: faconnier.nom }).from(faconnier).where(eq(faconnier.id, faconnierId));
    await journaliser("modification", "Façonniers", `Capacité ${f?.nom ?? faconnierId} : ${n == null ? "par défaut" : `${n} pcs/j`}`);
    revalider();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
