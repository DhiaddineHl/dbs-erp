import "server-only";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { personnel, rhPointage } from "@/lib/db/schema";
import { cleAleatoire } from "@/lib/atelier/cle";
import { assurerIdentites, employeDepuisLigne, formatRhId, nomComplet } from "./employes";
import { codeSixChiffres, feriesParmi, jetonUrl, normBadge, regimeDu, type ReglagesRh } from "./outils";
import { ecrirePointages, ligneDepuisRec, lireMetas, recDepuisLigne, type LigneAEcrire, type RecPointage } from "./store";

/* Import des pointages de la pointeuse — portage fidèle de mdb_import.py.
 *
 *   entrée = premier badge du jour, sortie = dernier badge du jour ;
 *   deux badges à moins de 5 minutes d'intervalle = un seul ;
 *   une journée corrigée à la main (manuel, heures forcées, congé validé)
 *   n'est JAMAIS écrasée ;
 *   un jour férié ou de repos sans badge n'est pas une absence ;
 *   un mois clôturé n'est pas touché ;
 *   une personne qui badge sans fiche reçoit une fiche « à compléter » ;
 *   un badge d'une personne sortie est signalé, pas réimporté.
 *
 * Différences voulues avec PilotRH : seules les journées qui CHANGENT sont
 * réécrites (PilotRH réécrivait tout l'historique à chaque passage de l'agent,
 * et signait « Pointeuse » des journées corrigées à la main), et une personne
 * connue de PilotPro avant la fusion n'est pas déclarée absente avant le jour
 * où son suivi RH a commencé. */

export { DU_DEFAUT, assembler, assemblerPunches, estProtege, separerNomPointeuse, sexeDe } from "./assemblage";
export type { Assemble, UtilPointeuse } from "./assemblage";
import { estProtege, type Assemble } from "./assemblage";

const aUnNom = (u: { nom?: string; prenom?: string }) => /\p{L}/u.test((u.nom ?? "") + (u.prenom ?? ""));

export type StatsImport = {
  protegees: number;
  jours: number;
  feries: number;
  ignores_clos: number;
  nouvelles: { badge: string; nom: string; jours: number; premier: string; dernier: string; id: string; sansNom: boolean }[];
  ignores: { badge: string; nom: string; jours: number; premier: string; dernier: string; raison: string; sortie?: string; apres?: number }[];
  anciens: number;
  rattaches: number;
  ecrites: number;
};

const memeRec = (a: RecPointage | undefined, b: RecPointage) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Fusionne un jeu assemblé dans la base. Équivalent de `_merge_assembled`
 * suivi de `set_state`, en une transaction. */
