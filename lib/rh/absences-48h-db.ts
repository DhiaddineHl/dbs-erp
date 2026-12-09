import "server-only";
import { listerEmployes } from "./employes";
import { moteur } from "./moteur";
import { ajouterJours, aujourdhui, hexAleatoire, horodatage } from "./outils";
import { audit, lireMeta, lirePointages, modifierMeta, reglages } from "./store";
import { detecterAbsences, faitsAbsence, TYPE_LETTRE, type CasAbsence, type Justif, type PieceDisc } from "./absences-48h";

/* Branchement de la détection sur la base RH : lecture des 45 derniers jours,
 * création des lettres recommandées en brouillon (une par série). Appelé au
 * chargement du module RH, après chaque remontée de la pointeuse et par la
 * page Alertes de PilotPro. */

type Disc = { entrees?: Record<string, unknown>[]; compteurs?: Record<string, number> };

export async function casAbsences48h(): Promise<CasAbsence[]> {
  const auj = aujourdhui();
  const [employes, pointages, justifs, disc, regl] = await Promise.all([
    listerEmployes(),
    lirePointages(ajouterJours(auj, -45), auj),
    lireMeta<Justif[]>("absences"),
    lireMeta<Disc>("discipline"),
    reglages(),
  ]);
  return detecterAbsences(
    employes as never,
    pointages as never,
    Array.isArray(justifs) ? justifs : [],
    ((disc?.entrees ?? []) as PieceDisc[]),
    moteur(regl) as never,
    auj,
  );
}

let enCours: Promise<CasAbsence[]> | null = null;

/** Détecte et prépare les lettres manquantes. Ne lève jamais : une panne ici
 * ne doit bloquer ni l'import de la pointeuse ni l'écran RH. */
export function genererLettresAbsence(): Promise<CasAbsence[]> {
  enCours ??= (async () => {
    try {
      const cas = await casAbsences48h();
      const aCreer = cas.filter((c) => !c.piece);
      if (!aCreer.length) return cas;
      const date = aujourdhui();
      const crees = await modifierMeta<Disc, { emp: string; id: string; ref: string }[]>("discipline", (brut) => {
        const d: Required<Disc> & Record<string, unknown> = { ...(brut ?? {}), entrees: [...(brut?.entrees ?? [])], compteurs: { ...(brut?.compteurs ?? {}) } };
        const faits: { emp: string; id: string; ref: string }[] = [];
        for (const c of aCreer) {
          // relu sous verrou : une autre requête a pu la créer entre-temps
          if (d.entrees.some((x) => x.emp === c.emp && x.type === TYPE_LETTRE && x.date_faits === c.debut && x.statut !== "classe")) continue;
          const cle = `LR-${date.slice(0, 4)}`;
          d.compteurs[cle] = Math.trunc(Number(d.compteurs[cle] || 0)) + 1;
          const e = {
            id: "D" + hexAleatoire(5), emp: c.emp, type: TYPE_LETTRE, ref: `${cle}-${String(d.compteurs[cle]).padStart(3, "0")}`,
            cree_le: horodatage(), cree_par: "Automatique (absence > 48 h)",
            date, statut: "brouillon", jours: 0, motif: "absence", date_faits: c.debut, du: c.debut, au: c.jours[c.jours.length - 1],
            delai_h: 48, faits: faitsAbsence(c), corps: "", reponse: "", note: `Préparée automatiquement : ${c.jours.length} jour(s) d'absence sans justificatif depuis le ${c.debut}.`,
            suite_de: "", remis_le: "", auto: true, maj_le: horodatage(), maj_par: "Automatique",
          };
          d.entrees.push(e);
          faits.push({ emp: c.emp, id: e.id, ref: e.ref });
        }
        return { valeur: d, retour: faits };
      });
      for (const f of crees) {
        const c = aCreer.find((x) => x.emp === f.emp)!;
        c.piece = { id: f.id, ref: f.ref, statut: "brouillon" };
        await audit("Automatique", `Lettre recommandée ${f.ref} préparée : ${c.nom || c.emp} absent(e) sans justificatif depuis le ${c.debut} (${c.jours.length} j)`);
      }
      return cas;
    } catch (e) {
      console.error("[rh] absences > 48 h", e);
      return [];
    } finally {
      enCours = null;
    }
  })();
  return enCours;
}
