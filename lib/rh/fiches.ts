import "server-only";
import ExcelJS from "exceljs";

/* Import en masse des fiches du personnel — portage de fiches_import.py.
 *
 *   1. Le rapprochement se fait sur le MATRICULE, jamais sur le nom.
 *   2. Une cellule VIDE ne modifie rien ; « - » efface le champ.
 *   3. Aucun pointage n'est touché, personne n'est supprimé. */

export const SERVICES = ["Couture", "Coupe", "Finition", "Repassage", "Qualité", "Méthodes", "Magasin"];
export const ATELIERS = ["Atelier A", "Atelier B", "Atelier C"];
export const POSTES = ["Couturière piqueuse", "Mécanicienne", "Repasseuse", "Contrôleuse qualité", "Coupeuse", "Finition main", "Chef d’atelier", "Agent de méthode", "Préparatrice", "Magasinier"];
export const CONTRATS = ["CDI", "CDD", "CIVP", "SIVP"];
const CATEGORIES = ["Ouvrier", "Cadre"];
const FAMILLES = ["Célibataire", "Marié(e)", "Divorcé(e)", "Veuf(ve)"];
const NIVEAUX = ["Sans", "Primaire", "Base", "Secondaire", "Bac", "Licence", "Maîtrise", "Ingénieur"];
const SEXES = ["F", "H"];
const MODES_PAIE = ["Heure", "Journée"];
const VIDER = "-";

type Col = [cle: string, titre: string, type: "txt" | "date" | "int" | "num", choix: string[] | null, aide: string];
const COLONNES: Col[] = [
  ["matricule", "Matricule", "txt", null, "OBLIGATOIRE — le numéro du badge sur la pointeuse. C'est la clé : s'il existe déjà, la fiche est mise à jour ; sinon elle est créée."],
  ["nom", "Nom", "txt", null, "OBLIGATOIRE pour une création."],
  ["prenom", "Prénom", "txt", null, ""],
  ["cin", "CIN", "txt", null, "Numéro de carte d'identité."],
  ["cnss", "N° CNSS", "txt", null, ""],
  ["poste", "Poste", "txt", POSTES, "Liste déroulante, mais un autre libellé est accepté."],
  ["categorie", "Catégorie", "txt", CATEGORIES, "Ouvrier ou Cadre."],
  ["service", "Service", "txt", SERVICES, ""],
  ["atelier", "Atelier", "txt", ATELIERS, ""],
  ["contrat", "Contrat", "txt", CONTRATS, ""],
  ["embauche", "Date d'embauche", "date", null, "JJ/MM/AAAA (ou une vraie date Excel)."],
  ["naissance", "Date de naissance", "date", null, "JJ/MM/AAAA (ou une vraie date Excel)."],
  ["sexe", "Sexe", "txt", SEXES, "F ou H (Femme / Homme acceptés)."],
  ["famille", "Situation familiale", "txt", FAMILLES, ""],
  ["enfants", "Enfants", "int", null, "Nombre d'enfants."],
  ["niveau", "Niveau scolaire", "txt", NIVEAUX, ""],
  ["tel", "Téléphone", "txt", null, ""],
  ["email", "Email", "txt", null, ""],
  ["adresse", "Adresse", "txt", null, ""],
  ["responsable", "Responsable", "txt", null, ""],
  ["modePaie", "Mode de paie", "txt", MODES_PAIE, "Heure = payé(e) à l'heure (convention) · Journée = payé(e) à la journée travaillée (cadres). Vide = déduit de la catégorie."],
  ["tauxHoraire", "Prix d'une heure (TND)", "num", null, "Utilisé si le mode de paie est « Heure »."],
  ["tauxJour", "Prix d'une journée (TND)", "num", null, "Utilisé si le mode de paie est « Journée »."],
  ["salaire", "Salaire mensuel (TND)", "num", null, "Information de dossier : n'entre pas dans le calcul de la paie."],
];

