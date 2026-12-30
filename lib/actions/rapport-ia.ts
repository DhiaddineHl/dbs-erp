"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin, assertModule } from "@/lib/auth/server";
import { activerRapportHebdo, genererRapport, type ResultatRapport } from "@/lib/services/rapport-ia";
import { decaler, lundiDe } from "@/lib/domain/rapport-usage";

/** « Générer maintenant » : rapport de la semaine écoulée, ou de la semaine
 * en cours (jusqu'à aujourd'hui). Réservé à l'administrateur : un rapport est
 * un appel payant à l'IA. */
export async function genererRapportMaintenant(semaine: "precedente" | "en_cours"): Promise<ResultatRapport> {
  try {
    await assertModule("alertes");
    await assertAdmin();
    const lundi = lundiDe(new Date());
    const r = await genererRapport(semaine === "en_cours" ? lundi : decaler(lundi, -7), true);
    if (r.ok) revalidatePath("/alertes");
    return r;
  } catch (e) {
    return { ok: false, raison: "erreur", detail: e instanceof Error ? e.message : "erreur" };
  }
}

export async function activerRapport(actif: boolean) {
  try {
    await assertModule("alertes");
    await assertAdmin();
    await activerRapportHebdo(actif);
    revalidatePath("/alertes");
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Erreur" };
  }
}
