/* PilotPro — version installée sur un ordinateur (Windows).
 *
 * Ce programme fait tourner, sur le PC, ce que le serveur en ligne fait
 * tourner : une base PostgreSQL privée, le serveur PilotPro, et les
 * SAUVEGARDES automatiques. Il est appelé par les raccourcis :
 *
 *   lanceur demarrer     démarre (base + serveur), ouvre le navigateur
 *   lanceur arreter      arrêt propre (avec sauvegarde)
 *   lanceur sauvegarder  sauvegarde immédiate
 *   lanceur restaurer    remet une sauvegarde (après avoir sauvegardé l'état actuel)
 *
 * Dossiers (sous le dossier d'installation) :
 *   systeme\      programme (remplacé à chaque mise à jour)
 *   Donnees\      base PostgreSQL, fichiers joints, journaux, réglages
 *   Sauvegardes\  une sauvegarde complète par dossier daté
 * Donnees\ et Sauvegardes\ ne sont JAMAIS effacés par l'installateur ni par
 * la désinstallation. */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync,
} from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import pg from "pg";
import { from as copyFrom, to as copyTo } from "pg-copy-streams";

const WIN = process.platform === "win32";
const EXE = WIN ? ".exe" : "";

/* ─────────── chemins ─────────── */

const SYSTEME = path.resolve(__dirname);
const RACINE = process.env.PILOTPRO_RACINE || path.resolve(SYSTEME, "..");
const APP = path.join(SYSTEME, "app");
const PGBIN = path.join(SYSTEME, "pgsql", "bin");
const NODE = process.execPath;
const DONNEES = path.join(RACINE, "Donnees");
const BASE = path.join(DONNEES, "base-postgres");
const FICHIERS = path.join(DONNEES, "fichiers");
const JOURNAUX = path.join(DONNEES, "journaux");
const CONFIG = path.join(DONNEES, "reglages.json");
const PIDFILE = path.join(DONNEES, "pilotpro.pid");
const DEMANDE_ARRET = path.join(DONNEES, "arret.demande");
const SAUVEGARDES = path.join(RACINE, "Sauvegardes");
const PRODUIT = readProduit();
const NOM_BASE = "pilotpro";
const UTIL = "pilotpro";

function readProduit(): { nom: string } {
  try {
    return JSON.parse(readFileSync(path.join(SYSTEME, "produit.json"), "utf8"));
  } catch {
    return { nom: "PilotPro" };
  }
}

type Reglages = { secret: string; portWeb: number; portBase: number; derniereSauvegarde?: string };

function reglages(): Reglages {
  mkdirSync(DONNEES, { recursive: true });
  if (existsSync(CONFIG)) return JSON.parse(readFileSync(CONFIG, "utf8"));
  const r: Reglages = { secret: randomBytes(32).toString("hex"), portWeb: 3000, portBase: 54329 };
  writeFileSync(CONFIG, JSON.stringify(r, null, 2));
  return r;
}
function ecrireReglages(r: Reglages) {
  writeFileSync(CONFIG, JSON.stringify(r, null, 2));
}

/* ─────────── journal console + fichier ─────────── */

function heure() {
  return new Date().toLocaleString("fr-FR", { hour12: false });
}
function info(msg: string) {
  const l = `[${heure()}] ${msg}`;
  console.log(l);
  try {
    mkdirSync(JOURNAUX, { recursive: true });
    writeFileSync(path.join(JOURNAUX, "lanceur.log"), l + "\n", { flag: "a" });
  } catch {
    /* journal facultatif */
  }
}

/* ─────────── PostgreSQL ─────────── */

const url = (r: Reglages, base = NOM_BASE) => `postgres://${UTIL}@127.0.0.1:${r.portBase}/${base}`;