const sansAcc = (s: unknown) => String(s ?? "").normalize("NFD").replace(/\p{Mn}/gu, "");
const clefEntete = (s: unknown) => sansAcc(s).toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIAS: Record<string, string> = {
  matricule: "matricule", mat: "matricule", badge: "matricule", numerobadge: "matricule",
  nom: "nom", nomdefamille: "nom", prenom: "prenom", cin: "cin", cartedidentite: "cin",
  ncnss: "cnss", cnss: "cnss", numerocnss: "cnss", poste: "poste", fonction: "poste",
  categorie: "categorie", service: "service", atelier: "atelier", contrat: "contrat", typedecontrat: "contrat",
  datedembauche: "embauche", embauche: "embauche", dateembauche: "embauche",
  datedenaissance: "naissance", naissance: "naissance", datenaissance: "naissance",
  sexe: "sexe", genre: "sexe", situationfamiliale: "famille", situation: "famille", famille: "famille",
  enfants: "enfants", nombredenfants: "enfants", niveauscolaire: "niveau", niveau: "niveau",
  telephone: "tel", tel: "tel", gsm: "tel", portable: "tel", email: "email", mail: "email", adresseemail: "email",
  adresse: "adresse", lieu: "adresse", responsable: "responsable", chef: "responsable",
  modedepaie: "modePaie", modepaie: "modePaie", paye: "modePaie", paiement: "modePaie",
  prixduneheuretnd: "tauxHoraire", prixduneheure: "tauxHoraire", tauxhoraire: "tauxHoraire", prixheure: "tauxHoraire", tauxhorairetnd: "tauxHoraire",
  prixdunejourneetnd: "tauxJour", prixdunejournee: "tauxJour", tauxjour: "tauxJour", prixjour: "tauxJour", tauxjourtnd: "tauxJour", tauxjournalier: "tauxJour",
  salairemenseueltnd: "salaire", salairemensueltnd: "salaire", salairemensuel: "salaire", salaire: "salaire", salairetnd: "salaire",
};

const pad = (n: number) => String(n).padStart(2, "0");

function val(x: unknown): string {
  if (x === null || x === undefined) return "";
  if (x instanceof Date) return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
  if (typeof x === "number") return Number.isInteger(x) ? String(x) : String(x);
  if (typeof x === "object") {
    const o = x as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join("").trim();
    if (o.result !== undefined) return val(o.result);
    if (o.text !== undefined) return String(o.text).trim();
  }
  return String(x).trim();
}

function lireDate(s0: unknown): string | null {
  let s = val(s0);
  if (!s) return null;
  s = s.replace(/\./g, "/").replace(/-/g, "/").trim();
  let a: string, mo: string, j: string;
  let m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) [, a, mo, j] = m;
  else {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
    if (!m) throw new Error(`date illisible « ${s} » (attendu JJ/MM/AAAA)`);
    [, j, mo, a] = m;
    if (a.length === 2) a = (Number(a) < 70 ? "20" : "19") + a;
  }
  const y = Number(a), M = Number(mo), D = Number(j);
  const d = new Date(Date.UTC(y, M - 1, D));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== M - 1 || d.getUTCDate() !== D) throw new Error(`date impossible « ${s} »`);
  if (y < 1930 || y > 2100) throw new Error(`année invraisemblable « ${s} »`);
  return `${y}-${pad(M)}-${pad(D)}`;
}

function lireNum(s0: unknown): number | null {
  const s = val(s0).replace(/[\s  ]/g, "").replace(",", ".");
  if (!s) return null;
  const v = Number(s);
  if (!Number.isFinite(v) || !/^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(s)) throw new Error(`nombre illisible « ${s} »`);
  if (v < 0) throw new Error(`nombre négatif « ${s} »`);
  return Math.round(v * 1000) / 1000;
}

function choix(s0: unknown, liste: string[], quoi: string): string | ["LIBRE", string] | null {
  const s = val(s0);
  if (!s) return null;
  const k = clefEntete(s);
  for (const ref of liste) if (clefEntete(ref) === k) return ref;
  return ["poste", "service", "atelier", "famille", "niveau", "contrat"].includes(quoi) ? ["LIBRE", s] : null;
}

function lireSexe(s: unknown): "F" | "H" | null {
  const k = clefEntete(s);
  if (["f", "femme", "feminin", "mme", "mlle"].includes(k)) return "F";
  if (["h", "homme", "m", "masculin", "mr"].includes(k)) return "H";
  return null;
}

function lireModePaie(s: unknown): "horaire" | "journalier" | null {
  const k = clefEntete(s);
  if (["heure", "heures", "horaire", "alheure", "h", "aheure"].includes(k)) return "horaire";
  if (["journee", "jour", "journalier", "alajournee", "j", "ajournee"].includes(k)) return "journalier";
  return null;
}

