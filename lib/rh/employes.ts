import "server-only";
import { eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { personnel, rhPointage } from "@/lib/db/schema";
import { cleAleatoire } from "@/lib/atelier/cle";
import { estMatriculeProvisoire } from "@/lib/domain/atelier";
import { aujourdhui, codeSixChiffres, dateValide, egalConstant, jetonUrl, normBadge } from "./outils";

/* Les fiches RH SONT le registre du personnel.
 *
 * PilotRH gardait sa propre liste d'« employees » ; PilotPro avait son
 * registre `personnel` pour la GPAO. Deux listes, deux orthographes, deux
 * matricules à tenir à jour. Désormais une personne = une ligne `personnel` :
 *
 *   matricule      ↔ matricule (le numéro de badge de la pointeuse)
 *   nom            ↔ « nom prénom » (même ordre que la pointeuse)
 *   statut sortie  ↔ actif = false
 *   date d'entrée  ↔ embauche
 *   rh_id          = l'identifiant « E001 » qui indexe le pointage
 *   rh (JSON)      = tout le reste de la fiche RH, au format de PilotRH
 *
 * Les fiches à matricule PROVISOIRE (créées à la volée depuis la GPAO, « PROV-… »)
 * ne sont pas des salariés pour le module RH tant qu'elles n'ont pas reçu leur
 * vrai matricule : sinon chaque nom mal tapé en chaîne deviendrait une
 * « absente » permanente du pointage. */

export type Employe = Record<string, unknown> & { id: string };
type Ligne = typeof personnel.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executeur = typeof db | Tx;

/** Champs portés par les colonnes de `personnel` : jamais dupliqués dans `rh`. */
const CHAMPS_COLONNES = new Set(["id", "matricule", "actif"]);

/** « Daoudi Olfa » → nom « Daoudi », prénom « Olfa » (règle de la pointeuse :
 * le premier mot est le nom de famille). */
export function separerNom(complet: string): { nom: string; prenom: string } {
  const p = String(complet || "").trim().split(/\s+/).filter(Boolean);
  if (p.length >= 2) return { nom: p[0], prenom: p.slice(1).join(" ") };
  return { nom: p[0] ?? "", prenom: "" };
}

export const nomComplet = (nom: unknown, prenom: unknown) =>
  `${String(nom ?? "").trim()} ${String(prenom ?? "").trim()}`.trim();

/** Fiche RH (format PilotRH) d'une ligne du registre. */
export function employeDepuisLigne(p: Ligne): Employe {
  const rh = { ...(p.rh ?? {}) } as Record<string, unknown>;
  const e: Employe = { ...rh, id: p.rhId ?? "" };
  // Le nom affiché dans PilotPro fait foi : s'il a été corrigé depuis l'écran
  // Personnel (ou la GPAO), la fiche RH suit. `nomPP` garde le nom du registre
  // au moment où le RH l'a écrit : s'il a changé depuis, c'est PilotPro qui l'a
  // modifié.
  const nomPP = typeof rh.nomPP === "string" ? rh.nomPP : undefined;
  const sansNomRh = rh.nom === undefined && rh.prenom === undefined;
  const modifieParPilotPro =
    nomPP !== undefined ? nomPP !== p.nom : sansNomRh || (nomComplet(rh.nom, rh.prenom) !== "" && nomComplet(rh.nom, rh.prenom) !== p.nom.trim());
  if (modifieParPilotPro) {
    const s = separerNom(p.nom);
    e.nom = s.nom;
    e.prenom = s.prenom;
  } else {
    e.nom = String(rh.nom ?? "");
    e.prenom = String(rh.prenom ?? "");
  }
  e.matricule = p.matricule;
  if (rh.cin === undefined) e.cin = p.matricule;
  e.actif = p.statut !== "sortie";
  if (p.dateEntree) e.embauche = p.dateEntree;
  else if (e.embauche === undefined) e.embauche = "";
  for (const [k, v] of Object.entries({
    prenom: "", nom: "", poste: "", categorie: "Ouvrier", service: "", atelier: "", contrat: "",
    naissance: "", famille: "", enfants: 0, niveau: "", email: "", tel: "", adresse: "",
    salaire: 0, sexe: "F", responsable: "",
  })) {
    if (e[k] === undefined || e[k] === null) e[k] = v;
  }
  delete e.supprime;
  delete e.tokensAnciens;
  delete e.nomPP;
  return e;
}

/** Lignes du registre qui sont des salariés pour le module RH : ni fiche
 * provisoire de la GPAO, ni fiche supprimée (démission), ni personne connue de
 * PilotPro seulement et jamais vue sur la pointeuse (elle apparaît dans le
 * module RH dès que son badge est lu, ou quand le RH crée sa fiche). */
export function estSalarieRh(p: { rhId: string | null; matricule: string; rh: unknown }): boolean {
  const rh = (p.rh ?? {}) as Record<string, unknown>;
  if (!p.rhId || rh.supprime || rh.horsPointeuse) return false;
  return !estMatriculeProvisoire(p.matricule);
}
const estSalarie = (p: Ligne) => estSalarieRh(p);

function prochainNumero(lignes: { rhId: string | null }[]): number {
  let mx = 0;
  for (const l of lignes) {
    const m = /^E(\d+)$/.exec(l.rhId ?? "");
    if (m) mx = Math.max(mx, Number(m[1]));
  }
  return mx + 1;
}

export const formatRhId = (n: number) => "E" + String(n).padStart(3, "0");

/** Donne un identifiant RH, un jeton de carte et un code à toute personne du
 * registre qui n'en a pas encore (première ouverture du module RH, fiche créée
 * depuis l'écran Personnel…). Équivalent de `ensure_tokens_persist`. */
export async function assurerIdentites(ex: Executeur = db): Promise<number> {
  const lignes = await ex.select().from(personnel);
  let n = prochainNumero(lignes);
  let touchees = 0;
  const auj = aujourdhui();
  for (const p of lignes) {
    if ((p.rh as Record<string, unknown> | null)?.supprime || estMatriculeProvisoire(p.matricule)) continue;
    const rh = { ...(p.rh ?? {}) } as Record<string, unknown>;
    const patch: Partial<typeof personnel.$inferInsert> = {};
    if (!p.rhId) {
      patch.rhId = formatRhId(n++);
      // Personne connue de PilotPro mais jamais suivie par la pointeuse : le
      // suivi commence aujourd'hui. Sans cette date, le prochain import la
      // déclarerait absente sur trois ans d'historique.
      if (rh.debutSuivi === undefined && !Object.keys(rh).length) {
        rh.debutSuivi = p.dateEntree && p.dateEntree > auj ? p.dateEntree : auj;
        rh.aCompleter = true;
        // pas encore vue sur la pointeuse : aucune absence n'est générée pour
        // elle tant que son badge n'a pas été lu au moins une fois
        rh.horsPointeuse = true;
        const s = separerNom(p.nom);
        rh.nom = s.nom;
        rh.prenom = s.prenom;
        rh.nomPP = p.nom;
      }
    }
    if (!rh.token) rh.token = jetonUrl(12);
    if (!rh.pin) rh.pin = codeSixChiffres();
    if (patch.rhId || rh.token !== (p.rh as Record<string, unknown>)?.token || rh.pin !== (p.rh as Record<string, unknown>)?.pin) {
      patch.rh = rh;
      await ex.update(personnel).set(patch).where(eq(personnel.id, p.id));
      touchees++;
    }
  }
  return touchees;
}

/** Toutes les fiches RH (sans les fiches supprimées ni les provisoires). */
export async function listerEmployes(ex: Executeur = db): Promise<Employe[]> {
  const lignes = await ex.select().from(personnel).where(isNotNull(personnel.rhId));
  return lignes
    .filter(estSalarie)
    .map(employeDepuisLigne)
    .sort((a, b) => String(a.id).localeCompare(String(b.id), "fr", { numeric: true }));
}

export async function ligneParRhId(rhId: string, ex: Executeur = db): Promise<Ligne | null> {
  const [l] = await ex.select().from(personnel).where(eq(personnel.rhId, rhId));
  return l ?? null;
}

export async function employeParRhId(rhId: string): Promise<Employe | null> {
  const l = await ligneParRhId(rhId);
  return l && estSalarie(l) ? employeDepuisLigne(l) : null;
}

/** Retrouve une salariée par le jeton de sa carte. Trois cartes mènent au
 * même espace : la carte QR de PilotRH (jeton RH), la carte « rendement » de
 * PilotPro (clé de portail), et un jeton conservé après une fusion de fiches. */
export async function ligneParJeton(t: string): Promise<Ligne | null> {
  const j = String(t || "").trim();
  if (!j || j.length < 8 || j.length > 80) return null;
  const rows = await db
    .select()
    .from(personnel)
    .where(
      or(
        sql`${personnel.rh}->>'token' = ${j}`,
        eq(personnel.portailCle, j),
        sql`${personnel.rh}->'tokensAnciens' ? ${j}`,
      ),
    );
  const l = rows.find(
    (r) =>
      egalConstant(String((r.rh as Record<string, unknown>)?.token ?? ""), j) ||
      egalConstant(r.portailCle, j) ||
      (((r.rh as Record<string, unknown>)?.tokensAnciens as string[] | undefined) ?? []).includes(j),
  );
  return l && estSalarie(l) && l.rhId ? l : null;
}

/* ─────────── écriture depuis l'interface RH ─────────── */

const matDe = (e: Record<string, unknown>) => String(e.matricule || e.cin || "").trim();

export class ErreurRh extends Error {
  constructor(
    message: string,
    public statut = 400,
  ) {
    super(message);
  }
}

/** Ce qui va dans la colonne `rh` : la fiche sans les champs portés par les
 * colonnes, en conservant ce que l'interface ne connaît pas (jetons anciens,
 * début de suivi…). */
function rhDepuisEmploye(e: Record<string, unknown>, avant: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e)) if (!CHAMPS_COLONNES.has(k)) out[k] = v;
  for (const k of ["tokensAnciens", "debutSuivi", "supprime", "nomPP", "horsPointeuse"]) if (avant[k] !== undefined && out[k] === undefined) out[k] = avant[k];
  // Les accès à l'espace salarié ne se changent que par « Réinitialiser
  // l'accès » : un navigateur resté ouvert avec une vieille liste ne doit pas
  // remettre un jeton révoqué.
  if (avant.token) out.token = avant.token;
  if (avant.pin) out.pin = avant.pin;
  return out;
}