function pgOutil(nom: string, args: string[], silencieux = false) {
  const res = spawnSync(path.join(PGBIN, nom + EXE), args, { encoding: "utf8", windowsHide: true, env: { ...process.env, LC_MESSAGES: "C" } });
  if (res.status !== 0 && !silencieux) throw new Error(`${nom} : ${(res.stderr || res.stdout || "").trim() || `code ${res.status}`}`);
  return res;
}

function portLibre(port: number): Promise<boolean> {
  return new Promise((ok) => {
    const s = net.createServer();
    s.once("error", () => ok(false));
    s.once("listening", () => s.close(() => ok(true)));
    s.listen(port, "127.0.0.1");
  });
}
async function premierPortLibre(depart: number): Promise<number> {
  for (let p = depart; p < depart + 50; p++) if (await portLibre(p)) return p;
  throw new Error(`Aucun port libre à partir de ${depart}`);
}

function baseInitialisee() {
  return existsSync(path.join(BASE, "PG_VERSION"));
}

async function baseRepond(r: Reglages): Promise<boolean> {
  const c = new pg.Client({ connectionString: url(r, "postgres"), connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    return false;
  }
}

/** Démarre PostgreSQL (initialise la base au tout premier lancement). */
async function demarrerBase(r: Reglages): Promise<boolean> {
  mkdirSync(JOURNAUX, { recursive: true });
  if (!baseInitialisee()) {
    info("Premier lancement : création de la base de données…");
    mkdirSync(BASE, { recursive: true });
    pgOutil("initdb", ["-D", BASE, "-U", UTIL, "-A", "trust", "-E", "UTF8", "--no-locale"]);
  }
  if (await baseRepond(r)) return false; // déjà démarrée
  if (!(await portLibre(r.portBase))) {
    r.portBase = await premierPortLibre(r.portBase + 1);
    ecrireReglages(r);
  }
  info("Démarrage de la base de données…");
  /* Sous Windows, PostgreSQL hérite des canaux de pg_ctl : les lire ferait
   * attendre le lanceur jusqu'à l'arrêt de la base. Sorties ignorées, le
   * diagnostic est dans postgres.log. */
  const journalPg = path.join(JOURNAUX, "postgres.log");
  const res = spawnSync(path.join(PGBIN, "pg_ctl" + EXE), [
    "start", "-D", BASE, "-w", "-t", "120", "-l", journalPg,
    "-o", `-p ${r.portBase} -c listen_addresses=127.0.0.1 -c max_connections=60`,
  ], { stdio: "ignore", windowsHide: true });
  if (res.status !== 0 || !(await baseRepond(r))) {
    const fin = existsSync(journalPg) ? readFileSync(journalPg, "utf8").trim().split("\n").slice(-8).join("\n") : "";
    throw new Error(`La base de données ne démarre pas (pg_ctl code ${res.status}).\n${fin}`);
  }
  const c = new pg.Client({ connectionString: url(r, "postgres") });
  await c.connect();
  const { rowCount } = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [NOM_BASE]);
  if (!rowCount) await c.query(`CREATE DATABASE ${NOM_BASE} ENCODING 'UTF8' TEMPLATE template0`);
  await c.end();
  return true;
}

function arreterBase() {
  if (!baseInitialisee()) return;
  info("Arrêt de la base de données…");
  spawnSync(path.join(PGBIN, "pg_ctl" + EXE), ["stop", "-D", BASE, "-m", "fast", "-w", "-t", "60"], { stdio: "ignore", windowsHide: true });
}

/* ─────────── migrations, comptes de départ ─────────── */

function executer(script: string, r: Reglages, libelle: string) {
  const res = spawnSync(NODE, [path.join(SYSTEME, script)], {
    cwd: APP, encoding: "utf8", windowsHide: true, env: envServeur(r),
  });
  const sortie = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  if (sortie) writeFileSync(path.join(JOURNAUX, "installation.log"), `[${heure()}] ${libelle}\n${sortie}\n`, { flag: "a" });
  if (res.status !== 0) throw new Error(`${libelle} en échec — voir Donnees\\journaux\\installation.log\n${sortie.slice(-800)}`);
}