export type LigneFichier = { n: number; brut: Record<string, string> };

export async function lireFichier(nom: string, data: Buffer): Promise<{ lignes: LigneFichier[]; inconnues: string[] }> {
  const bas = (nom || "").toLowerCase();
  let table: unknown[][];
  if (bas.endsWith(".xlsx") || bas.endsWith(".xlsm")) table = await lireXlsx(data);
  else if (bas.endsWith(".csv") || bas.endsWith(".txt")) table = lireCsv(data);
  else if (bas.endsWith(".xls")) throw new Error("Le format .xls (ancien Excel) n'est pas lu. Ouvrez le fichier et enregistrez-le en .xlsx, ou en .csv.");
  else throw new Error("Format non reconnu : attendu .xlsx ou .csv");

  let idx = -1;
  for (let i = 0; i < Math.min(30, table.length); i++) {
    if (table[i].some((c) => ["matricule", "mat", "badge"].includes(clefEntete(val(c))))) {
      idx = i;
      break;
    }
  }
  if (idx < 0) throw new Error("Colonne « Matricule » introuvable. Utilisez le modèle proposé : la première ligne du tableau doit porter les noms des colonnes.");
  const entete = table[idx];
  const mapping = new Map<number, string>();
  const inconnues: string[] = [];
  entete.forEach((titre, j) => {
    const t = val(titre);
    if (!t) return;
    const cle = ALIAS[clefEntete(t)];
    if (cle) mapping.set(j, cle);
    else inconnues.push(t);
  });
  const lignes: LigneFichier[] = [];
  for (let i = idx + 1; i < table.length; i++) {
    const r = table[i];
    const brut: Record<string, string> = {};
    for (const [j, cle] of mapping) if (j < r.length) brut[cle] = val(r[j]);
    if (!Object.values(brut).some((v) => v)) continue;
    lignes.push({ n: i + 1, brut });
  }
  return { lignes, inconnues };
}

async function lireXlsx(data: Buffer): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as unknown as ArrayBuffer);
  const ws = wb.worksheets.find((f) => clefEntete(f.name) !== "notice") ?? wb.worksheets[0];
  const table: unknown[][] = [];
  if (!ws) return table;
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const vals = (row.values as unknown[]).slice(1).map((c) => (c === null || c === undefined ? "" : c));
    while (table.length < n - 1) table.push([]);
    table.push(vals);
    if (table.length > 5000) throw new Error("Fichier trop long (plus de 5000 lignes)");
  });
  return table;
}

function lireCsv(data: Buffer): unknown[][] {
  let t: string;
  const u8 = new TextDecoder("utf-8", { fatal: true });
  try {
    t = u8.decode(data);
  } catch {
    t = new TextDecoder("windows-1252").decode(data);
  }
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  const tete = t.slice(0, 4000);
  const sep = (tete.match(/;/g)?.length ?? 0) >= (tete.match(/,/g)?.length ?? 0) ? ";" : ",";
  const out: string[][] = [];
  let ligne: string[] = [];
  let champ = "";
  let guil = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guil) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          champ += '"';
          i++;
        } else guil = false;
      } else champ += c;
    } else if (c === '"') guil = true;
    else if (c === sep) {
      ligne.push(champ);
      champ = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      ligne.push(champ);
      out.push(ligne);
      ligne = [];
      champ = "";
    } else champ += c;
  }
  if (champ || ligne.length) {
    ligne.push(champ);
    out.push(ligne);
  }
  return out;
}

type Employe = Record<string, unknown> & { id: string };
const matDe = (e: Record<string, unknown>) => String(e.matricule || e.cin || "").trim();

export type LigneAnalyse = {
  n: number; matricule: string; nom: string; action: string; champs: string[];
  erreurs: string[]; avis: string[]; valeurs: Record<string, unknown>; id?: string;
};