/** Enregistre les fiches envoyées par l'interface RH. Crée, met à jour,
 * ne supprime JAMAIS (la suppression passe par /employee/delete). Seules les
 * fiches réellement modifiées sont réécrites. */
export async function enregistrerEmployes(liste: unknown[]): Promise<{ crees: number; majs: number }> {
  if (!Array.isArray(liste)) throw new ErreurRh("le champ 'employees' doit être une liste");
  for (const e of liste) {
    if (!e || typeof e !== "object" || !(e as Employe).id) throw new ErreurRh("chaque employée doit être un objet avec un 'id'");
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(74201)`); // une écriture de fiches à la fois
    const lignes = await tx.select().from(personnel);
    const parRhId = new Map(lignes.filter((l) => l.rhId).map((l) => [l.rhId as string, l]));
    const parMat = new Map<string, Ligne>();
    for (const l of lignes) parMat.set(normBadge(l.matricule), l);
    let crees = 0;
    let majs = 0;
    for (const brut of liste as Employe[]) {
      const e = { ...brut };
      const id = String(e.id);
      const mat = matDe(e) || id;
      const existante = parRhId.get(id);
      const nom = nomComplet(e.nom, e.prenom) || `Badge ${mat}`;
      if (existante) {
        const rhAvant = (existante.rh ?? {}) as Record<string, unknown>;
        const rh = rhDepuisEmploye(e, rhAvant);
        rh.nomPP = nom;
        const patch: Partial<typeof personnel.$inferInsert> = {};
        if (JSON.stringify(rh) !== JSON.stringify(rhAvant)) patch.rh = rh;
        if (nom !== existante.nom) patch.nom = nom;
        if (normBadge(mat) !== normBadge(existante.matricule)) {
          const autre = parMat.get(normBadge(mat));
          if (autre && autre.id !== existante.id) {
            throw new ErreurRh(`Le matricule ${mat} est déjà celui de ${autre.nom} : enregistrement refusé.`, 409);
          }
          parMat.delete(normBadge(existante.matricule));
          patch.matricule = mat;
          parMat.set(normBadge(mat), existante);
        }
        const statut = e.actif === false ? "sortie" : existante.statut === "sortie" ? "active" : existante.statut;
        if (statut !== existante.statut) patch.statut = statut;
        const emb = dateValide(e.embauche) ? (e.embauche as string) : null;
        if (emb && emb !== existante.dateEntree) patch.dateEntree = emb;
        if (Object.keys(patch).length) {
          await tx.update(personnel).set(patch).where(eq(personnel.id, existante.id));
          majs++;
        }
        continue;
      }
      // Fiche inconnue sous cet identifiant : même matricule qu'une personne du
      // registre encore jamais vue par le RH (créée depuis la GPAO) → c'est elle.
      const memeMat = parMat.get(normBadge(mat));
      const cachee = !!memeMat && !!(memeMat.rh as Record<string, unknown>)?.horsPointeuse;
      if (memeMat && (!memeMat.rhId || cachee)) {
        const rh = rhDepuisEmploye(e, (memeMat.rh ?? {}) as Record<string, unknown>);
        rh.nomPP = nom;
        // le RH crée la fiche d'une personne connue de la GPAO : elle entre
        // dans le module RH (et dans le suivi des absences) dès maintenant
        delete rh.horsPointeuse;
        if (cachee && memeMat.rhId && memeMat.rhId !== id) {
          await tx.update(rhPointage).set({ emp: id }).where(eq(rhPointage.emp, memeMat.rhId));
        }
        await tx
          .update(personnel)
          .set({ rhId: id, rh, nom, statut: e.actif === false ? "sortie" : memeMat.statut === "sortie" ? "active" : memeMat.statut })
          .where(eq(personnel.id, memeMat.id));
        majs++;
        continue;
      }
      if (memeMat) throw new ErreurRh(`Le matricule ${mat} est déjà celui de ${memeMat.nom} : enregistrement refusé.`, 409);
      const rh = rhDepuisEmploye(e, {});
      rh.nomPP = nom;
      if (!rh.token) rh.token = jetonUrl(12);
      if (!rh.pin) rh.pin = codeSixChiffres();
      const [cree] = await tx
        .insert(personnel)
        .values({
          matricule: mat,
          nom,
          fonction: "",
          atelier: "",
          statut: e.actif === false ? "sortie" : "active",
          dateEntree: dateValide(e.embauche) ? (e.embauche as string) : null,
          portailCle: cleAleatoire(),
          rhId: id,
          rh,
        })
        .returning();
      parRhId.set(id, cree);
      parMat.set(normBadge(mat), cree);
      crees++;
    }
    return { crees, majs };
  });
}

/** Champ par champ, depuis le serveur (photo, accès, import) : la fiche est
 * relue et réécrite dans une transaction. */
export async function modifierEmploye(
  rhId: string,
  fn: (e: Record<string, unknown>) => void,
  ex: Executeur = db,
): Promise<Ligne | null> {
  const l = await ligneParRhId(rhId, ex);
  if (!l) return null;
  const rh = structuredClone((l.rh ?? {}) as Record<string, unknown>);
  fn(rh);
  await ex.update(personnel).set({ rh }).where(eq(personnel.id, l.id));
  return { ...l, rh };
}

/** « Démission » dans PilotRH. La fiche n'est plus effacée : elle passe en
 * sortie et disparaît des écrans RH, mais la personne garde son historique de
 * production dans la GPAO. Les pointages sont supprimés comme avant. */
export async function supprimerEmploye(rhId: string): Promise<Employe | null> {
  return db.transaction(async (tx) => {
    const l = await ligneParRhId(rhId, tx);
    if (!l) return null;
    const avant = employeDepuisLigne(l);
    const rh = { ...((l.rh ?? {}) as Record<string, unknown>), supprime: true };
    await tx.update(personnel).set({ rh, statut: "sortie" }).where(eq(personnel.id, l.id));
    await tx.delete(rhPointage).where(eq(rhPointage.emp, rhId));
    return avant;
  });
}

/** Rattache une fiche absorbée (fusion depuis l'écran Personnel ou la GPAO) :
 * la fiche gardée reprend l'identité RH si elle n'en avait pas, sinon les
 * journées de pointage qui lui manquent ; les jetons de carte de la fiche
 * absorbée restent valables. À appeler AVANT la suppression des fiches. */
export async function transfererRh(tx: Tx, gardeId: number, absorbeesIds: number[]) {
  if (!absorbeesIds.length) return;
  const fiches = await tx.select().from(personnel).where(inArray(personnel.id, [gardeId, ...absorbeesIds]));
  let garde = fiches.find((f) => f.id === gardeId);
  if (!garde) return;
  for (const a of fiches.filter((f) => f.id !== gardeId && f.rhId)) {
    const rhA = (a.rh ?? {}) as Record<string, unknown>;
    const jetons = [rhA.token, ...(((rhA.tokensAnciens as string[]) ?? []))].filter(Boolean) as string[];
    if (!garde.rhId) {
      await tx.update(personnel).set({ rhId: null }).where(eq(personnel.id, a.id));
      await tx.update(personnel).set({ rhId: a.rhId, rh: rhA }).where(eq(personnel.id, garde.id));
      garde = { ...garde, rhId: a.rhId, rh: rhA };
      continue;
    }
    // Les deux fiches ont un pointage : les journées que la fiche gardée n'a
    // pas sont reprises, les autres (doublons) restent celles de la gardée.
    await tx.execute(sql`
      UPDATE rh_pointage SET emp = ${garde.rhId}
      WHERE emp = ${a.rhId}
        AND d NOT IN (SELECT d FROM rh_pointage WHERE emp = ${garde.rhId})`);
    await tx.delete(rhPointage).where(eq(rhPointage.emp, a.rhId as string));
    const rhG: Record<string, unknown> = { ...((garde.rh ?? {}) as Record<string, unknown>) };
    rhG.tokensAnciens = [...new Set([...(((rhG.tokensAnciens as string[]) ?? [])), ...jetons])];
    await tx.update(personnel).set({ rh: rhG }).where(eq(personnel.id, garde.id));
    garde = { ...garde, rh: rhG };
  }
}

/** Nombre de journées de pointage d'une fiche du registre (garde-fou de la
 * suppression depuis l'écran Personnel). */
export async function nbPointages(personnelId: number): Promise<number> {
  const [l] = await db.select({ rhId: personnel.rhId }).from(personnel).where(eq(personnel.id, personnelId));
  if (!l?.rhId) return 0;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(rhPointage)
    .where(eq(rhPointage.emp, l.rhId));
  return n;
}

