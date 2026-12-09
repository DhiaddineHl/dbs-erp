import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { personnel, rhPhoto, rhPointage, user as userTable } from "@/lib/db/schema";
import { listRoles } from "@/lib/services/permissions";
import { basePortail } from "@/lib/services/portail";
import { cleAgentValide, fixerNiveau, identifier, ipDe, niveauxParRole, NIVEAUX, type Acteur, type NiveauRh } from "./contexte";
import { lireComs, modifierNotes, modifierVotes, nouveauVote, nouvelleNote } from "./coms";
import {
  assurerIdentites, enregistrerEmployes, ErreurRh, ligneParRhId, listerEmployes, modifierEmploye, supprimerEmploye,
} from "./employes";
import { routeEspace } from "./espace";
import { genererLettresAbsence } from "./absences-48h-db";
import * as fiches from "./fiches";
import { assemblerPunches, DU_DEFAUT, fusionnerAssemble } from "./import";
import { lireMdb } from "./mdb";
import { kitAgent } from "./kit";
import { cartesQrPdf, rapportPdf } from "./pdf";
import { blocPointeuse, noterAgent, noterContact, noterRapport, reglagesPointeuse, resumePointeuse, silenceH } from "./pointeuse";
import { repriseDepuisFichier, repriseDepuisPilotRH } from "./reprise";
import { faireSauvegarde, listerSauvegardes, lireSauvegarde, sauvegardeAuto } from "./sauvegarde";
import {
  aujourdhui, ajouterJours, codeSixChiffres, dateValide, hexAleatoire, horodatage, ID_RE, jetonUrl, normBadge, txt,
} from "./outils";
import {
  audit, CLES_CLIENT, ecrireMeta, ecrirePointages, ligneDepuisRec, lireAudit, lireMeta, lireMetas, lirePointages,
  modifierMeta, moisClos,
} from "./store";

/* L'API de l'ex-PilotRH, servie par PilotPro sous /rh/api/…
 *
 * Mêmes chemins, mêmes corps de requête, mêmes réponses : les écrans RH
 * (public/rh-app) et l'agent d'usine fonctionnent sans changement de logique.
 * Ce qui change est dessous : les données sont dans PostgreSQL, les fiches
 * sont celles du registre de PilotPro, et l'identité vient de la session
 * PilotPro (plus de comptes PilotRH à part). */

const ROLES_LABELS: Record<NiveauRh, string> = { admin: "Administrateur", rh: "RH", atelier: "Chef d'atelier", lecture: "Lecture seule" };

const json = (d: unknown, status = 200, h: Record<string, string> = {}) =>
  Response.json(d, { status, headers: { "Cache-Control": "no-store", ...h } });
const erreur = (m: string, status = 400) => json({ error: m }, status);

type Ctx = { req: Request; url: URL; chemin: string; a: Acteur; ip: string; agent: boolean };

async function corpsJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    throw new ErreurRh("Corps JSON invalide");
  }
}

const MAX_UPLOAD = Number(process.env.PILOTRH_MAX_UPLOAD_MB || 40) * 1024 * 1024;

async function fichierDe(req: Request, maxMo?: number): Promise<{ nom: string; data: Buffer; champs: FormData }> {
  const fd = await req.formData().catch(() => null);
  if (!fd) throw new ErreurRh("Envoi de fichier invalide");
  const f = fd.get("file");
  if (!f || typeof f === "string") throw new ErreurRh("Aucun fichier reçu");
  const limite = maxMo ? maxMo * 1024 * 1024 : MAX_UPLOAD;
  if (f.size > limite) throw new ErreurRh(`Fichier trop volumineux (limite ${Math.round(limite / 1048576)} Mo)`, 413);
  return { nom: f.name || "", data: Buffer.from(await f.arrayBuffer()), champs: fd };
}

/* ─────────── portier : mêmes règles que le middleware de PilotRH ─────────── */

const RH_PLUS = ["employee/delete", "sync", "import/", "pull-device", "qr-codes.pdf", "backup", "ai", "ocr", "discipline", "reprise"];
const ATELIER_PLUS = ["import-mdb", "punches"];
const ECRITURE = ["pointage", "pointages/bulk", "day", "state", "state-meta", "employee", "punches", "import-mdb"];
const AGENT = ["punches", "import-mdb", "agent/rapport"];
const commence = (c: string, l: string[]) => l.some((x) => c === x || c.startsWith(x.endsWith("/") ? x : x + "/") || (x.endsWith("/") && c.startsWith(x)));

function garde(c: Ctx): Response | null {
  const { chemin, a, req } = c;
  if (chemin === "users" && req.method === "POST" && a.role !== "admin") return erreur("Réservé à l'administrateur", 403);
  if (commence(chemin, RH_PLUS) && !["admin", "rh"].includes(a.role)) return erreur("Action non autorisée pour votre rôle", 403);
  if (commence(chemin, ATELIER_PLUS) && !["admin", "rh", "atelier"].includes(a.role)) return erreur("Action non autorisée pour votre rôle", 403);
  if (a.role === "lecture" && req.method === "POST" && commence(chemin, ECRITURE)) return erreur("Compte en lecture seule", 403);
  return null;
}

const ACTEUR_AGENT: Acteur = { qui: "Pointeuse", role: "atelier", userId: "", login: "agent", rolePilotPro: "" };

export async function traiter(req: Request, morceaux: string[]): Promise<Response> {
  const url = new URL(req.url);
  const chemin = morceaux.map(decodeURIComponent).join("/");
  const ip = ipDe(req);
  try {
    if (chemin === "health") return json({ ok: true });
    const espace = await routeEspace(chemin, req, ip);
    if (espace) return espace;

    let a: Acteur | null = null;
    let agent = false;
    if (AGENT.includes(chemin) && (await cleAgentValide(req))) {
      a = ACTEUR_AGENT;
      agent = true;
    } else {
      const id = await identifier(req);
      if (!id.a) return id.refuse ? erreur("Votre rôle n'a pas accès au module RH", 403) : erreur("non_connecte", 401);
      a = id.a;
    }
    if (chemin === "agent/rapport" && !agent) return erreur("Clé de l'agent refusée", 401);
    const c: Ctx = { req, url, chemin, a, ip, agent };
    const g = garde(c);
    if (g) return g;
    const h = trouver(req.method, chemin);
    if (!h) return erreur("erreur 404", 404);
    return await h(c);
  } catch (e) {
    if (e instanceof ErreurRh) return erreur(e.message, e.statut);
    const ref = hexAleatoire(4);
    console.error(`[rh] erreur non gérée [${ref}] ${req.method} ${chemin}`, e);
    return json({ error: "Erreur interne du serveur", ref }, 500);
  }
}