export function analyser(employees: Employe[], exclusListe: unknown[], lignes: LigneFichier[]) {
  const parMat = new Map<string, Employe>();
  for (const e of employees) {
    const m = matDe(e);
    if (m && !parMat.has(m)) parMat.set(m, e);
  }
  const exclus = new Set((exclusListe ?? []).map(String));
  const vus = new Map<string, number>();
  const res: LigneAnalyse[] = [];
  for (const ligne of lignes) {
    const b = ligne.brut;
    const out: LigneAnalyse = { n: ligne.n, matricule: b.matricule ?? "", nom: "", action: "", champs: [], erreurs: [], avis: [], valeurs: {} };
    const mat = val(b.matricule);
    if (!mat) {
      out.action = "erreur";
      out.erreurs.push("matricule manquant");
      res.push(out);
      continue;
    }
    if (vus.has(mat)) {
      out.action = "erreur";
      out.erreurs.push(`matricule en double dans le fichier (déjà ligne ${vus.get(mat)})`);
      res.push(out);
      continue;
    }
    vus.set(mat, ligne.n);
    const vals: Record<string, unknown> = {};
    for (const [cle, titre, typ, ch] of COLONNES) {
      if (!(cle in b)) continue;
      const t = val(b[cle]);
      if (t === "") continue;
      if (t === VIDER) {
        vals[cle] = typ === "txt" || typ === "date" ? "" : 0;
        continue;
      }
      try {
        if (typ === "date") vals[cle] = lireDate(t);
        else if (typ === "num") vals[cle] = lireNum(t);
        else if (typ === "int") {
          const v = lireNum(t);
          vals[cle] = v !== null ? Math.trunc(v) : 0;
        } else if (cle === "sexe") {
          const v = lireSexe(t);
          if (v === null) throw new Error(`sexe « ${t} » non reconnu (attendu F ou H)`);
          vals[cle] = v;
        } else if (cle === "modePaie") {
          const v = lireModePaie(t);
          if (v === null) throw new Error(`mode de paie « ${t} » non reconnu (attendu Heure ou Journée)`);
          vals[cle] = v;
        } else if (ch) {
          const v = choix(t, ch, cle);
          if (v === null) throw new Error(`${titre} : « ${t} » n'est pas dans la liste (${ch.join(", ")})`);
          if (Array.isArray(v)) {
            vals[cle] = v[1];
            out.avis.push(`${titre} « ${v[1]} » hors liste, conservé tel quel`);
          } else vals[cle] = v;
        } else vals[cle] = t;
      } catch (ex) {
        out.erreurs.push(`${titre} : ${ex instanceof Error ? ex.message : ex}`);
      }
    }
    const existant = parMat.get(mat);
    out.nom = `${val(vals.prenom || existant?.prenom)} ${val(vals.nom || existant?.nom)}`.trim();
    if (out.erreurs.length) {
      out.action = "erreur";
      res.push(out);
      continue;
    }
    if (!existant) {
      if (!val(vals.nom)) {
        out.action = "erreur";
        out.erreurs.push("nouvelle fiche sans nom : le nom est obligatoire pour créer");
        res.push(out);
        continue;
      }
      if (exclus.has(mat)) out.avis.push("ce matricule figure dans les départs (démission) : la fiche sera recréée et réapparaîtra dans les imports");
      out.action = "creation";
      out.champs = Object.keys(vals).sort();
    } else {
      const change: string[] = [];
      for (const [cle, v] of Object.entries({ ...vals })) {
        const avant = existant[cle];
        if (cle === "modePaie" && !avant) {
          const cat = val(vals.categorie || existant.categorie);
          const deduit = cat === "Cadre" ? "journalier" : "horaire";
          if (v === deduit) {
            delete vals[cle];
            continue;
          }
        }
        if (["enfants", "salaire", "tauxHoraire", "tauxJour"].includes(cle)) {
          if (Number(avant || 0) !== Number(v || 0)) change.push(cle);
        } else if (val(avant) !== val(v)) change.push(cle);
      }
      out.action = change.length ? "maj" : "inchange";
      out.champs = change.sort();
      out.id = existant.id;
    }
    out.valeurs = vals;
    res.push(out);
  }
  const resume: Record<string, number> = { total: res.length };
  for (const a of ["creation", "maj", "inchange", "erreur"]) resume[a] = res.filter((r) => r.action === a).length;
  resume.absents = [...parMat.keys()].filter((m) => !vus.has(m)).length;
  return { lignes: res, resume };
}