function envServeur(r: Reglages): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "production",
    DATABASE_URL: url(r),
    BETTER_AUTH_SECRET: r.secret,
    BETTER_AUTH_URL: `http://localhost:${r.portWeb}`,
    PILOTPRO_FICHIERS: FICHIERS,
    PILOTPRO_BUREAU: "1",
    PORT: String(r.portWeb),
    HOSTNAME: "127.0.0.1",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

/* ─────────── SAUVEGARDE ───────────
 * Une sauvegarde = un dossier daté contenant :
 *   base\<table>.tsv.gz   toutes les tables (COPY, format texte de PostgreSQL)
 *   fichiers\             les fichiers joints (photos, PDF, dossiers techniques)
 *   manifeste.json        tables, colonnes, nombre de lignes, version
 * Les tables sont lues dans UNE transaction (photo cohérente de la base),
 * l'application peut continuer de tourner pendant ce temps.
 * Les fichiers joints ne changent jamais (nommés par leur empreinte) : d'une
 * sauvegarde à l'autre ils sont liés (lien physique), pas recopiés. */

type Manifeste = {
  produit: string;
  date: string;
  motif: string;
  tables: { schema: string; table: string; colonnes: string[]; lignes: number; fichier: string }[];
  fichiers: number;
  migrations: number;
};

