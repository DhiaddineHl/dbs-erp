import "server-only";
import { getSetting, setSetting } from "@/lib/services/permissions";
import { CLE_REGLAGES, normaliserReglages, REGLAGES_DEFAUT, type ReglagesPlanCharge } from "@/lib/domain/plan-charge";

/* Réglages du plan de charge (délai, capacités, jours fériés), gardés dans
 * `app_setting` : aucune colonne ajoutée, aucune migration. Fichier à part
 * pour que le service des commandes puisse les lire sans dépendre du plan. */

export async function getReglagesPlanCharge(): Promise<ReglagesPlanCharge> {
  return normaliserReglages(await getSetting<unknown>(CLE_REGLAGES, REGLAGES_DEFAUT));
}

export async function enregistrerReglagesPlanCharge(patch: Partial<ReglagesPlanCharge>): Promise<ReglagesPlanCharge> {
  const actuels = await getReglagesPlanCharge();
  const suivants = normaliserReglages({ ...actuels, ...patch, capacites: { ...actuels.capacites, ...(patch.capacites ?? {}) } });
  await setSetting(CLE_REGLAGES, suivants);
  return suivants;
}

/** Capacité d'un façonnier telle qu'elle s'affiche sur sa fiche ("" = valeur par défaut). */
export async function capacitesFaconniers(): Promise<Record<string, number>> {
  return (await getReglagesPlanCharge()).capacites;
}

/** Écrit (ou efface, avec null) la capacité d'un façonnier. */
export async function majCapaciteFaconnier(id: number, capacite: number | null) {
  const actuels = await getReglagesPlanCharge();
  const capacites = { ...actuels.capacites };
  if (capacite == null) delete capacites[String(id)];
  else capacites[String(id)] = Math.max(0, Math.round(capacite));
  await setSetting(CLE_REGLAGES, normaliserReglages({ ...actuels, capacites }));
}
