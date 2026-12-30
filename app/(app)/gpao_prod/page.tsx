import { exigerModule } from "@/lib/auth/server";
import GpaoApp from "./gpao-app";
import type { GpaoState, Journee } from "./store";
import { getChaines, getJournees, getModeles, listCommandesInternes } from "@/lib/services/gpao";
import { listClients } from "@/lib/services/commandes";
import { listOperations, listPersonnel } from "@/lib/services/atelier";
import { listFusions } from "@/lib/services/identite-ouvrieres";
import { getSetting } from "@/lib/services/permissions";
import { carnetParModele, suiviPaquetsActif } from "@/lib/services/paquets";
import { estDisponible } from "@/lib/domain/atelier";
import { TAILLE_PAQUET_DEFAUT } from "@/lib/domain/paquets-heure";
import { SEUIL_ALERTE_DEFAUT, TV_ROTATION_DEFAUT } from "./store";
import { reglagesAlertesGpao } from "@/lib/services/alertes-gpao";
import { ANNONCE_DEFAUT, CLE_ANNONCE, normaliserAnnonce } from "@/lib/domain/annonce-vocale";

/* Shared GPAO state lives in Postgres now — load it server-side so every user
 * sees the same journées, chaînes and modèles. */
export default async function GpaoProdPage() {
  await exigerModule("gpao_prod");
  const [modeles, chaines, journees, clients, personnes, operations, seuilAlerte, tvRotSec, commandesInternes, fusions, suiviPaquets, taillePaquet, carnets, alertesAtelier, annonce] =
    await Promise.all([
      getModeles(),
      getChaines(),
      getJournees(),
      listClients(),
      listPersonnel(),
      listOperations(),
      getSetting<number>("gpao.seuilAlerte", SEUIL_ALERTE_DEFAUT),
      getSetting<number>("gpao.tvRotSec", TV_ROTATION_DEFAUT),
      listCommandesInternes(),
      listFusions(),
      suiviPaquetsActif(),
      getSetting<number>("gpao.taillePaquet", TAILLE_PAQUET_DEFAUT),
      // Les vrais paquets, pour que le scan d'une étiquette donne le numéro.
      carnetParModele(),
      // Seuils des alertes d'équilibrage (écart d'un poste, indice minimum).
      reglagesAlertesGpao(),
      getSetting<unknown>(CLE_ANNONCE, ANNONCE_DEFAUT),
    ]);

  const state: GpaoState = {
    modeles,
    chaines: chaines.map((c) => ({
      id: c.id,
      nom: c.nom,
      chef: c.chef,
      effectif: c.effectif,
      ouvrieres: c.ouvrieres.map((o) => ({
        id: o.id,
        nom: o.nom,
        poste: o.poste,
        sam: o.sam,
        personnelId: o.personnelId,
      })),
    })),
    journees: journees.map((j): Journee => ({ ...j, objManuel: j.objManuel ?? undefined })),
    /* Le registre sert à proposer les noms connus et à rattacher une ouvrière
     * du jour à sa fiche — c'est ce rattachement qui tient l'historique.
     * TOUTES les fiches comptent pour reconnaître une personne (sinon une
     * ouvrière sortie verrait son passé éclaté) ; une personne sortie n'est
     * simplement plus proposée à la saisie. */
    personnes: personnes.map((p) => ({ id: p.id, matricule: p.matricule, nom: p.nom, fonction: p.fonction, sortie: !estDisponible(p.statut) })),
    fusions,
    /* Le catalogue propose le libellé et pré-remplit son temps standard. */
    operations: operations
      .filter((o) => !o.archive)
      .map((o) => ({ id: o.id, nom: o.nom, sam: o.sam })),
    reglages: {
      seuilAlerte,
      tvRotSec,
      suiviPaquets,
      taillePaquet,
      ecartPoste: alertesAtelier.ecartPoste,
      seuilEquilibrage: alertesAtelier.seuilEquilibrage,
      annonce: normaliserAnnonce(annonce),
    },
    carnets,
    nextOuvId: 0,
    tvDayId: null,
  };

  return <GpaoApp initialState={state} clients={clients.map((c) => c.nom)} commandesInternes={commandesInternes} />;
}