type H = (c: Ctx) => Promise<Response>;
const ROUTES: { m: string; p: string | RegExp; h: H }[] = [];
const route = (m: string, p: string | RegExp, h: H) => ROUTES.push({ m, p, h });

function trouver(m: string, chemin: string): H | null {
  for (const r of ROUTES) {
    if (r.m !== m) continue;
    if (typeof r.p === "string" ? r.p === chemin : r.p.test(chemin)) return r.h;
  }
  return null;
}

/* ─────────── identité ─────────── */

route("GET", "whoami", async ({ a }) => json({ login: a.login, nom: a.qui, role: a.role, roles: ROLES_LABELS, pilotpro: true }));

/* Les comptes sont ceux de PilotPro. L'écran « Comptes & rôles » du module
 * RH montre, pour chaque rôle PilotPro qui a le module RH, le niveau RH qu'il
 * donne — et l'administrateur peut le changer. */
route("GET", "users", async () => {
  const [roles, niveaux, comptes] = await Promise.all([
    listRoles(),
    niveauxParRole(),
    db.select({ nom: userTable.name, email: userTable.email, role: userTable.role }).from(userTable).orderBy(asc(userTable.name)),
  ]);
  const { getPermMatrix } = await import("@/lib/services/permissions");
  const matrice = await getPermMatrix();
  return json({
    roles: roles.map((r) => ({
      key: r.key,
      label: r.label,
      acces: r.key === "admin" || matrice[r.key]?.rh === true,
      niveau: r.key === "admin" ? "admin" : (niveaux[r.key] ?? "lecture"),
    })),
    comptes: comptes.map((u) => ({ nom: u.nom, email: u.email, role: u.role ?? "" })),
  });
});
route("POST", "users", async (c) => {
  const b = await corpsJson(c.req);
  const role = String(b.role ?? "");
  const niveau = String(b.niveau ?? "") as NiveauRh;
  if (!role || role === "admin") return erreur("Le niveau de l'administrateur ne se change pas");
  if (!NIVEAUX.includes(niveau) || niveau === "admin") return erreur("Niveau inconnu");
  await fixerNiveau(role, niveau);
  await audit(c.a.qui, `Niveau RH du rôle « ${role} » : ${ROLES_LABELS[niveau]}`, c.a.role, c.ip);
  return json({ ok: true });
});
route("POST", "users/delete", async () => erreur("Les comptes se gèrent dans PilotPro (Paramètres → Utilisateurs)."));
route("POST", "logout", async () => json({ ok: true }));

/* ─────────── état ─────────── */

const FENETRE_JOURS = Number(process.env.PILOTRH_STATE_WINDOW_DAYS || 70);

async function etatPublic() {
  await assurerIdentites();
  const [employees, meta] = await Promise.all([listerEmployes(), lireMetas(CLES_CLIENT)]);
  return { employees, ...meta };
}

route("GET", "state", async ({ url }) => {
  void sauvegardeAuto().catch((e) => console.error("[rh] sauvegarde automatique", e));
  const mode = url.searchParams.get("pointages") ?? "fenetre";
  if (!["fenetre", "tout", "aucun"].includes(mode)) return erreur("Paramètre « pointages » invalide");
  const m: Record<string, unknown> = await etatPublic();
  if (mode === "tout") m.pointages = await lirePointages();
  else if (mode === "aucun") {
    m.pointages = {};
    m.fenetre = null;
  } else {
    const au = aujourdhui();
    const du = ajouterJours(au, -FENETRE_JOURS);
    m.pointages = await lirePointages(du, au);
    m.fenetre = { du, au };
  }
  m.pointeuse = await resumePointeuse();
  // absences non justifiées au-delà de 48 h : alerte + lettre recommandée en brouillon
  m.absences48 = await genererLettresAbsence();
  return json(m);
});

route("GET", "absences-48h", async () => json({ cas: await genererLettresAbsence() }));

function validerMeta(b: Record<string, unknown>) {
  for (const k of ["employees", "documents", "conges", "absences", "signalements", "exclus"]) {
    if (k in b && b[k] !== null && b[k] !== undefined && !Array.isArray(b[k])) throw new ErreurRh(`le champ '${k}' doit être une liste`);
  }
  if ("settings" in b && b.settings !== null && b.settings !== undefined && (typeof b.settings !== "object" || Array.isArray(b.settings))) {
    throw new ErreurRh("le champ 'settings' doit être un objet");
  }
}

async function ecrireBlocsClient(b: Record<string, unknown>) {
  validerMeta(b);
  if (Array.isArray(b.employees)) await enregistrerEmployes(b.employees);
  for (const k of CLES_CLIENT) if (k in b && b[k] !== null && b[k] !== undefined) await ecrireMeta(k, b[k]);
}