const horodate = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}`;
};

function listerFichiers(dossier: string, base = dossier): string[] {
  if (!existsSync(dossier)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dossier, { withFileTypes: true })) {
    const p = path.join(dossier, e.name);
    if (e.isDirectory()) out.push(...listerFichiers(p, base));
    else if (!e.name.endsWith(".tmp")) out.push(path.relative(base, p));
  }
  return out;
}

function sauvegardesExistantes(): string[] {
  if (!existsSync(SAUVEGARDES)) return [];
  return readdirSync(SAUVEGARDES)
    .filter((n) => existsSync(path.join(SAUVEGARDES, n, "manifeste.json")))
    .sort()
    .reverse();
}

export async function sauvegarder(r: Reglages, motif: string): Promise<string> {
  mkdirSync(SAUVEGARDES, { recursive: true });
  const nom = `PilotPro_${horodate()}${motif === "avant-restauration" ? "_avant-restauration" : ""}`;
  let final = path.join(SAUVEGARDES, nom);
  for (let i = 2; existsSync(final); i++) final = path.join(SAUVEGARDES, `${nom}_${i}`);
  // restes d'une sauvegarde interrompue (coupure de courant…)
  for (const n of readdirSync(SAUVEGARDES)) if (n.endsWith(".en-cours")) rmSync(path.join(SAUVEGARDES, n), { recursive: true, force: true });
  const tmp = `${final}.en-cours`;
  mkdirSync(path.join(tmp, "base"), { recursive: true });
  const c = new pg.Client({ connectionString: url(r) });
  await c.connect();
  const man: Manifeste = { produit: PRODUIT.nom, date: new Date().toISOString(), motif, tables: [], fichiers: 0, migrations: 0 };
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await c.query<{ s: string; t: string }>(
      `SELECT table_schema s, table_name t FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema IN ('public', 'drizzle') ORDER BY 1, 2`,
    );
    for (const { s, t } of rows) {
      const cols = (
        await c.query<{ c: string }>(
          `SELECT column_name c FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2
             AND is_generated = 'NEVER' ORDER BY ordinal_position`,
          [s, t],
        )
      ).rows.map((x) => x.c);
      const fichier = `${s}.${t}.tsv.gz`;
      const liste = cols.map((x) => `"${x}"`).join(", ");
      const flux = c.query(copyTo(`COPY "${s}"."${t}" (${liste}) TO STDOUT`));
      let lignes = 0;
      flux.on("data", (b: Buffer) => {
        for (const o of b) if (o === 10) lignes++;
      });
      await pipeline(flux, createGzip({ level: 6 }), createWriteStream(path.join(tmp, "base", fichier)));
      man.tables.push({ schema: s, table: t, colonnes: cols, lignes, fichier });
      if (s === "drizzle") man.migrations = lignes;
    }
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  // fichiers joints : lien vers la sauvegarde précédente quand c'est possible
  const precedente = sauvegardesExistantes()[0];
  for (const rel of listerFichiers(FICHIERS)) {
    const dest = path.join(tmp, "fichiers", rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    const avant = precedente ? path.join(SAUVEGARDES, precedente, "fichiers", rel) : "";
    try {
      if (avant && existsSync(avant)) linkSync(avant, dest);
      else linkSync(path.join(FICHIERS, rel), dest);
    } catch {
      copyFileSync(path.join(FICHIERS, rel), dest);
    }
    man.fichiers++;
  }
  writeFileSync(path.join(tmp, "manifeste.json"), JSON.stringify(man, null, 1));
  writeFileSync(
    path.join(tmp, "LISEZ-MOI.txt"),
    `Sauvegarde ${PRODUIT.nom} du ${new Date().toLocaleString("fr-FR")} (${motif}).\r\n` +
      `${man.tables.length} tables, ${man.tables.reduce((a, x) => a + x.lignes, 0)} lignes, ${man.fichiers} fichiers joints.\r\n` +
      `Pour la remettre : menu Démarrer > ${PRODUIT.nom} > Restaurer une sauvegarde.\r\n` +
      `Conseil : copiez régulièrement ce dossier Sauvegardes sur une clé USB ou un autre disque.\r\n`,
  );
  // renommage final : une sauvegarde interrompue ne passe jamais pour complète
  renameSync(tmp, final);
  r.derniereSauvegarde = new Date().toISOString();
  ecrireReglages(r);
  nettoyer();
  info(`Sauvegarde faite : Sauvegardes\\${path.basename(final)} (${man.tables.length} tables, ${man.fichiers} fichiers)`);
  return final;
}

/** Garde les 30 plus récentes, plus la première de chacun des 12 derniers
 * mois, plus toutes celles faites avant une restauration. */
function nettoyer() {
  const toutes = sauvegardesExistantes(); // plus récentes d'abord
  const garder = new Set(toutes.slice(0, 30));
  const parMois = new Map<string, string>();
  for (const n of [...toutes].reverse()) {
    const m = /PilotPro_(\d{4}-\d{2})/.exec(n)?.[1];
    if (m && !parMois.has(m)) parMois.set(m, n);
  }
  [...parMois.keys()].sort().reverse().slice(0, 12).forEach((m) => garder.add(parMois.get(m)!));
  for (const n of toutes) {
    if (garder.has(n) || n.includes("avant-restauration")) continue;
    rmSync(path.join(SAUVEGARDES, n), { recursive: true, force: true });
  }
}

/* ─────────── RESTAURATION ─────────── */

export async function restaurer(r: Reglages, dossier: string) {
  const man: Manifeste = JSON.parse(readFileSync(path.join(dossier, "manifeste.json"), "utf8"));
  info(`Restauration de ${path.basename(dossier)}…`);
  // 1. la base repart du schéma de la version installée
  const c0 = new pg.Client({ connectionString: url(r) });
  await c0.connect();
  await c0.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await c0.end();
  executer("migrate.mjs", r, "Création des tables");
  // 2. les données, tables par tables (contraintes suspendues le temps du chargement)
  const c = new pg.Client({ connectionString: url(r) });
  await c.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    const existantes = new Map<string, Set<string>>();
    for (const x of (
      await c.query<{ t: string; c: string }>(`SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = 'public' AND is_generated = 'NEVER'`)
    ).rows) {
      if (!existantes.has(x.t)) existantes.set(x.t, new Set());
      existantes.get(x.t)!.add(x.c);
    }
    const tablesPub = [...existantes.keys()];
    if (tablesPub.length) await c.query(`TRUNCATE ${tablesPub.map((t) => `public."${t}"`).join(", ")} CASCADE`);
    for (const t of man.tables) {
      if (t.schema !== "public") continue;
      const cols = existantes.get(t.table);
      if (!cols) {
        info(`  table ${t.table} absente de cette version : ignorée`);
        continue;
      }
      if (!t.lignes) continue;
      // une colonne retirée depuis : impossible de charger telle quelle
      const absentes = t.colonnes.filter((x) => !cols.has(x));
      if (absentes.length) throw new Error(`Table ${t.table} : colonnes ${absentes.join(", ")} inconnues de cette version`);
      const liste = t.colonnes.map((x) => `"${x}"`).join(", ");
      const flux = c.query(copyFrom(`COPY public."${t.table}" (${liste}) FROM STDIN`));
      await pipeline(createReadStream(path.join(dossier, "base", t.fichier)), createGunzip(), flux);
    }
    // compteurs (identifiants auto-incrémentés) remis après les données
    const seqs = await c.query<{ t: string; c: string; s: string }>(
      `SELECT c.table_name t, c.column_name c, pg_get_serial_sequence(format('public.%I', c.table_name), c.column_name) s
         FROM information_schema.columns c WHERE c.table_schema = 'public'
          AND pg_get_serial_sequence(format('public.%I', c.table_name), c.column_name) IS NOT NULL`,
    );
    for (const x of seqs.rows) {
      await c.query(`SELECT setval($1, COALESCE((SELECT MAX("${x.c}") FROM public."${x.t}"), 0) + 1, false)`, [x.s]);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
  // 3. les fichiers joints
  const src = path.join(dossier, "fichiers");
  rmSync(FICHIERS, { recursive: true, force: true });
  mkdirSync(FICHIERS, { recursive: true });
  for (const rel of listerFichiers(src)) {
    mkdirSync(path.dirname(path.join(FICHIERS, rel)), { recursive: true });
    copyFileSync(path.join(src, rel), path.join(FICHIERS, rel));
  }
  info(`Restauration terminée : ${man.tables.filter((t) => t.schema === "public").length} tables, ${man.fichiers} fichiers.`);
}

/* ─────────── commandes ─────────── */

function pidVivant(): number | null {
  if (!existsSync(PIDFILE)) return null;
  const pid = Number(readFileSync(PIDFILE, "utf8"));
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

function ouvrirNavigateur(adresse: string) {
  if (WIN) spawn("cmd", ["/c", "start", "", adresse], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  else if (existsSync("/usr/bin/xdg-open")) spawn("xdg-open", [adresse], { detached: true, stdio: "ignore" }).unref();
}

async function attendreServeur(port: number, delaiS = 180) {
  const fin = Date.now() + delaiS * 1000;
  while (Date.now() < fin) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/login`, { redirect: "manual" });
      if (res.status < 500) return true;
    } catch {
      /* pas encore prêt */
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  return false;
}

