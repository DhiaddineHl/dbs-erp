import "server-only";
import { gunzipSync } from "node:zlib";
import { eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { personnel, rhAudit, rhMeta, rhPhoto, rhPointage } from "@/lib/db/schema";
import { cleAleatoire } from "@/lib/atelier/cle";
import { assurerIdentites, nomComplet } from "./employes";
import { codeSixChiffres, dateValide, ID_RE, jetonUrl, normBadge } from "./outils";
import { ecrireMeta, ecrirePointages, ligneDepuisRec, type LigneAEcrire } from "./store";

/* Reprise des données de PilotRH dans PilotPro — à faire UNE fois, à la mise
 * en service de la fusion.
 *
 * Deux voies :
 *   - en ligne : PilotPro se connecte au PilotRH encore en service (adresse,
 *     identifiant, mot de passe d'un compte administrateur) et rapatrie tout —
 *     fiches, trois ans de pointage, congés, absences, documents, discipline,
 *     notes et sondages, journal d'audit, réglages de la pointeuse, photos ;
 *   - par fichier : l'export JSON de PilotRH (/api/state?pointages=tout, ou
 *     « Exporter (JSON) »), ou une sauvegarde PilotPro RH (.json.gz).
 *
 * Les fiches sont rapprochées du registre de PilotPro par le MATRICULE (numéro
 * de badge) : une ouvrière déjà connue de la GPAO garde sa fiche, qui reçoit
 * son identifiant RH, son jeton de carte et son code. Les cartes QR déjà
 * imprimées restent donc valables. */

type Donnees = {
  employees?: Record<string, unknown>[];
  settings?: unknown;
  documents?: unknown[];
  conges?: unknown[];
  absences?: unknown[];
  signalements?: unknown[];
  exclus?: unknown[];
  exclus_dates?: Record<string, string>;
  pointages?: Record<string, Record<string, Record<string, unknown>>>;
  discipline?: { entrees?: Record<string, unknown>[]; societe?: unknown; modeles?: unknown; compteurs?: Record<string, number> };
  notes?: unknown[];
  votes?: unknown[];
  audit?: { ts?: string; qui?: string; role?: string; ip?: string; action?: string }[];
  pointeuse?: Record<string, unknown>;
};

export type BilanReprise = {
  fiches: number;
  rattachees: number;
  creees: number;
  pointages: number;
  jours: number;
  conges: number;
  absences: number;
  documents: number;
  discipline: number;
  notes: number;
  sondages: number;
  audit: number;
  photos: number;
};

/** Compteurs de références (« AV-2026 » → 7) déduits des pièces existantes,
 * pour que la prochaine pièce ne reprenne pas un numéro déjà utilisé. */
function compteursDepuis(entrees: Record<string, unknown>[]): Record<string, number> {
  const c: Record<string, number> = {};
  for (const e of entrees) {
    const m = /^([A-Z]+-\d{4})-(\d+)$/.exec(String(e.ref ?? ""));
    if (m) c[m[1]] = Math.max(c[m[1]] ?? 0, Number(m[2]));
  }
  return c;
}

export async function importerDonnees(d: Donnees, remplacer: boolean, par: string, photos?: Map<string, { mime: string; data: Buffer }>): Promise<BilanReprise> {
  const employes = Array.isArray(d.employees) ? d.employees.filter((e) => e && typeof e === "object" && ID_RE.test(String(e.id ?? ""))) : [];
  if (!employes.length) throw new Error("Aucune fiche salarié dans ces données : ce n'est pas un export de PilotRH.");

  const bilan: BilanReprise = { fiches: employes.length, rattachees: 0, creees: 0, pointages: 0, jours: 0, conges: 0, absences: 0, documents: 0, discipline: 0, notes: 0, sondages: 0, audit: 0, photos: 0 };

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(74201)`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(rhPointage);
    if (n > 0 && !remplacer) {
      throw new Error(`Le module RH contient déjà ${n} journée(s) de pointage. Cochez « remplacer » pour repartir entièrement des données de PilotRH.`);
    }
    // On repart d'un module RH vierge : les identifiants attribués d'office aux
    // fiches de PilotPro avant la reprise sont retirés (sinon « E001 » pourrait
    // désigner deux personnes différentes).
    await tx.delete(rhPointage);
    await tx.delete(rhMeta);
    if (photos) await tx.delete(rhPhoto);
    await tx.update(personnel).set({ rhId: null, rh: {} }).where(isNotNull(personnel.rhId));

    const lignes = await tx.select().from(personnel);
    const parMat = new Map<string, (typeof lignes)[number]>();
    for (const l of lignes) parMat.set(normBadge(l.matricule), l);
    const prises = new Set<number>();

    for (const e of employes) {
      const id = String(e.id);
      const mat = String(e.matricule || e.cin || "").trim() || id;
      const rh: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e)) if (!["id", "matricule", "actif"].includes(k)) rh[k] = v;
      if (!rh.token) rh.token = jetonUrl(12);
      if (!rh.pin) rh.pin = codeSixChiffres();
      if (typeof rh.photo === "string" && rh.photo.startsWith("/photos/")) rh.photo = photos?.has(id) ? `/rh/api/photo/${id}` : "";
      const nom = nomComplet(e.nom, e.prenom) || `Badge ${mat}`;
      rh.nomPP = nom;
      const statut = e.actif === false ? "sortie" : undefined;
      const emb = dateValide(e.embauche) ? (e.embauche as string) : null;
      const l = parMat.get(normBadge(mat));
      if (l && !prises.has(l.id)) {
        prises.add(l.id);
        await tx
          .update(personnel)
          .set({
            rhId: id, rh, nom,
            ...(statut ? { statut } : l.statut === "sortie" ? { statut: "active" } : {}),
            ...(emb ? { dateEntree: emb } : {}),
          })
          .where(eq(personnel.id, l.id));
        bilan.rattachees++;
      } else {
        await tx.insert(personnel).values({
          matricule: l ? `${mat}-${id}` : mat,
          nom,
          statut: statut ?? "active",
          dateEntree: emb,
          portailCle: cleAleatoire(),
          rhId: id,
          rh,
        });
        bilan.creees++;
      }
    }

    const blocs: [string, unknown][] = [];
    if (d.settings && typeof d.settings === "object") blocs.push(["settings", d.settings]);
    for (const k of ["documents", "conges", "absences", "signalements", "exclus", "notes", "votes"] as const) {
      if (Array.isArray(d[k])) blocs.push([k, d[k]]);
    }
    if (d.exclus_dates && typeof d.exclus_dates === "object") blocs.push(["exclus_dates", d.exclus_dates]);
    if (d.discipline && typeof d.discipline === "object") {
      const entrees = Array.isArray(d.discipline.entrees) ? d.discipline.entrees : [];
      blocs.push(["discipline", {
        entrees,
        societe: d.discipline.societe ?? {},
        modeles: d.discipline.modeles ?? {},
        compteurs: { ...compteursDepuis(entrees), ...(d.discipline.compteurs ?? {}) },
      }]);
      bilan.discipline = entrees.length;
    }
    if (d.pointeuse && typeof d.pointeuse === "object") {
      const p = d.pointeuse;
      blocs.push(["pointeuse", { reglages: p.reglages ?? {}, rapport: p.rapport ?? {}, etat: p.etat ?? {}, ...(p.cle ? { cle: p.cle } : {}) }]);
    }
    for (const [k, v] of blocs) await ecrireMeta(k, v, tx);
    bilan.documents = (d.documents ?? []).length;
    bilan.conges = (d.conges ?? []).length;
    bilan.absences = (d.absences ?? []).length;
    bilan.notes = (d.notes ?? []).length;
    bilan.sondages = (d.votes ?? []).length;

    const pts = d.pointages ?? {};
    const aEcrire: LigneAEcrire[] = [];
    for (const [jour, recs] of Object.entries(pts)) {
      if (!dateValide(jour) || !recs || typeof recs !== "object") continue;
      bilan.jours++;
      for (const [emp, r] of Object.entries(recs)) {
        if (!ID_RE.test(emp) || !r || typeof r !== "object") continue;
        aEcrire.push(ligneDepuisRec(jour, emp, r, (r.par as string) || par, (r.src as string) ?? null));
      }
    }
    bilan.pointages = await ecrirePointages(aEcrire, tx);

    const audits = (d.audit ?? []).filter((a) => a && a.action);
    for (let i = 0; i < audits.length; i += 1000) {
      await tx.insert(rhAudit).values(
        audits.slice(i, i + 1000).map((a) => {
          const t = a.ts ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(a.ts) ? a.ts : `${a.ts}+01:00`) : new Date();
          return { ts: isNaN(t.getTime()) ? new Date() : t, qui: String(a.qui ?? "").slice(0, 120), role: String(a.role ?? "").slice(0, 40), ip: String(a.ip ?? "").slice(0, 60), action: String(a.action).slice(0, 1000) };
        }),
      );
    }
    bilan.audit = audits.length;

    for (const [emp, p] of photos ?? []) {
      await tx.insert(rhPhoto).values({ emp, mime: p.mime, data: p.data }).onConflictDoNothing();
      bilan.photos++;
    }
    await tx.insert(rhAudit).values({ qui: par, action: `Reprise des données PilotRH : ${bilan.fiches} fiches (${bilan.rattachees} rattachées au registre, ${bilan.creees} créées), ${bilan.pointages} pointages` });
  });
  // les personnes connues de PilotPro seulement reçoivent leur identité RH
  await assurerIdentites();
  return bilan;
}

/* ─────────── voie en ligne ─────────── */

async function appel(base: string, chemin: string, cookie: string, init: RequestInit = {}) {
  const r = await fetch(base + chemin, {
    ...init,
    headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
    redirect: "manual",
    signal: AbortSignal.timeout(180_000),
  });
  return r;
}

export async function repriseDepuisPilotRH(url: string, login: string, password: string, remplacer: boolean, par: string) {
  let base = url.trim().replace(/\/+$/, "");
  if (!base) throw new Error("Adresse de PilotRH manquante");
  if (!/^https?:\/\//i.test(base)) base = "https://" + base;
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    throw new Error("Adresse de PilotRH invalide");
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Adresse de PilotRH invalide");
  base = u.origin;

  const r = await appel(base, "/api/login", "", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ login, password }),
  }).catch((e) => {
    throw new Error(`PilotRH injoignable à ${base} : ${e instanceof Error ? e.message : e}`);
  });
  if (r.status === 401) throw new Error("PilotRH refuse l'identifiant ou le mot de passe.");
  if (r.status === 429) throw new Error("PilotRH bloque les connexions (trop de tentatives) : patientez quelques minutes.");
  if (!r.ok) throw new Error(`PilotRH a répondu ${r.status} à la connexion — est-ce bien l'adresse de PilotRH ?`);
  const set = r.headers.getSetCookie?.() ?? [r.headers.get("set-cookie") ?? ""];
  const sess = set.map((c) => c.split(";")[0]).find((c) => c.startsWith("pilotrh_sess="));
  if (!sess) throw new Error("PilotRH n'a pas ouvert de session : vérifiez l'adresse.");
  const lire = async <T>(chemin: string, facultatif = false): Promise<T | null> => {
    const x = await appel(base, chemin, sess);
    if (!x.ok) {
      if (facultatif) return null;
      throw new Error(`Lecture de ${chemin} sur PilotRH : erreur ${x.status}`);
    }
    return (await x.json()) as T;
  };
  const etat = await lire<Donnees>("/api/state?pointages=tout");
  if (!etat) throw new Error("PilotRH n'a rien renvoyé");
  const disc = await lire<Donnees["discipline"]>("/api/discipline", true);
  const coms = await lire<{ notes?: unknown[]; votes?: unknown[] }>("/api/coms", true);
  const audit = await lire<Donnees["audit"]>("/api/audit?limit=500", true);
  const ptz = await lire<Record<string, unknown>>("/api/pointeuse", true);
  const photos = new Map<string, { mime: string; data: Buffer }>();
  for (const e of etat.employees ?? []) {
    const ph = String(e.photo ?? "");
    if (!ph.startsWith("/photos/")) continue;
    try {
      const x = await appel(base, ph, sess);
      if (!x.ok) continue;
      const data = Buffer.from(await x.arrayBuffer());
      if (data.length && data.length < 8 * 1024 * 1024) photos.set(String(e.id), { mime: x.headers.get("content-type") || "image/jpeg", data });
    } catch {
      /* une photo manquante n'arrête pas la reprise */
    }
  }
  const donnees: Donnees = {
    ...etat,
    discipline: disc ?? undefined,
    // /api/coms renvoie le plus récent en premier : on remet l'ordre d'origine
    notes: coms?.notes ? [...coms.notes].reverse() : undefined,
    votes: coms?.votes ? [...coms.votes].reverse() : undefined,
    audit: audit ? [...audit].reverse() : undefined,
    pointeuse: ptz ? { reglages: ptz.reglages, rapport: ptz.rapport, etat: ptz.etat } : undefined,
  };
  const bilan = await importerDonnees(donnees, remplacer, par, photos);
  return { ok: true, bilan, source: base };
}

/* ─────────── voie fichier ─────────── */

export async function repriseDepuisFichier(nom: string, data: Buffer, remplacer: boolean, par: string) {
  let brut = data;
  if (data[0] === 0x1f && data[1] === 0x8b) brut = gunzipSync(data);
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(brut.toString("utf8"));
  } catch {
    throw new Error(`${nom || "Ce fichier"} n'est pas un fichier JSON lisible.`);
  }
  const s = (d.state && typeof d.state === "object" ? { ...(d.state as object), ...d } : d) as Donnees & { coms?: { notes?: unknown[]; votes?: unknown[] } };
  if (s.coms && !s.notes) s.notes = s.coms.notes ? [...s.coms.notes].reverse() : undefined;
  if (s.coms && !s.votes) s.votes = s.coms.votes ? [...s.coms.votes].reverse() : undefined;
  const bilan = await importerDonnees(s, remplacer, par);
  return { ok: true, bilan, source: nom };
}