route("POST", "state", async (c) => {
  const b = await corpsJson(c.req);
  const remplacer = c.url.searchParams.get("remplacer") === "1";
  await ecrireBlocsClient(b);
  const pts = (b.pointages ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
  const lignes = [];
  for (const [d, jour] of Object.entries(pts)) {
    if (!dateValide(d) || !jour || typeof jour !== "object") continue;
    for (const [emp, r] of Object.entries(jour)) if (r && typeof r === "object" && ID_RE.test(emp)) lignes.push(ligneDepuisRec(d, emp, r, c.a.qui));
  }
  if (remplacer) await db.delete(rhPointage);
  const n = await ecrirePointages(lignes);
  await audit(c.a.qui, `${remplacer ? "Restauration complète" : "Import / fusion"} de la base (${n} pointages)`, c.a.role, c.ip);
  return json({ ok: true, pointages: n });
});

route("POST", "state-meta", async (c) => {
  const b = await corpsJson(c.req);
  await ecrireBlocsClient(b);
  await audit(c.a.qui, `Mise à jour des données de référence (${[...CLES_CLIENT, "employees"].filter((k) => k in b).join(", ")})`, c.a.role, c.ip);
  return json({ ok: true });
});

/* ─────────── fiches ─────────── */

route("POST", "employee/delete", async (c) => {
  const b = await corpsJson(c.req);
  const eid = String(b.id ?? "");
  const cible = await supprimerEmploye(eid);
  if (!cible) return erreur("Employée introuvable", 404);
  const badge = String(cible.matricule || cible.cin || "").trim();
  let exclus: string[] = [];
  await modifierMeta<string[]>("exclus", (x) => {
    const s = new Set((x ?? []).map(String));
    if (badge) s.add(badge);
    exclus = [...s].sort();
    return { valeur: exclus, retour: undefined };
  });
  if (badge) await modifierMeta<Record<string, string>>("exclus_dates", (d) => ({ valeur: { ...(d ?? {}), [badge]: aujourdhui() }, retour: undefined }));
  await audit(c.a.qui, `Employée supprimée (démission) · ${cible.prenom ?? ""} ${cible.nom ?? ""} [badge ${badge || "?"}]`, c.a.role, c.ip);
  return json({ ok: true, exclus });
});

route("GET", "employees/modele.xlsx", async (c) => {
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  const actuels = c.url.searchParams.get("actuels") === "1";
  const data = await fiches.modeleXlsx(actuels ? await listerEmployes() : null);
  const nom = actuels ? "fiches_personnel_actuelles.xlsx" : "modele_fiches_personnel.xlsx";
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${nom}"`,
      "Cache-Control": "no-store",
    },
  });
});

route("POST", "employees/import-fiches", async (c) => {
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  const { nom, data, champs } = await fichierDe(c.req, 12);
  const appliquerIt = String(champs.get("appliquer") ?? "0") === "1";
  let lu;
  try {
    lu = await fiches.lireFichier(nom, data);
  } catch (e) {
    return erreur(e instanceof Error ? e.message : String(e));
  }
  if (!lu.lignes.length) return erreur("Aucune ligne à traiter dans ce fichier.");
  await assurerIdentites();
  const employes = await listerEmployes();
  const exclus = await lireMeta<unknown[]>("exclus");
  const rap: Record<string, unknown> = fiches.analyser(employes, exclus, lu.lignes);
  if (appliquerIt) {
    const r = fiches.appliquer(employes, rap as { lignes: fiches.LigneAnalyse[] });
    await enregistrerEmployes(r.touches);
    await assurerIdentites();
    rap.applique = { crees: r.crees, majs: r.majs };
    await audit(c.a.qui, `Import de fiches (${r.crees} créée(s), ${r.majs} mise(s) à jour) depuis ${nom || "?"}`, c.a.role, c.ip);
  }
  rap.inconnues = lu.inconnues;
  rap.fichier = nom;
  return json(rap);
});

route("POST", /^employee\/[^/]+\/photo$/, async (c) => {
  const eid = c.chemin.split("/")[1];
  if (!ID_RE.test(eid)) return erreur("Identifiant employée invalide");
  if (!(await ligneParRhId(eid))) return erreur("Employée introuvable", 404);
  const { data } = await fichierDe(c.req, 8);
  const jpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const png = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!jpeg && !png) return erreur("Format non reconnu — envoyez une image JPEG ou PNG.");
  await db
    .insert(rhPhoto)
    .values({ emp: eid, mime: png ? "image/png" : "image/jpeg", data })
    .onConflictDoUpdate({ target: rhPhoto.emp, set: { mime: png ? "image/png" : "image/jpeg", data, maj: new Date() } });
  const url = `/rh/api/photo/${eid}?v=${Date.now().toString(36)}`;
  await modifierEmploye(eid, (e) => {
    e.photo = url;
  });
  await audit(c.a.qui, `Photo mise à jour · ${eid}`, c.a.role, c.ip);
  return json({ photo: url });
});

route("GET", /^photo\/[^/]+$/, async (c) => {
  const eid = c.chemin.split("/")[1];
  const [p] = await db.select().from(rhPhoto).where(eq(rhPhoto.emp, eid));
  if (!p) return new Response("Introuvable", { status: 404 });
  return new Response(new Uint8Array(p.data), { headers: { "Content-Type": p.mime, "Cache-Control": "private, max-age=86400" } });
});

route("POST", /^employee\/[^/]+\/reset-acces$/, async (c) => {
  const eid = c.chemin.split("/")[1];
  if (!ID_RE.test(eid)) return erreur("Identifiant invalide");
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  let pin = "";
  const l = await modifierEmploye(eid, (e) => {
    e.token = jetonUrl(12);
    e.pin = pin = codeSixChiffres();
    delete e.tokensAnciens;
  });
  if (!l) return erreur("Employée introuvable", 404);
  await audit(c.a.qui, `Accès espace salarié régénéré · ${eid}`, c.a.role, c.ip);
  return json({ ok: true, pin });
});

/* ─────────── pointages ─────────── */

route("POST", "pointage", async (c) => {
  const b = await corpsJson(c.req);
  const d = String(b.date ?? "");
  const emp = String(b.id ?? "");
  if (!dateValide(d)) return erreur("Date invalide");
  if (!ID_RE.test(emp)) return erreur("Identifiant employée invalide");
  const clos = await moisClos([d]);
  if (clos.length) return erreur(`Le mois ${clos[0]} est clôturé : rouvrez-le pour le modifier.`, 409);
  await ecrirePointages([ligneDepuisRec(d, emp, b, c.a.qui, (b.src as string) || "manuel")]);
  const h = b.hM !== undefined && b.hM !== null && b.hM !== "" ? ` · ${b.hM}h saisies` : "";
  await audit(c.a.qui, `Pointage modifié · ${emp} · ${d} (${b.statut} ${b.entree ?? ""}-${b.sortie ?? ""}${h})`, c.a.role, c.ip);
  return json({ ok: true });
});

