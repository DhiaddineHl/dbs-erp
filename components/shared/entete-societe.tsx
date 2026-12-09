import { getSociete } from "@/lib/services/societe";
import { ligneSociete, SOCIETE_NOM_MAJ } from "@/lib/societe";

/* Nom de la société + adresse / MF (saisis dans Paramètres › Société),
 * en tête des documents imprimés. */
export async function EnteteSociete() {
  const s = await getSociete();
  const ligne = ligneSociete(s);
  return (
    <>
      <div className="text-xl font-extrabold tracking-tight">{SOCIETE_NOM_MAJ}</div>
      {ligne && <div className="text-[10px] text-neutral-500">{ligne}</div>}
    </>
  );
}