export async function fusionnerAssemble(a: Assemble, par = "Pointeuse"): Promise<{ stats: StatsImport; employees: number; jours: number }> {
  await assurerIdentites();
  const stats = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(74201)`);
    const meta = await lireMetas(["exclus", "exclus_dates", "settings"], tx);
    const exclus = new Set(((meta.exclus as unknown[]) ?? []).map((b) => normBadge(b)));
    const exclusDates = new Map(Object.entries((meta.exclus_dates as Record<string, string>) ?? {}).map(([k, v]) => [normBadge(k), v]));
    const reglages = meta.settings as ReglagesRh;

    const lignes = (await tx.select().from(personnel)).filter((l) => l.rhId && !(l.rh as Record<string, unknown>)?.supprime);
    const employes = lignes.map((l) => ({ ligne: l, e: employeDepuisLigne(l) }));
    const parBadge = new Map<string, (typeof employes)[number]>();
    for (const x of employes) {
      for (const k of [x.e.matricule, x.e.cin]) {
        if (k !== undefined && k !== null && k !== "") {
          const nb = normBadge(k);
          if (!parBadge.has(nb)) parBadge.set(nb, x);
        }
      }
    }
    const toutes = await tx.select({ id: personnel.id, rhId: personnel.rhId, matricule: personnel.matricule }).from(personnel);
    let suivant = 0;
    for (const l of toutes) {
      const m = /^E(\d+)$/.exec(l.rhId ?? "");
      if (m) suivant = Math.max(suivant, Number(m[1]));
    }
    suivant++;
    const matriculesPris = new Map(toutes.map((l) => [normBadge(l.matricule), l]));

    const vu = new Map<string, string[]>();
    for (const [d, m] of a.dayUser) for (const uid of m.keys()) (vu.get(uid) ?? vu.set(uid, []).get(uid)!).push(d);
    const cleTri = (uid: string) => {
      const b = a.users.get(uid)?.badge ?? "";
      return /^\d+$/.test(b) ? [0, Number(b), ""] : [1, 0, b];
    };
    const uids = [...vu.keys()].sort((x, y) => {
      const p = cleTri(x) as [number, number, string];
      const q = cleTri(y) as [number, number, string];
      return p[0] - q[0] || p[1] - q[1] || p[2].localeCompare(q[2]);
    });

    const badgeVersId = new Map<string, string>();
    const st: StatsImport = { protegees: 0, jours: 0, feries: 0, ignores_clos: 0, nouvelles: [], ignores: [], anciens: 0, rattaches: 0, ecrites: 0 };
    const premierJour = new Map<string, string>();
    const debutSuivi = new Map<string, string>();
    for (const x of employes) {
      const ds = (x.ligne.rh as Record<string, unknown>)?.debutSuivi;
      if (typeof ds === "string" && ds) debutSuivi.set(x.e.id, ds);
    }
    const majNoms: { id: number; rh: Record<string, unknown>; nom: string }[] = [];
    // fiches venues de PilotPro, jamais vues sur la pointeuse : pas d'absence
    // tant que leur badge n'a pas été lu (le drapeau tombe à la première lecture)
    const horsPointeuse = new Set(employes.filter((x) => (x.ligne.rh as Record<string, unknown>)?.horsPointeuse).map((x) => x.e.id));
    const vuesPointeuse: (typeof employes)[number][] = [];
    const actifsIds: string[] = employes.filter((x) => x.e.actif !== false).map((x) => x.e.id);

    for (const uid of uids) {
      const u = a.users.get(uid) ?? { badge: uid, nom: "", prenom: "", sexe: "F" as const };
      const badge = String(u.badge ?? "").trim();
      const nb = normBadge(badge);
      const jours = [...(vu.get(uid) ?? [])].sort();
      const info = { badge, nom: `${u.prenom} ${u.nom}`.trim(), jours: jours.length, premier: jours[0], dernier: jours[jours.length - 1] };
      if (nb === "" || nb === "0") {
        st.ignores.push({ ...info, raison: "badge_zero" });
        continue;
      }
      const connu = parBadge.get(nb);
      if (connu) {
        if (aUnNom(u)) {
          const rh = { ...((connu.ligne.rh ?? {}) as Record<string, unknown>) };
          const nom = String(connu.e.nom || u.nom);
          const prenom = String(connu.e.prenom || u.prenom);
          if (nom !== connu.e.nom || prenom !== connu.e.prenom) {
            rh.nom = nom;
            rh.prenom = prenom;
            rh.nomPP = nomComplet(nom, prenom);
            majNoms.push({ id: connu.ligne.id, rh, nom: nomComplet(nom, prenom) });
            connu.e.nom = nom;
            connu.e.prenom = prenom;
          }
        }
        badgeVersId.set(uid, connu.e.id);
        if (horsPointeuse.has(connu.e.id)) {
          horsPointeuse.delete(connu.e.id);
          vuesPointeuse.push(connu);
        }
        if (connu.e.aCompleter) {
          const p = premierJour.get(connu.e.id);
          premierJour.set(connu.e.id, p && p < jours[0] ? p : jours[0]);
        }
        continue;
      }
      if (exclus.has(nb)) {
        const sortie = exclusDates.get(nb) ?? "";
        const apres = jours.filter((d) => !sortie || d > sortie);
        if (apres.length && a.actifs.has(uid)) st.ignores.push({ ...info, raison: "badge_sorti", sortie, apres: apres.length });
        continue;
      }
      if (!a.actifs.has(uid)) {
        st.anciens++;
        continue;
      }
      const eid = formatRhId(suivant++);
      const sansNom = !aUnNom(u);
      const rh: Record<string, unknown> = {
        prenom: sansNom ? "" : u.prenom,
        nom: sansNom ? `Badge ${badge}` : u.nom,
        poste: "Couturière piqueuse", categorie: "Ouvrier", service: "Couture", atelier: "Atelier A", contrat: "CDI",
        embauche: jours[0], naissance: "", famille: "", enfants: 0, niveau: "", email: "", tel: "", adresse: "",
        salaire: 0, cin: badge, sexe: u.sexe || "F", responsable: "", aCompleter: true,
        token: jetonUrl(12), pin: codeSixChiffres(),
      };
      rh.nomPP = nomComplet(rh.nom, rh.prenom);
      // Le badge est encore le matricule d'une fiche sortie (ou supprimée) :
      // on libère le matricule en renommant l'ancienne fiche, sans la toucher autrement.
      const occupe = matriculesPris.get(nb);
      if (occupe) {
        await tx.update(personnel).set({ matricule: `ANC-${occupe.matricule}-${occupe.rhId ?? occupe.id}` }).where(eq(personnel.id, occupe.id));
      }
      const [cree] = await tx
        .insert(personnel)
        .values({
          matricule: badge,
          nom: nomComplet(rh.nom, rh.prenom),
          statut: "active",
          dateEntree: jours[0],
          portailCle: cleAleatoire(),
          rhId: eid,
          rh,
        })
        .returning();
      matriculesPris.set(nb, { id: cree.id, rhId: eid, matricule: badge });
      const ent = { ligne: cree, e: employeDepuisLigne(cree) };
      employes.push(ent);
      parBadge.set(nb, ent);
      actifsIds.push(eid);
      badgeVersId.set(uid, eid);
      premierJour.set(eid, jours[0]);
      st.nouvelles.push({ ...info, id: eid, sansNom });
    }
    for (const m of majNoms) await tx.update(personnel).set({ rh: m.rh, nom: m.nom }).where(eq(personnel.id, m.id));
    for (const x of vuesPointeuse) {
      const [l] = await tx.select({ rh: personnel.rh }).from(personnel).where(eq(personnel.id, x.ligne.id));
      const rh = { ...((l?.rh ?? {}) as Record<string, unknown>) };
      delete rh.horsPointeuse;
      await tx.update(personnel).set({ rh }).where(eq(personnel.id, x.ligne.id));
    }
    st.rattaches = badgeVersId.size;

    /* pointages */
    const dates = [...a.dayUser.keys()].sort();
    if (!dates.length) return st;
    const clotures = new Set(reglages.clotures ?? []);
    const feries = feriesParmi(reglages, dates);
    const existants = new Map<string, Map<string, RecPointage>>();
    const rows = await tx
      .select()
      .from(rhPointage)
      .where(and(gte(rhPointage.d, dates[0]), lte(rhPointage.d, dates[dates.length - 1])));
    for (const r of rows) (existants.get(r.d) ?? existants.set(r.d, new Map()).get(r.d)!).set(r.emp, recDepuisLigne(r));

    const aEcrire: LigneAEcrire[] = [];
    for (const d of dates) {
      if (clotures.has(d.slice(0, 7))) {
        st.ignores_clos++;
        continue;
      }
      const jourExistant = existants.get(d) ?? new Map<string, RecPointage>();
      const reg = regimeDu(reglages, d);
      const estFerie = feries.has(d);
      const estOuvre = reg.actif !== false && !estFerie;
      const presents = new Set<string>();
      const poser = (eid: string, rec: RecPointage) => {
        if (!memeRec(jourExistant.get(eid), rec)) aEcrire.push(ligneDepuisRec(d, eid, rec, par, rec.src ?? null));
      };
      for (const [uid, plist] of a.dayUser.get(d)!) {
        const eid = badgeVersId.get(uid);
        if (!eid) continue;
        presents.add(eid);
        const ex = jourExistant.get(eid);
        if (estProtege(ex)) {
          st.protegees++;
          continue;
        }
        const r: RecPointage = { statut: "present", entree: plist[0], sortie: plist.length > 1 ? plist[plist.length - 1] : "", src: "import" };
        if (plist.length > 2) r.punches = plist;
        // ordre des clés identique à la lecture, pour la comparaison
        poser(eid, normaliser(r));
      }
      for (const eid of actifsIds) {
        if (presents.has(eid) || horsPointeuse.has(eid)) continue;
        const seuil = premierJour.get(eid) ?? debutSuivi.get(eid);
        if (seuil && d < seuil) continue;
        const ex = jourExistant.get(eid);
        if (estProtege(ex)) {
          st.protegees++;
        } else if (estFerie) {
          poser(eid, { statut: "ferie", entree: "", sortie: "", src: "calendrier" });
          st.feries++;
        } else if (!estOuvre) {
          poser(eid, { statut: "repos", entree: "", sortie: "", src: "calendrier" });
        } else {
          poser(eid, { statut: "absent", entree: "", sortie: "", src: "import" });
        }
      }
      st.jours++;
    }
    st.ecrites = await ecrirePointages(aEcrire, tx);
    return st;
  });
  const [{ n }] = await db.select({ n: sql<number>`count(distinct d)::int` }).from(rhPointage);
  const [{ e }] = await db
    .select({ e: sql<number>`count(*)::int` })
    .from(personnel)
    .where(
      sql`${personnel.rhId} is not null and coalesce((${personnel.rh}->>'supprime')::boolean, false) = false
          and coalesce((${personnel.rh}->>'horsPointeuse')::boolean, false) = false and ${personnel.matricule} not like 'PROV-%'`,
    );
  return { stats, employees: e, jours: n };
}

/** Même ordre de clés que `recDepuisLigne` (pour comparer à l'existant). */
function normaliser(r: RecPointage): RecPointage {
  const o: RecPointage = { statut: r.statut, entree: r.entree, sortie: r.sortie };
  if (r.punches) o.punches = r.punches;
  if (r.hM !== undefined) o.hM = r.hM;
  if (r.hsM !== undefined) o.hsM = r.hsM;
  if (r.manuel) o.manuel = 1;
  if (r.src) o.src = r.src;
  return o;
}