route("POST", "pointages/bulk", async (c) => {
  const b = await corpsJson(c.req);
  const items = b.recs;
  if (!Array.isArray(items) || !items.length) return erreur("Aucun pointage transmis");
  if (items.length > 20000) return erreur("Trop de lignes en une seule fois (max 20000)");
  const src = (b.src as string) || "manuel";
  const lignes = [];
  const dates: string[] = [];
  for (const it of items as Record<string, unknown>[]) {
    const d = String(it?.date ?? "");
    const emp = String(it?.id ?? "");
    if (!dateValide(d) || !ID_RE.test(emp)) return erreur(`Ligne invalide : date=${JSON.stringify(d)} id=${JSON.stringify(emp)}`);
    dates.push(d);
    lignes.push(ligneDepuisRec(d, emp, it, c.a.qui, (it.src as string) || src));
  }
  const clos = await moisClos(dates);
  if (clos.length) return erreur(`Mois clôturé(s) concerné(s) : ${clos.join(", ")}`, 409);
  const n = await ecrirePointages(lignes);
  await audit(c.a.qui, `${b.motif || "Écriture groupée"} · ${n} pointages sur ${new Set(dates).size} jour(s) [${src}]`, c.a.role, c.ip);
  return json({ ok: true, ecrits: n });
});

route("POST", "day", async (c) => {
  const b = await corpsJson(c.req);
  const d = String(b.date ?? "");
  const recs = (b.recs ?? {}) as Record<string, Record<string, unknown>>;
  if (!dateValide(d)) return erreur("Date invalide");
  const clos = await moisClos([d]);
  if (clos.length) return erreur(`Le mois ${clos[0]} est clôturé.`, 409);
  const lignes = Object.entries(recs)
    .filter(([emp, r]) => ID_RE.test(emp) && r && typeof r === "object")
    .map(([emp, r]) => ligneDepuisRec(d, emp, r, c.a.qui, (r.src as string) || "manuel"));
  await ecrirePointages(lignes);
  await audit(c.a.qui, `Journée créée/mise à jour · ${d} (${lignes.length} employées)`, c.a.role, c.ip);
  return json({ ok: true, ecrits: lignes.length });
});

route("GET", "pointages", async ({ url }) => {
  let frm = url.searchParams.get("frm") ?? "";
  let to = url.searchParams.get("to") ?? "";
  if (!frm || !to) return erreur("Paramètres 'frm' et 'to' obligatoires");
  if (!dateValide(frm) || !dateValide(to)) return erreur("Dates invalides");
  if (to < frm) [frm, to] = [to, frm];
  if ((Date.parse(to) - Date.parse(frm)) / 86400000 > 1500) return erreur("Plage trop large (max ~4 ans)");
  return json(await lirePointages(frm, to));
});