async function demarrer() {
  mkdirSync(FICHIERS, { recursive: true });
  mkdirSync(SAUVEGARDES, { recursive: true });
  const r = reglages();
  if (pidVivant() && (await attendreServeur(r.portWeb, 3))) {
    info(`${PRODUIT.nom} est déjà ouvert : ouverture du navigateur.`);
    ouvrirNavigateur(`http://localhost:${r.portWeb}`);
    return;
  }
  rmSync(DEMANDE_ARRET, { force: true });
  writeFileSync(PIDFILE, String(process.pid));
  console.log(`\n  ${PRODUIT.nom} — ne fermez pas cette fenêtre tant que vous travaillez.\n  Pour quitter proprement : raccourci « Arrêter ${PRODUIT.nom} » (une sauvegarde est faite).\n`);
  await demarrerBase(r);
  info("Mise à jour de la base (migrations)…");
  executer("migrate.mjs", r, "Migrations");
  executer("seed.mjs", r, "Comptes et réglages de départ");
  // sauvegarde de démarrage si la dernière date de plus de 20 h
  const age = r.derniereSauvegarde ? Date.now() - Date.parse(r.derniereSauvegarde) : Infinity;
  if (age > 20 * 3600e3) await sauvegarder(r, "demarrage").catch((e) => info(`⚠ Sauvegarde impossible : ${e.message}`));
  if (!(await portLibre(r.portWeb))) {
    r.portWeb = await premierPortLibre(r.portWeb + 1);
    ecrireReglages(r);
  }
  info(`Démarrage de ${PRODUIT.nom}…`);
  const journal = createWriteStream(path.join(JOURNAUX, "serveur.log"), { flags: "a" });
  const serveur: ChildProcess = spawn(NODE, [path.join(APP, "server.js")], { cwd: APP, env: envServeur(r), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  serveur.stdout?.pipe(journal);
  serveur.stderr?.pipe(journal);
  let arret = false;
  serveur.on("exit", (code) => {
    if (!arret) {
      info(`⚠ Le serveur s'est arrêté (code ${code}). Voir Donnees\\journaux\\serveur.log`);
      void quitter(1);
    }
  });
  if (await attendreServeur(r.portWeb)) {
    info(`${PRODUIT.nom} est prêt : http://localhost:${r.portWeb}`);
    ouvrirNavigateur(`http://localhost:${r.portWeb}`);
  } else info("⚠ Le serveur met du temps à répondre — voir Donnees\\journaux\\serveur.log");

  // sauvegarde quotidienne, demande d'arrêt
  let enSauvegarde = false;
  const minuterie = setInterval(async () => {
    if (existsSync(DEMANDE_ARRET)) return void quitter(0, true);
    const derniere = r.derniereSauvegarde ? Date.parse(r.derniereSauvegarde) : 0;
    if (!enSauvegarde && Date.now() - derniere > 24 * 3600e3) {
      enSauvegarde = true;
      await sauvegarder(r, "quotidienne").catch((e) => info(`⚠ Sauvegarde impossible : ${e.message}`));
      enSauvegarde = false;
    }
  }, 2000);

  let enCours = false;
  async function quitter(code: number, avecSauvegarde = false) {
    if (enCours) return;
    enCours = true;
    arret = true;
    clearInterval(minuterie);
    info(`Arrêt de ${PRODUIT.nom}…`);
    serveur.kill();
    if (avecSauvegarde) await sauvegarder(r, "arret").catch((e) => info(`⚠ Sauvegarde impossible : ${e.message}`));
    arreterBase();
    rmSync(PIDFILE, { force: true });
    rmSync(DEMANDE_ARRET, { force: true });
    info("Arrêté.");
    process.exit(code);
  }
  // fenêtre fermée (SIGHUP sous Windows), Ctrl+C : arrêt propre, sans sauvegarde (temps compté)
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(sig, () => void quitter(0));
}

async function arreter() {
  if (!pidVivant()) {
    console.log(`${PRODUIT.nom} n'est pas ouvert.`);
    return;
  }
  writeFileSync(DEMANDE_ARRET, new Date().toISOString());
  console.log(`Arrêt demandé : sauvegarde puis fermeture de ${PRODUIT.nom}…`);
  for (let i = 0; i < 300 && pidVivant(); i++) await new Promise((ok) => setTimeout(ok, 1000));
  console.log(pidVivant() ? "⚠ Toujours ouvert : fermez la fenêtre noire de PilotPro." : "Fermé.");
}

/** Base disponible le temps d'une opération, qu'elle tourne déjà ou non. */
async function avecBase<T>(fn: (r: Reglages) => Promise<T>): Promise<T> {
  const r = reglages();
  if (!baseInitialisee()) throw new Error("Aucune base : lancez d'abord PilotPro une première fois.");
  const lancee = await demarrerBase(r);
  try {
    return await fn(r);
  } finally {
    if (lancee) arreterBase();
  }
}

/* Une seule lecture du clavier pour toute la commande (les réponses peuvent
 * aussi arriver d'un coup, par un fichier ou un tube). */
const lignes: string[] = [];
let attente: ((l: string) => void) | null = null;
let rl: readline.Interface | null = null;
function question(q: string): Promise<string> {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (l) => (attente ? (attente(l), (attente = null)) : lignes.push(l)));
    rl.on("close", () => attente?.(""));
  }
  process.stdout.write(q);
  if (lignes.length) return Promise.resolve(lignes.shift()!.trim());
  return new Promise((ok) => (attente = (l) => ok(l.trim())));
}