/** Applique le rapport à une COPIE de la liste et la renvoie. */
export function appliquer(employees: Employe[], rapport: { lignes: LigneAnalyse[] }) {
  const liste = employees.map((e) => ({ ...e }));
  const parMat = new Map<string, Employe>();
  for (const e of liste) {
    const m = matDe(e);
    if (m && !parMat.has(m)) parMat.set(m, e);
  }
  let crees = 0;
  let majs = 0;
  const nouvelId = () => {
    let mx = 0;
    for (const e of liste) {
      const m = /^E(\d+)$/.exec(String(e.id ?? ""));
      if (m) mx = Math.max(mx, Number(m[1]));
    }
    return "E" + String(mx + 1).padStart(3, "0");
  };
  const touches: Employe[] = [];
  for (const r of rapport.lignes) {
    if (r.action !== "creation" && r.action !== "maj") continue;
    const vals = r.valeurs ?? {};
    const mat = val(r.matricule);
    let e = parMat.get(mat);
    if (!e) {
      e = { id: nouvelId(), matricule: mat, actif: true, cin: val(vals.cin) || mat, sexe: "F" };
      liste.push(e);
      parMat.set(mat, e);
      crees++;
    } else majs++;
    Object.assign(e, vals);
    e.matricule = mat;
    delete e.aCompleter;
    touches.push(e);
  }
  return { liste, touches, crees, majs };
}