route("GET", "stats/absenteisme", async ({ url }) => {
  const mois = Math.max(1, Math.min(36, Math.trunc(Number(url.searchParams.get("mois") ?? 6)) || 6));
  const t = aujourdhui();
  let y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  const fen: [number, number][] = [];
  for (let i = 0; i < mois; i++) {
    fen.push([y, m]);
    m--;
    if (m === 0) {
      y--;
      m = 12;
    }
  }
  fen.reverse();
  const out = [];
  for (const [yy, mm] of fen) {
    const debut = `${yy}-${String(mm).padStart(2, "0")}-01`;
    let fin = ajouterJours(mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, "0")}-01`, -1);
    if (fin > t) fin = t;
    const [r] = await db
      .select({ tot: sql<number>`count(*)::int`, abs: sql<number>`coalesce(sum(case when ${rhPointage.statut}='absent' then 1 else 0 end),0)::int` })
      .from(rhPointage)
      .where(sql`${rhPointage.d} >= ${debut} and ${rhPointage.d} <= ${fin}`);
    out.push({ mois: `${yy}-${String(mm).padStart(2, "0")}`, taux: r.tot ? Math.round((r.abs * 1000) / r.tot) / 10 : 0, jours: r.tot, absences: r.abs });
  }
  return json(out);
});

route("GET", "audit", async ({ url }) => {
  const n = Math.max(1, Math.min(500, Math.trunc(Number(url.searchParams.get("limit") ?? 50)) || 50));
  return json(await lireAudit(n));
});

/* ─────────── pointeuse ─────────── */

let importEnCours = false;

async function sousVerrou<T>(fn: () => Promise<T>): Promise<T | Response> {
  if (importEnCours) return erreur("Un import est déjà en cours, réessayez dans un instant.", 409);
  importEnCours = true;
  try {
    return await fn();
  } finally {
    importEnCours = false;
  }
}

route("POST", "import-mdb", async (c) => {
  const { data, champs } = await fichierDe(c.req);
  let du = String(champs.get("du") ?? DU_DEFAUT);
  if (!dateValide(du)) du = DU_DEFAUT;
  const au = String(champs.get("au") ?? "");
  return sousVerrou(async () => {
    try {
      const assemble = lireMdb(data, du, dateValide(au) ? au : null);
      const r = await fusionnerAssemble(assemble, c.agent ? "Pointeuse" : c.a.qui);
      await audit(c.a.qui, `Import .mdb (${r.employees} employées, ${r.jours} jours)`, c.a.role, c.ip);
      await noterContact("fichier", { jours: r.jours, employees: r.employees, qui: c.a.qui });
      const rapport = await noterRapport("fichier", r.stats);
      void genererLettresAbsence();
      return json({ ok: true, employees: r.employees, jours: r.jours, rapport });
    } catch (e) {
      console.error("[rh] import .mdb", e);
      return erreur(`Import impossible : ${e instanceof Error ? e.message : e}`);
    }
  });
});

route("POST", "punches", async (c) => {
  const b = await corpsJson(c.req);
  const users = (b.users as Record<string, unknown>[]) ?? [];
  const punches = (b.punches as Record<string, unknown>[]) ?? [];
  if (!Array.isArray(punches) || !punches.length) return erreur("aucun pointage reçu");
  return sousVerrou(async () => {
    try {
      let du = String(b.du ?? "");
      if (!dateValide(du) || du < DU_DEFAUT) du = DU_DEFAUT;
      const au = dateValide(b.au) ? (b.au as string) : null;
      const r = await fusionnerAssemble(assemblerPunches(users, punches, du, au), "Pointeuse");
      await audit("Pointeuse", `Import direct pointeuse · ${punches.length} pointages, ${r.employees} employées`, c.a.role, c.ip);
      await noterContact("agent", { pointages: punches.length, jours: r.jours, employees: r.employees, qui: c.a.qui });
      const rap = await noterRapport("agent", r.stats);
      // chaque remontée de la pointeuse relance la détection : l'alerte et la
      // lettre sont prêtes même si personne n'a ouvert le module RH
      void genererLettresAbsence();
      return json({
        ok: true, employees: r.employees, jours: r.jours,
        nouvelles: (rap.nouvelles as unknown[]).length, ignores: (rap.ignores as unknown[]).length,
      });
    } catch (e) {
      console.error("[rh] import direct", e);
      await noterContact("agent", { erreur: e, qui: c.a.qui });
      return erreur(`Import impossible : ${e instanceof Error ? e.message : e}`);
    }
  });
});

route("POST", "sync", async () =>
  json({ error: "Aucun dossier .mdb surveillé : PilotPro est en ligne. La remontée automatique passe par l'agent d'usine (Sécurité & accès → Pointeuse), ou importez le fichier .mdb à la main." }),
);

route("POST", "pull-device", async () =>
  erreur("PilotPro est hébergé en ligne : il ne peut pas joindre la pointeuse sur le réseau de l'usine. Installez l'agent d'usine (Sécurité & accès → Pointeuse → Télécharger le kit).", 403),
);

route("GET", "pointeuse", async (c) => {
  const p = await blocPointeuse();
  const etat = p.etat ?? {};
  if (!["admin", "rh"].includes(c.a.role)) {
    return json({ reglages: {}, etat, silence_h: silenceH(etat), peut_modifier: false, lecture_directe_possible: false, mdb_path: "", sync: {}, url_publique: "" });
  }
  return json({
    reglages: await reglagesPointeuse(),
    etat,
    silence_h: silenceH(etat),
    lecture_directe_possible: false,
    mdb_path: "",
    sync: {},
    url_publique: (await basePortail()) + "/rh",
    peut_modifier: true,
    cle_creee: !!p.cle,
    rapport: p.rapport ?? {},
  });
});

route("POST", "pointeuse", async (c) => {
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  const b = await corpsJson(c.req);
  const r = await reglagesPointeuse();
  const ip = String(b.ip || r.ip).trim();
  if (ip && !/^(\d{1,3})(\.\d{1,3}){3}$/.test(ip) && !/^[0-9a-f:]+$/i.test(ip)) return erreur(`Adresse IP invalide : « ${ip} ». Exemple attendu : 192.168.1.201`);
  if (/^(\d{1,3})(\.\d{1,3}){3}$/.test(ip) && ip.split(".").some((x) => Number(x) > 255)) return erreur(`Adresse IP invalide : « ${ip} ». Exemple attendu : 192.168.1.201`);
  const num = (v: unknown, d: number) => (v === undefined || v === null || v === "" || v === 0 ? d : Number(v));
  const port = num(b.port, r.port), mdp = Number(b.motdepasse || 0), inter = num(b.intervalle, r.intervalle), alerte = num(b.alerte_h, r.alerte_h);
  if (![port, mdp, inter, alerte].every((x) => Number.isInteger(x))) return erreur("Port, mot de passe, intervalle et délai d'alerte doivent être des nombres.");
  if (port !== 4370 && port !== 4371) return erreur("Port inattendu pour une pointeuse ZKTeco (4370 par défaut).");
  if (inter < 5 || inter > 1440) return erreur("L'intervalle doit être compris entre 5 minutes et 24 heures.");
  if (alerte < 1 || alerte > 240) return erreur("Le délai d'alerte doit être compris entre 1 et 240 heures.");
  await modifierMeta<Record<string, unknown>>("pointeuse", (p) => {
    p.reglages = { ip, port, motdepasse: mdp, intervalle: inter, alerte_h: alerte, note: txt(b.note, 200) };
    return { valeur: p, retour: undefined };
  });
  await audit(c.a.qui, `Réglages de la pointeuse modifiés (${ip}:${port}, toutes les ${inter} min)`, c.a.role, c.ip);
  return json({ ok: true, reglages: await reglagesPointeuse() });
});

route("POST", "pointeuse/cle", async (c) => {
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  await modifierMeta<Record<string, unknown>>("pointeuse", (p) => ({ valeur: { ...p, cle: jetonUrl(24) }, retour: undefined }));
  await audit(c.a.qui, "Clé de l'agent de la pointeuse renouvelée", c.a.role, c.ip);
  return json({ ok: true });
});

route("GET", "pointeuse/kit.zip", async (c) => {
  if (!["admin", "rh"].includes(c.a.role)) return erreur("Réservé aux RH", 403);
  const base = await basePortail();
  if (!base) return erreur("Adresse publique du serveur inconnue : renseignez-la dans « QR rendement » (adresse du portail).");
  const cle = await modifierMeta<Record<string, unknown>, string>("pointeuse", (p) => {
    if (p.cle) return { retour: String(p.cle) };
    const k = jetonUrl(24);
    return { valeur: { ...p, cle: k }, retour: k };
  });
  const zip = await kitAgent(base.replace(/\/+$/, "") + "/rh", cle);
  await audit(c.a.qui, "Kit de l'agent de la pointeuse téléchargé", c.a.role, c.ip);
  return new Response(new Uint8Array(zip), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="PilotRH_Agent.zip"', "Cache-Control": "no-store" },
  });
});

route("POST", "agent/rapport", async (c) => {
  let b: Record<string, unknown> = {};
  try {
    b = await corpsJson(c.req);
  } catch {
    b = {};
  }
  await noterAgent(b, c.ip);
  const r = await reglagesPointeuse();
  return json({ ok: true, heure_serveur: horodatage(), reglages: { ip: r.ip, port: r.port, motdepasse: r.motdepasse, intervalle: r.intervalle } });
});

route("POST", "import/reintegrer", async (c) => {
  const b = await corpsJson(c.req);
  const badge = String(b.badge ?? "").trim();
  const nom = String(b.nom ?? "").replace(/[<>\r\n\t]/g, " ").trim().slice(0, 80);
  if (!badge || normBadge(badge) === "0") return erreur("Badge manquant");
  const nb = normBadge(badge);
  const employes = await listerEmployes();
  if (employes.some((e) => [e.matricule, e.cin].some((x) => x !== undefined && x !== null && x !== "" && normBadge(x) === nb))) {
    return erreur("Une fiche porte déjà ce badge.", 409);
  }
  let n = 0;
  for (const l of await db.select({ r: personnel.rhId }).from(personnel)) {
    const x = /^E(\d+)$/.exec(l.r ?? "");
    if (x) n = Math.max(n, Number(x[1]));
  }
  const eid = "E" + String(n + 1).padStart(3, "0");
  const [prenom, ...reste] = nom.split(" ");
  // matricule encore porté par une fiche sortie : libéré
  const [occupe] = await db.select().from(personnel).where(eq(personnel.matricule, badge));
  if (occupe) await db.update(personnel).set({ matricule: `ANC-${occupe.matricule}-${occupe.rhId ?? occupe.id}` }).where(eq(personnel.id, occupe.id));
  await enregistrerEmployes([
    {
      id: eid, prenom: reste.length ? prenom : "", nom: reste.join(" ") || nom || `Badge ${badge}`,
      poste: "Couturière piqueuse", categorie: "Ouvrier", service: "Couture", atelier: "Atelier A", contrat: "CDI",
      embauche: String(b.depuis ?? "").slice(0, 10), naissance: "", famille: "", enfants: 0, niveau: "", email: "", tel: "",
      adresse: "", salaire: 0, cin: badge, matricule: badge, sexe: "F", responsable: "", actif: true, aCompleter: true,
    },
  ]);
  await modifierMeta<string[]>("exclus", (x) => ({ valeur: (x ?? []).filter((y) => normBadge(y) !== nb), retour: undefined }));
  await modifierMeta<Record<string, unknown>>("pointeuse", (p) => {
    const rap = { ...((p.rapport ?? {}) as Record<string, unknown>) };
    rap.ignores = ((rap.ignores as { badge?: string }[]) ?? []).filter((x) => normBadge(x.badge) !== nb);
    return { valeur: { ...p, rapport: rap }, retour: undefined };
  });
  await assurerIdentites();
  await audit(c.a.qui, `Badge ${badge} réintégré depuis le rapport d'import : fiche ${eid} créée`, c.a.role, c.ip);
  return json({ ok: true, id: eid });
});