async function commandeRestaurer(choix?: string) {
  const liste = sauvegardesExistantes();
  if (!liste.length) {
    console.log("Aucune sauvegarde dans le dossier Sauvegardes.");
    return;
  }
  let dossier = choix ? path.resolve(choix) : "";
  if (!dossier) {
    console.log("\nSauvegardes disponibles (la plus récente en premier) :\n");
    liste.slice(0, 40).forEach((n, i) => {
      const m: Manifeste = JSON.parse(readFileSync(path.join(SAUVEGARDES, n, "manifeste.json"), "utf8"));
      const lignes = m.tables.filter((t) => t.schema === "public").reduce((a, t) => a + t.lignes, 0);
      console.log(`  ${String(i + 1).padStart(2)}. ${n.replace("PilotPro_", "")}   (${lignes} lignes, ${m.fichiers} fichiers)`);
    });
    const n = Number(await question("\nNuméro de la sauvegarde à remettre (Entrée pour annuler) : "));
    if (!n || n < 1 || n > liste.length) return console.log("Annulé.");
    dossier = path.join(SAUVEGARDES, liste[n - 1]);
  }
  if (!existsSync(path.join(dossier, "manifeste.json"))) throw new Error("Ce dossier n'est pas une sauvegarde PilotPro.");
  console.log(`\n⚠ Les données actuelles vont être remplacées par celles de « ${path.basename(dossier)} ».`);
  console.log("  (L'état actuel est d'abord sauvegardé : rien n'est perdu.)");
  if ((await question('Tapez OUI pour confirmer : ')).toUpperCase() !== "OUI") return console.log("Annulé.");
  if (pidVivant()) {
    console.log(`Fermeture de ${PRODUIT.nom}…`);
    await arreter();
    if (pidVivant()) throw new Error(`${PRODUIT.nom} est encore ouvert : fermez-le puis recommencez.`);
  }
  await avecBase(async (r) => {
    await sauvegarder(r, "avant-restauration");
    await restaurer(r, dossier);
  });
  console.log(`\n✓ Sauvegarde remise. Relancez ${PRODUIT.nom}.`);
}

async function principal() {
  const [cmd = "demarrer", arg] = process.argv.slice(2);
  try {
    if (cmd === "demarrer") return await demarrer();
    if (cmd === "arreter") return await arreter();
    if (cmd === "sauvegarder") {
      await avecBase((r) => sauvegarder(r, "manuelle"));
      return console.log("✓ Sauvegarde terminée (dossier Sauvegardes).");
    }
    if (cmd === "restaurer") {
      await commandeRestaurer(arg);
      rl?.close();
      return;
    }
    console.log("Commandes : demarrer | arreter | sauvegarder | restaurer [dossier]");
  } catch (e) {
    info(`✗ ${e instanceof Error ? e.message : e}`);
    if (cmd === "demarrer") {
      rmSync(PIDFILE, { force: true });
      arreterBase();
    }
    process.exitCode = 1;
  }
}

void principal();

// utilisé par les tests
export const _interne = { nettoyer, sauvegardesExistantes, statSync, unlinkSync };