export async function modeleXlsx(employees?: Employe[] | null): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Fiches");
  const or = "FF8A6D3B";
  ws.getCell("A1").value = "Fiches du personnel — PilotPro RH";
  ws.getCell("A1").font = { size: 14, bold: true, color: { argb: or } };
  ws.getCell("A2").value =
    "Remplissez une ligne par salarié. Le MATRICULE est la clé : s'il existe déjà, la fiche est mise à jour ; sinon elle est créée. Une cellule laissée VIDE ne change rien — écrivez « - » pour effacer un champ. Aucun pointage n'est modifié et personne n'est supprimé. Voir l'onglet Notice. La ligne grisée en italique est un EXEMPLE : remplacez-la par vos données ou supprimez-la.";
  ws.getCell("A2").font = { size: 9, italic: true, color: { argb: "FF666666" } };
  ws.getCell("A2").alignment = { wrapText: true, vertical: "top" };
  ws.mergeCells(2, 1, 3, Math.min(12, COLONNES.length));
  const LIG = 5;
  COLONNES.forEach(([cle, titre], j) => {
    const c = ws.getCell(LIG, j + 1);
    c.value = titre;
    c.font = { bold: true, size: 10, color: { argb: or } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3EAD9" } };
    c.border = { bottom: { style: "thin", color: { argb: "FFD9C9A8" } } };
    c.alignment = { wrapText: true, vertical: "middle" };
    let w = 13;
    if (["nom", "prenom", "poste", "adresse", "email", "responsable"].includes(cle)) w = 22;
    else if (["service", "atelier", "famille", "niveau", "modePaie"].includes(cle)) w = 18;
    else if (["tauxHoraire", "tauxJour", "salaire", "embauche", "naissance"].includes(cle)) w = 16;
    ws.getColumn(j + 1).width = w;
  });
  ws.getRow(LIG).height = 30;
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: LIG }];
  COLONNES.forEach(([cle, , , ch], j) => {
    if (!ch) return;
    const lib = cle === "modePaie" ? MODES_PAIE : ch;
    for (let r = LIG + 1; r <= LIG + 600; r++) {
      ws.getCell(r, j + 1).dataValidation = { type: "list", allowBlank: true, formulae: [`"${lib.join(",")}"`], showErrorMessage: false };
    }
  });
  const ecrire = (r: number, src: Record<string, unknown>, exemple = false) => {
    COLONNES.forEach(([cle, , typ], j) => {
      let v = src[cle];
      if ((v === null || v === undefined || v === "" || v === 0) && (typ === "num" || typ === "int")) v = null;
      const c = ws.getCell(r, j + 1);
      if (typ === "date" && v) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
        if (m) {
          c.value = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
          c.numFmt = "DD/MM/YYYY";
        } else c.value = String(v);
      } else if (typ === "num") {
        c.value = v === null ? null : Number(v);
        c.numFmt = "0.000";
      } else if (typ === "int") c.value = v === null ? null : Math.trunc(Number(v));
      else c.value = v === null || v === undefined ? "" : String(v);
      c.font = exemple ? { size: 10, italic: true, color: { argb: "FF999999" } } : { size: 10, bold: cle === "matricule" };
    });
  };
  let n = 0;
  for (const e of employees ?? []) {
    const mode = e.modePaie === "horaire" || e.modePaie === "journalier" ? e.modePaie : "";
    ecrire(LIG + 1 + n, {
      matricule: matDe(e), nom: e.nom, prenom: e.prenom, cin: e.cin, cnss: e.cnss, poste: e.poste, categorie: e.categorie,
      service: e.service, atelier: e.atelier, contrat: e.contrat, embauche: e.embauche, naissance: e.naissance,
      sexe: e.sexe ? (e.sexe === "H" ? "H" : "F") : "", famille: e.famille, enfants: e.enfants, niveau: e.niveau,
      tel: e.tel, email: e.email, adresse: e.adresse, responsable: e.responsable,
      modePaie: mode === "journalier" ? "Journée" : mode === "horaire" ? "Heure" : "",
      tauxHoraire: e.tauxHoraire, tauxJour: e.tauxJour, salaire: e.salaire,
    });
    n++;
  }
  if (!n) {
    ecrire(LIG + 1, {
      matricule: "195", nom: "Ben Salah", prenom: "Amel", cin: "09123456", cnss: "12345678", poste: POSTES[0], categorie: "Ouvrier",
      service: SERVICES[0], atelier: ATELIERS[0], contrat: "CDI", embauche: "2021-09-01", naissance: "1996-04-12", sexe: "F",
      famille: FAMILLES[0], enfants: 0, niveau: "Base", tel: "20 000 000", email: "", adresse: "", responsable: "",
      modePaie: "Heure", tauxHoraire: 2.5, tauxJour: null, salaire: 520,
    }, true);
  }
  const nt = wb.addWorksheet("Notice");
  nt.getColumn(1).width = 30;
  nt.getColumn(2).width = 100;
  nt.getCell("A1").value = "Comment remplir ce fichier";
  nt.getCell("A1").font = { size: 13, bold: true, color: { argb: or } };
  const regles: [string, string][] = [
    ["Clé de rapprochement", "Le MATRICULE, et lui seul. C'est le numéro du badge sur la pointeuse. Matricule déjà connu → la fiche est mise à jour. Matricule inconnu → une fiche est créée."],
    ["Cellule vide", "Ne change rien. Vous pouvez donc ne remplir que les colonnes qui vous intéressent."],
    ["Effacer un champ", `Écrivez « ${VIDER} » dans la cellule.`],
    ["Ce qui n'est jamais touché", "Les pointages, l'historique, les congés et les accès QR. Aucune fiche n'est supprimée par un import : les personnes absentes du fichier sont simplement laissées telles quelles."],
    ["Dates", "JJ/MM/AAAA, ou une vraie date Excel. AAAA-MM-JJ est aussi accepté."],
    ["Nombres", "La virgule et le point décimal sont acceptés (2,5 comme 2.5)."],
    ["Mode de paie", "« Heure » pour les ouvrières payées à l'heure suivant la convention, « Journée » pour les cadres payés à la journée travaillée. Laissé vide, le mode est déduit de la catégorie (Cadre → Journée)."],
    ["Taux", "Renseignez le prix de l'heure OU le prix de la journée, selon le mode. Laissé vide, c'est le taux par défaut des paramètres qui s'applique."],
    ["Avant d'appliquer", "L'application affiche un aperçu ligne par ligne (créations, mises à jour, erreurs). Rien n'est écrit tant que vous n'avez pas validé."],
  ];
  let r = 3;
  for (const [t, d] of regles) {
    nt.getCell(r, 1).value = t;
    nt.getCell(r, 1).font = { bold: true, size: 10 };
    nt.getCell(r, 2).value = d;
    nt.getCell(r, 2).alignment = { wrapText: true, vertical: "top" };
    nt.getRow(r).height = 30;
    r++;
  }
  r++;
  nt.getCell(r, 1).value = "Colonnes";
  nt.getCell(r, 1).font = { size: 12, bold: true, color: { argb: or } };
  r++;
  for (const [cle, titre, , ch, aide] of COLONNES) {
    nt.getCell(r, 1).value = titre;
    nt.getCell(r, 1).font = { bold: true, size: 10 };
    let t = aide || "";
    if (ch && cle !== "modePaie") t += (t ? " " : "") + "Valeurs proposées : " + ch.join(", ") + ".";
    nt.getCell(r, 2).value = t;
    nt.getCell(r, 2).alignment = { wrapText: true, vertical: "top" };
    r++;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