route("POST", "import/vu", async () => {
  await modifierMeta<Record<string, unknown>>("pointeuse", (p) => {
    const rap = { ...((p.rapport ?? {}) as Record<string, unknown>), nouvelles: [] };
    return { valeur: { ...p, rapport: rap }, retour: undefined };
  });
  return json({ ok: true });
});

/* ─────────── dossiers disciplinaires ─────────── */

const DISC_TYPES: Record<string, string> = {
  questionnaire: "Q", observation: "OB", avertissement: "AV", blame: "BL", miseapied: "MP", reprise: "RT", convocation: "CV", pv: "PV",
  recommandee: "LR",
};
const DISC_STATUTS = ["brouillon", "remis", "signe", "refus", "classe"];
type Disc = { entrees: Record<string, unknown>[]; societe: Record<string, string>; modeles: Record<string, string>; compteurs: Record<string, number> };
const discNorm = (m: Partial<Disc> | null | undefined): Disc => ({
  entrees: [...(m?.entrees ?? [])], societe: { ...(m?.societe ?? {}) }, modeles: { ...(m?.modeles ?? {}) }, compteurs: { ...(m?.compteurs ?? {}) },
});

route("GET", "discipline", async () => {
  const d = discNorm(await lireMeta<Disc>("discipline"));
  return json({ entrees: d.entrees, societe: d.societe, modeles: d.modeles });
});

route("POST", "discipline", async (c) => {
  const b = await corpsJson(c.req);
  const typ = String(b.type ?? "");
  const emp = String(b.emp ?? "");
  const date = String(b.date ?? "");
  if (!(typ in DISC_TYPES)) return erreur("Type de document inconnu");
  if (!ID_RE.test(emp)) return erreur("Salarié(e) non précisé(e)");
  if (!dateValide(date)) return erreur("Date du document invalide");
  const statut = String(b.statut || "brouillon");
  if (!DISC_STATUTS.includes(statut)) return erreur("Statut inconnu");
  const jn = Number(b.jours || 0);
  if (!Number.isFinite(jn)) return erreur("Le nombre de jours doit être un nombre");
  const jours = Math.max(0, Math.min(30, Math.trunc(jn)));
  for (const k of ["date_faits", "du", "au", "remis_le"]) if (b[k] && !dateValide(String(b[k]))) return erreur(`Date invalide (${k})`);
  const existeEmp = !!(await ligneParRhId(emp));
  const res = await modifierMeta<Disc, Response | { e: Record<string, unknown>; existant: boolean }>("discipline", (brut) => {
    const d = discNorm(brut);
    const existant = b.id ? d.entrees.find((x) => x.id === b.id) : undefined;
    if (b.id && !existant) return { retour: erreur("Pièce introuvable (supprimée entre-temps ?)", 404) };
    if (existant && existant.emp !== emp) return { retour: erreur("Une pièce ne peut pas changer de salarié(e)") };
    const e: Record<string, unknown> = { ...(existant ?? {}) };
    if (!existant) {
      if (!existeEmp) return { retour: erreur("Salarié(e) introuvable", 404) };
      const cle = `${DISC_TYPES[typ]}-${date.slice(0, 4)}`;
      d.compteurs[cle] = Math.trunc(Number(d.compteurs[cle] || 0)) + 1;
      Object.assign(e, { id: "D" + hexAleatoire(5), emp, type: typ, ref: `${cle}-${String(d.compteurs[cle]).padStart(3, "0")}`, cree_le: horodatage(), cree_par: c.a.qui });
    }
    const dh = String(b.delai_h ?? "0");
    Object.assign(e, {
      date, statut, jours, motif: txt(b.motif, 40), date_faits: txt(b.date_faits, 10), du: txt(b.du, 10), au: txt(b.au, 10),
      delai_h: /^\d+$/.test(dh) ? Math.max(0, Math.min(240, Number(dh))) : 0,
      faits: txt(b.faits, 4000), corps: txt(b.corps, 12000), reponse: txt(b.reponse, 4000), note: txt(b.note, 1000),
      suite_de: txt(b.suite_de, 20), remis_le: txt(b.remis_le, 10), maj_le: horodatage(), maj_par: c.a.qui,
    });
    if (existant) d.entrees = d.entrees.map((x) => (x.id === e.id ? e : x));
    else d.entrees.push(e);
    return { valeur: d, retour: { e, existant: !!existant } };
  });
  if (res instanceof Response) return res;
  await audit(c.a.qui, `Dossier disciplinaire : ${res.e.ref} ${res.existant ? "modifié" : "créé"} (${emp}, statut ${statut})`, c.a.role, c.ip);
  return json({ ok: true, entree: res.e });
});

