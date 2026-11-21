import { exigerModule, userRole } from "@/lib/auth/server";
import { listOuvrieres, listPersonnel, nomsSaisis } from "@/lib/services/atelier";
import { getChaines } from "@/lib/services/gpao";
import { PersonnelClient } from "./personnel-client";
import { presencesDuJour } from "@/lib/rh/presences";
import { aujourdhui } from "@/lib/rh/outils";

const ATELIER = ["admin", "resp", "chef"];

export default async function PersonnelPage() {
  const user = await exigerModule("personnel");
  const role = userRole(user);
  const [personnes, ouvrieres, saisies, chaines, presences] = await Promise.all([
    listPersonnel(),
    listOuvrieres(),
    nomsSaisis(),
    getChaines(),
    // pointage du jour (module RH) : présente, absente, congé, retard
    presencesDuJour(aujourdhui()).catch(() => ({})),
  ]);

  return (
    <PersonnelClient
      personnes={personnes}
      ouvrieres={ouvrieres}
      saisies={saisies}
      chaines={chaines.map((c) => ({ id: c.id, nom: c.nom, effectif: c.ouvrieres.length }))}
      peutSaisir={ATELIER.includes(role)}
      presences={Object.fromEntries(
        Object.entries(presences).map(([id, p]) => [id, { libelle: p.libelle, statut: p.statut, entree: p.entree, retard: p.retard }]),
      )}
    />
  );
}
