import "server-only";
import { getChaines, getJournees, getJourneesDepuis, getModeles } from "@/lib/services/gpao";
import { listPersonnel } from "@/lib/services/atelier";
import { listFusions } from "@/lib/services/identite-ouvrieres";
import { getSetting } from "@/lib/services/permissions";
import { CLE_SEUIL_ALERTE, SEUIL_ALERTE_DEFAUT } from "@/lib/domain/rendement";
import { regrouperParPersonne, resolveurIdentite, aujourdhui, type LigneEffectif } from "@/lib/domain/rendement-personne";
import {
  alertesAtelier,
  compterSignaux,
  debutFenetre,
  CLE_ECART_POSTE,
  CLE_SEUIL_EQUILIBRAGE,
  ECART_POSTE_DEFAUT,
  SEUIL_EQUILIBRAGE_DEFAUT,
  normaliserEcartPoste,
  normaliserSeuilEquilibrage,
  type AlerteChaine,
  type ReglagesAlertesGpao,
} from "@/lib/domain/alertes-gpao";

/** Les trois seuils des alertes atelier, tels que réglés dans l'écran GPAO. */
export async function reglagesAlertesGpao(): Promise<ReglagesAlertesGpao> {
  const [seuilRendement, ecartPoste, seuilEquilibrage] = await Promise.all([
    getSetting<number>(CLE_SEUIL_ALERTE, SEUIL_ALERTE_DEFAUT),
    getSetting<number>(CLE_ECART_POSTE, ECART_POSTE_DEFAUT),
    getSetting<number>(CLE_SEUIL_EQUILIBRAGE, SEUIL_EQUILIBRAGE_DEFAUT),
  ]);
  return {
    seuilRendement: Number(seuilRendement) || SEUIL_ALERTE_DEFAUT,
    ecartPoste: normaliserEcartPoste(ecartPoste),
    seuilEquilibrage: normaliserSeuilEquilibrage(seuilEquilibrage),
  };
}

/** Ouvrières sous le seuil et chaînes déséquilibrées, sur la dernière journée
 * récente de chaque chaîne. L'identité des personnes suit la règle unique de
 * l'application (registre, fusions), pour que la récurrence d'une ouvrière ne
 * soit pas éclatée entre deux orthographes de son nom. */
export async function getAlertesGpao(): Promise<{ chaines: AlerteChaine[]; reglages: ReglagesAlertesGpao }> {
  return analyser(await getJournees());
}

/** Pastille du menu, calculée à chaque page : seules les journées récentes
 * peuvent alerter, on ne lit qu'elles. L'historique ne sert qu'à dire
 * « répété », ce qui ne change pas le compte. */
export async function compterAlertesGpao(): Promise<number> {
  const recentes = await getJourneesDepuis(debutFenetre(aujourdhui()));
  return recentes.length ? compterSignaux((await analyser(recentes)).chaines) : 0;
}

async function analyser(journees: Awaited<ReturnType<typeof getJournees>>) {
  const [chaines, modeles, personnes, fusions, reglages] = await Promise.all([
    getChaines(),
    getModeles(),
    listPersonnel(),
    listFusions(),
    reglagesAlertesGpao(),
  ]);

  const lignesChaine = chaines.flatMap((c) => c.ouvrieres.map((o) => ({ id: o.id, nom: o.nom, personnelId: o.personnelId })));
  const resoudre = resolveurIdentite(personnes.map((p) => ({ id: p.id, nom: p.nom })), lignesChaine, fusions);
  const cleDe = (l: LigneEffectif) => resoudre({ id: l.id, nom: l.nom, personnelId: l.personnelId });

  const chainesV = chaines.map((c) => ({
    id: c.id,
    nom: c.nom,
    ouvrieres: c.ouvrieres.map((o): LigneEffectif => ({ id: o.id, nom: o.nom, poste: o.poste, sam: o.sam, personnelId: o.personnelId })),
  }));
  const parId = new Map<number, { ouvrieres: LigneEffectif[] }>(chainesV.map((c) => [c.id, c]));
  const rosterDe = (j: (typeof journees)[number]): LigneEffectif[] =>
    j.ouvrieres?.length ? j.ouvrieres : (parId.get(j.chaineId)?.ouvrieres ?? []);

  const historique = regrouperParPersonne(
    journees.map((j) => ({ journee: j, lignes: rosterDe(j), meta: null })),
    cleDe,
  );

  return {
    reglages,
    chaines: alertesAtelier({
      aujourdhui: aujourdhui(),
      journees,
      chaines: chainesV,
      modeles: modeles.map((m) => ({ id: m.id, nom: m.nom, client: m.client })),
      reglages,
      cleDe,
      historique,
    }),
  };
}