route("POST", "discipline/supprimer", async (c) => {
  const b = await corpsJson(c.req);
  const res = await modifierMeta<Disc, Response | Record<string, unknown>>("discipline", (brut) => {
    const d = discNorm(brut);
    const cible = d.entrees.find((x) => x.id === b.id);
    if (!cible) return { retour: erreur("Pièce introuvable", 404) };
    if (cible.statut !== "brouillon" && c.a.role !== "admin") {
      return { retour: erreur("Une pièce déjà remise ne peut être supprimée que par l'administrateur. Vous pouvez la classer sans suite.", 403) };
    }
    d.entrees = d.entrees.filter((x) => x.id !== cible.id);
    return { valeur: d, retour: cible };
  });
  if (res instanceof Response) return res;
  await audit(c.a.qui, `Dossier disciplinaire : ${res.ref} supprimé (${res.emp})`, c.a.role, c.ip);
  return json({ ok: true });
});

route("POST", "discipline/reglages", async (c) => {
  const b = await corpsJson(c.req);
  const d = await modifierMeta<Disc, Disc>("discipline", (brut) => {
    const x = discNorm(brut);
    if (b.societe && typeof b.societe === "object") {
      const s = b.societe as Record<string, unknown>;
      x.societe = Object.fromEntries(
        ["nom", "nomAr", "adresse", "adresseAr", "ville", "villeAr", "representant", "representantAr", "qualiteAr", "mf"].map((k) => [k, txt(s[k], 200)]),
      );
    }
    if (b.modeles && typeof b.modeles === "object") {
      for (const [k, v] of Object.entries(b.modeles as Record<string, unknown>)) {
        if (!(k in DISC_TYPES)) continue;
        if (v) x.modeles[k] = txt(v, 12000);
        else delete x.modeles[k];
      }
    }
    return { valeur: x, retour: x };
  });
  await audit(c.a.qui, "Dossier disciplinaire : en-tête ou modèles modifiés", c.a.role, c.ip);
  return json({ ok: true, societe: d.societe, modeles: d.modeles });
});

/* ─────────── notes de service & sondages ─────────── */

route("GET", "coms", async () => {
  const { notes, votes } = await lireComs();
  return json({ notes: [...notes].reverse(), votes: [...votes].reverse() });
});
route("POST", "coms/note", async (c) => {
  const n = nouvelleNote(await corpsJson(c.req), c.a.qui);
  if (typeof n === "string") return erreur(n);
  await modifierNotes((notes) => ({ valeur: [...notes, n], retour: undefined }));
  await audit(c.a.qui, `Note de service publiée · ${n.titre}`, c.a.role, c.ip);
  return json({ ok: true });
});
route("POST", "coms/note/delete", async (c) => {
  const b = await corpsJson(c.req);
  await modifierNotes((notes) => ({ valeur: notes.filter((n) => n.id !== b.id), retour: undefined }));
  await audit(c.a.qui, `Note de service supprimée · ${b.id}`, c.a.role, c.ip);
  return json({ ok: true });
});
route("POST", "coms/note/lu-reponses", async (c) => {
  const b = await corpsJson(c.req);
  await modifierNotes((notes) => {
    for (const n of notes) if (n.id === b.id) for (const r of n.reponses ?? []) r.lu = true;
    return { valeur: notes, retour: undefined };
  });
  return json({ ok: true });
});
route("POST", "coms/vote", async (c) => {
  const v = nouveauVote(await corpsJson(c.req), c.a.qui);
  if (typeof v === "string") return erreur(v);
  await modifierVotes((votes) => ({ valeur: [...votes, v], retour: undefined }));
  await audit(c.a.qui, `Sondage lancé · ${v.question}`, c.a.role, c.ip);
  return json({ ok: true });
});
route("POST", "coms/vote/close", async (c) => {
  const b = await corpsJson(c.req);
  await modifierVotes((votes) => {
    for (const v of votes) if (v.id === b.id) v.ferme = true;
    return { valeur: votes, retour: undefined };
  });
  await audit(c.a.qui, `Sondage clos · ${b.id}`, c.a.role, c.ip);
  return json({ ok: true });
});
route("POST", "coms/vote/delete", async (c) => {
  const b = await corpsJson(c.req);
  await modifierVotes((votes) => ({ valeur: votes.filter((v) => v.id !== b.id), retour: undefined }));
  await audit(c.a.qui, `Sondage supprimé · ${b.id}`, c.a.role, c.ip);
  return json({ ok: true });
});

/* ─────────── documents PDF ─────────── */

const nomFichier = (s: string) => s.replace(/ /g, "_").replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "") || "rapport";
const quandLocal = () => {
  const h = horodatage();
  return `${h.slice(8, 10)}/${h.slice(5, 7)}/${h.slice(0, 4)} ${h.slice(11, 16)}`;
};

route("POST", "report/pdf", async (c) => {
  const b = await corpsJson(c.req);
  const pdf = await rapportPdf(b as Parameters<typeof rapportPdf>[0], c.a.qui, quandLocal());
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nomFichier(String(b.title || "rapport"))}.pdf"`, "Cache-Control": "no-store" },
  });
});

route("GET", "qr-codes.pdf", async (c) => {
  const avecCodes = c.url.searchParams.get("codes") === "1";
  await assurerIdentites();
  const base = (await basePortail()).replace(/\/+$/, "");
  const emps = (await listerEmployes())
    .filter((e) => e.actif !== false)
    .sort((x, y) => `${x.nom ?? ""} ${x.prenom ?? ""}`.localeCompare(`${y.nom ?? ""} ${y.prenom ?? ""}`, "fr"));
  const pdf = await cartesQrPdf(
    emps.map((e) => ({
      nom: `${e.prenom ?? ""} ${e.nom ?? ""}`.trim(),
      matricule: String(e.matricule || e.cin || e.id),
      url: `${base}/moi?t=${encodeURIComponent(String(e.token ?? ""))}`,
      pin: String(e.pin ?? ""),
    })),
    avecCodes,
  );
  await audit(c.a.qui, `Génération du PDF des QR codes${avecCodes ? " AVEC les codes" : ""}`, c.a.role, c.ip);
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="cartes_personnel.pdf"', "Cache-Control": "no-store" },
  });
});

