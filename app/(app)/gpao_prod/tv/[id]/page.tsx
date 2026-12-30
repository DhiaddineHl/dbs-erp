import { exigerModule } from "@/lib/auth/server";
import { notFound } from "next/navigation";
import { getChaines, getJournees, getModeles } from "@/lib/services/gpao";
import { getSetting } from "@/lib/services/permissions";
import type { GpaoState, Journee } from "../../store";
import { REGLAGES_DEFAUT, SEUIL_ALERTE_DEFAUT, TV_ROTATION_DEFAUT } from "../../store";
import { TvPage } from "./tv-page";
import { ANNONCE_DEFAUT, CLE_ANNONCE, normaliserAnnonce } from "@/lib/domain/annonce-vocale";

/* Écran d'atelier, sur sa propre adresse.
 *
 * L'application d'origine dupliquait le DOM dans une fenêtre `window.open` et
 * la rafraîchissait à la main toutes les deux secondes. Une vraie page fait
 * mieux : on la pose sur le second écran, elle se recharge seule et le poste
 * de saisie reste libre. */
export default async function TvJourPage({ params }: { params: Promise<{ id: string }> }) {
  await exigerModule("gpao_prod");
  const { id } = await params;
  const jourId = Number(id);
  if (!Number.isFinite(jourId)) notFound();

  const [modeles, chaines, journees, tvRotSec, seuilAlerte, annonce] = await Promise.all([
    getModeles(),
    getChaines(),
    getJournees(),
    getSetting<number>("gpao.tvRotSec", TV_ROTATION_DEFAUT),
    getSetting<number>("gpao.seuilAlerte", SEUIL_ALERTE_DEFAUT),
    getSetting<unknown>(CLE_ANNONCE, ANNONCE_DEFAUT),
  ]);

  const journee = journees.find((j) => j.id === jourId);
  if (!journee) notFound();

  const state: GpaoState = {
    modeles,
    chaines: chaines.map((c) => ({
      id: c.id,
      nom: c.nom,
      chef: c.chef,
      effectif: c.effectif,
      ouvrieres: c.ouvrieres.map((o) => ({ id: o.id, nom: o.nom, poste: o.poste, sam: o.sam, personnelId: o.personnelId })),
    })),
    journees: journees.map((j): Journee => ({ ...j, objManuel: j.objManuel ?? undefined })),
    personnes: [],
    operations: [],
    reglages: { ...REGLAGES_DEFAUT, seuilAlerte, tvRotSec, annonce: normaliserAnnonce(annonce) },
    nextOuvId: 0,
    tvDayId: jourId,
  };

  return <TvPage state={state} journeeId={jourId} />;
}