/* ─────────── assistant IA ─────────── */

const QUOTA_IA = Number(process.env.PILOTRH_AI_QUOTA || 40);
const quotas = new Map<string, number>();
function quotaOk(cle: string) {
  const h = Math.floor(Date.now() / 3_600_000);
  for (const k of quotas.keys()) if (!k.endsWith(`|${h}`)) quotas.delete(k);
  const k = `${cle}|${h}`;
  quotas.set(k, (quotas.get(k) ?? 0) + 1);
  return (quotas.get(k) ?? 0) <= QUOTA_IA;
}

async function anthropic(payload: Record<string, unknown>): Promise<string> {
  const cle = process.env.ANTHROPIC_API_KEY;
  if (!cle) throw new Error("ANTHROPIC_API_KEY non configurée");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": cle, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.PILOTRH_MODEL || "claude-sonnet-4-6", max_tokens: 1024, ...payload }),
    signal: AbortSignal.timeout(120_000),
  });
  const d = (await r.json().catch(() => ({}))) as { content?: { type: string; text?: string }[] };
  if (r.status >= 400) throw new Error(`Le service d'IA a refusé la requête (${r.status}).`);
  return (d.content ?? []).filter((x) => x.type === "text").map((x) => x.text ?? "").join("");
}

route("POST", "ai", async (c) => {
  const b = await corpsJson(c.req);
  if (!quotaOk(c.a.qui)) return erreur(`Quota d'assistance IA atteint pour cette heure (${QUOTA_IA} requêtes).`, 429);
  const msgs = b.messages;
  if (!Array.isArray(msgs) || !msgs.length) return erreur("Aucune question transmise");
  const total = msgs.reduce((t: number, m: { content?: unknown }) => t + String(m?.content ?? "").length, 0) + String(b.system ?? "").length;
  if (total > 120000) return erreur("Question trop volumineuse");
  try {
    return json({ text: await anthropic({ system: String(b.system ?? ""), messages: msgs }) });
  } catch (e) {
    return erreur(e instanceof Error ? e.message : String(e), 503);
  }
});

route("POST", "ocr", async (c) => {
  if (!quotaOk(c.a.qui)) return erreur("Quota de lecture automatique atteint pour cette heure.", 429);
  const { nom, data, champs } = await fichierDe(c.req, 12);
  const names = String(champs.get("names") ?? "");
  const pdf = nom.toLowerCase().endsWith(".pdf");
  const f = champs.get("file") as File;
  const media = pdf ? "application/pdf" : f.type || "image/jpeg";
  const sys =
    "Tu es un moteur OCR RH (usine textile tunisienne). Réponds UNIQUEMENT en JSON strict, sans markdown: {type, nom, date_debut(YYYY-MM-DD), date_fin, resume, employee_match}. employee_match = le nom le plus proche parmi: " +
    names.slice(0, 8000);
  try {
    const text = await anthropic({
      system: sys,
      messages: [{ role: "user", content: [{ type: pdf ? "document" : "image", source: { type: "base64", media_type: media, data: data.toString("base64") } }, { type: "text", text: "Analyse ce document RH." }] }],
    });
    await audit(c.a.qui, `Document analysé par IA (${(nom || "?").slice(0, 80)})`, c.a.role, c.ip);
    return json({ text });
  } catch (e) {
    return erreur(e instanceof Error ? e.message : String(e), 503);
  }
});

/* ─────────── sauvegardes & reprise ─────────── */

route("GET", "health/detail", async () => {
  const [{ e }] = await db.select({ e: sql<number>`count(*)::int` }).from(personnel).where(sql`${personnel.rhId} is not null`);
  const [{ n }] = await db.select({ n: sql<number>`count(distinct d)::int` }).from(rhPointage);
  const s = await listerSauvegardes();
  return json({ ok: true, employees: e, jours_pointage: n, ia: !!process.env.ANTHROPIC_API_KEY, base: "postgresql", sauvegardes: s.length, derniere_sauvegarde: s[0]?.fichier ?? null });
});

route("GET", "backups", async () => json({ dossier: "base PostgreSQL de PilotPro", conserve: 30, sauvegardes: await listerSauvegardes() }));

route("POST", "backup/now", async (c) => {
  const info = await faireSauvegarde("manuel");
  await audit(c.a.qui, `Sauvegarde manuelle · ${info.fichier}`, c.a.role, c.ip);
  return json(info);
});

route("GET", /^backup\/\d+$/, async (c) => {
  const s = await lireSauvegarde(Number(c.chemin.split("/")[1]));
  if (!s) return erreur("Sauvegarde introuvable", 404);
  return new Response(new Uint8Array(s.contenu), {
    headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${s.fichier}"`, "Cache-Control": "no-store" },
  });
});

route("POST", "reprise/pilotrh", async (c) => {
  if (c.a.role !== "admin") return erreur("Réservé à l'administrateur", 403);
  const b = await corpsJson(c.req);
  const r = await repriseDepuisPilotRH(String(b.url ?? ""), String(b.login ?? ""), String(b.password ?? ""), !!b.remplacer, c.a.qui);
  await audit(c.a.qui, `Reprise des données PilotRH depuis ${String(b.url ?? "")} : ${JSON.stringify(r.bilan)}`, c.a.role, c.ip);
  return json(r);
});

route("POST", "reprise/fichier", async (c) => {
  if (c.a.role !== "admin") return erreur("Réservé à l'administrateur", 403);
  const { nom, data, champs } = await fichierDe(c.req, 200);
  const r = await repriseDepuisFichier(nom, data, String(champs.get("remplacer") ?? "") === "1", c.a.qui);
  await audit(c.a.qui, `Reprise des données PilotRH depuis le fichier ${nom} : ${JSON.stringify(r.bilan)}`, c.a.role, c.ip);
  return json(r);
});
