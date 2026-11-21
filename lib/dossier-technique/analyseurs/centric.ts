import { centre, colonneDe, colonnesDepuisCentres, colonnesDepuisGauches, lignes, nombre, type Colonne, type Fragment, type Ligne, type PagePdf } from "../extraction/pdf";
import { bandeau, compteResultats, estIcone, estLigneFin, joindre, norm, sansIcones, valeurDe } from "../extraction/outils";
import {
  dossierVide, ligneVide, lireRepartition, uniteNormale,
  type Alerte, type DossierExtrait, type LigneNomenclature, type PointMesure, type PointVigilance,
} from "../modele";

/* Analyseur « Centric PLM » — le logiciel du groupe SMCP (Maje, Claudie
 * Pierlot, Sandro). Même mise en page pour toutes ces marques, mais pas les
 * mêmes colonnes d'un dossier à l'autre (Maje : Fournisseur, Référence,
 * Emploi ; Claudie Pierlot : dimension et quantité par taille) : les colonnes
 * sont donc toujours retrouvées par leur EN-TÊTE, jamais supposées.
 *
 * Pages lues :
 *   « Propriétés »                    → modèle (référence, nom, tailles…)
 *   « Nomenclature Produit à façon »  → nomenclature (cellules sur plusieurs
 *                                       lignes, commentaires intercalés)
 *   « Tableau de mesures »            → barème (réparti sur plusieurs pages)
 *   « Evaluation Prototype »          → mesures relevées hors tolérance
 *   « ESSAYAGE DE PROD »              → consignes de l'essayage */

export const VERSION_CENTRIC = "centric/1";

export function estCentric(pages: PagePdf[]): boolean {
  const t = pages.slice(0, 6).map((p) => bandeau(p, 80) + " " + lignes(p.frags).slice(0, 12).map((l) => l.texte).join(" ")).join(" ");
  return /Nomenclature Produit [àa]/i.test(t) || (/Propri[ée]t[ée]s/.test(t) && /Code Produit/.test(t) && /Taille par d[ée]faut/.test(t));
}

const MARQUES: [RegExp, string][] = [
  [/^MF/i, "Maje"],
  [/^CF/i, "Claudie Pierlot"],
  [/^S[FH]/i, "Sandro"],
  [/^FF/i, "Fursac"],
];

const LIBELLES_PROPRIETES = /^(Code Produit|Nom|Description du produit|Base|Type|Tailles|Taille par d[ée]faut|d'approvisionnement|Styliste|Mod[ée]liste|Patronnier|M[ée]canicien|D[ée]veloppeur|Technicien Produit|Contr[ôo]leur Qualit[ée]|Responsable de|Acheteur Merch|Equipe|Fa[çc]on|Production)$/;

/** Suite de tailles « T0-T3 », « 34-44 », « XS - M » → liste, d'après la grille. */
function tailles(plage: string, grille: string[]): string[] {
  const m = /^\s*(\S+)\s*-\s*(\S+)\s*$/.exec(plage);
  if (!m) return plage ? plage.split(/[\s,;]+/).filter(Boolean) : [];
  const [a, b] = [m[1], m[2]];
  const i = grille.indexOf(a);
  const j = grille.indexOf(b);
  if (i >= 0 && j >= i) return grille.slice(i, j + 1);
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const out: string[] = [];
    for (let v = Number(a); v <= Number(b); v += 2) out.push(String(v));
    return out;
  }
  const t = /^T(\d+)$/i.exec(a);
  const u = /^T(\d+)$/i.exec(b);
  if (t && u) {
    const out: string[] = [];
    for (let v = Number(t[1]); v <= Number(u[1]); v++) out.push(`T${v}`);
    return out;
  }
  return [a, b];
}

/* ───────────── nomenclature ───────────── */

const CLE_ENTETE: [RegExp, string][] = [
  [/^Partie$/i, "partie"],
  [/^Emplacement$/i, "emplacement"],
  [/^Image$/i, "image"],
  [/^Composant$/i, "composant"],
  [/^Fournisseur$/i, "fournisseur"],
  [/^Mati[èe]re$/i, "matprinc"],
  [/^R[ée]f[ée]rence$/i, "reference"],
  [/^Laize$/i, "laize"],
  [/^Couleur/i, "couleur"],
  [/^MULTICO$/i, "couleur"],
  [/^Common$/i, "dimension"],
  [/^Emploi$/i, "emploi"],
  [/^Unit[ée]$/i, "unite"],
  [/^Devis$/i, "devis"],
  [/^Commentaires?$/i, "commentaires"],
  [/^Quantit[ée]$/i, "quantite"],
  [/^Taille$/i, "taille"],
];

type Gabarit = {
  texte: Colonne[];
  /** colonnes de taille : dimension (Taille produit fini) et quantité */
  dims: Colonne[];
  qtes: Colonne[];
  xPartie: number;
  yFinEntete: number;
};

function gabaritNomenclature(ls: Ligne[]): { gab: Gabarit; i: number } | null {
  const i = ls.findIndex((l) => l.frags.some((f) => /^Partie$/i.test(f.s)) && l.frags.some((f) => /^Emplacement$/i.test(f.s)));
  if (i < 0) return null;
  const tete = ls[i].frags;
  const xEmpl = tete.find((f) => /^Emplacement$/i.test(f.s))!.x0;
  const entetes: { cle: string; x0: number }[] = [];
  for (const f of tete) {
    const r = CLE_ENTETE.find(([re]) => re.test(f.s.trim()));
    let cle = r ? r[1] : null;
    // « Composant confirmé » (case à cocher) est la première colonne, à gauche de Partie
    if (cle === "composant" && f.x0 < xEmpl - 40) cle = "confirme";
    if (cle && !entetes.some((e) => e.cle === cle)) entetes.push({ cle, x0: f.x0 });
  }
  // sous-en-tête : la ligne des tailles (« 34 36 38 … 34 36 38 … »)
  let dims: Colonne[] = [];
  let qtes: Colonne[] = [];
  let yFin = ls[i].y;
  for (let k = i + 1; k < Math.min(ls.length, i + 5); k++) {
    const l = ls[k];
    // l'en-tête tient sur ~3 lignes serrées ; au-delà commencent les données
    if (l.y > ls[i].y + 32) break;
    if (/\(\d+\)$/.test(l.texte.trim()) && l.frags[0].x0 < 100) break; // première section
    yFin = l.y;
    const tailles = l.frags.filter((f) => /^(T?\d{1,3}|X{0,4}[SL]|XS|M|TU|U)$/.test(f.s.trim()) && f.x0 > xEmpl + 150);
    if (tailles.length >= 2) {
      const xQte = entetes.find((e) => e.cle === "quantite")?.x0;
      const noms = tailles.map((f) => f.s.trim());
      const n2 = noms.length / 2;
      const doubles = Number.isInteger(n2) && noms.slice(0, n2).join() === noms.slice(n2).join();
      const groupe1 = doubles ? tailles.slice(0, n2) : xQte !== undefined ? tailles.filter((f) => f.x1 < xQte - 20) : [];
      const groupe2 = doubles ? tailles.slice(n2) : tailles.filter((f) => !groupe1.includes(f));
      const versCol = (g: Fragment[]) => colonnesDepuisCentres(g.map((f) => ({ cle: f.s.trim(), centre: centre(f) })));
      dims = groupe1.length ? versCol(groupe1) : [];
      qtes = versCol(groupe2);
      // les colonnes de taille ne débordent pas l'une sur l'autre
      const pas = (c: Colonne[]) => (c.length > 1 ? (c[c.length - 1].centre - c[0].centre) / (c.length - 1) : 30);
      for (const g of [dims, qtes]) {
        if (!g.length) continue;
        const d = pas(g) / 2;
        g[0].x0 = g[0].centre - d;
        g[g.length - 1].x1 = g[g.length - 1].centre + d;
      }
    }
  }
  const zonesTaille = [...dims, ...qtes];
  const texte = colonnesDepuisGauches(entetes.filter((e) => !["taille", "quantite"].includes(e.cle)));
  const xPartie = entetes.find((e) => e.cle === "partie")!.x0;
  void zonesTaille;
  return { gab: { texte, dims, qtes, xPartie, yFinEntete: yFin }, i };
}

type Brouillon = { l: LigneNomenclature; cells: Record<string, string[]>; dims: Record<string, string>; qtes: Record<string, string> };

function lireNomenclature(pages: PagePdf[], alertes: Alerte[]): LigneNomenclature[] {
  const out: Brouillon[] = [];
  let famille = "";
  let attendu = 0;
  let enCommentaire: { x: number } | null = null;
  for (const p of pages) {
    if (!/Nomenclature Produit/i.test(bandeau(p, 80))) continue;
    const ls = lignes(p.frags);
    const g = gabaritNomenclature(ls);
    if (!g) continue;
    const { gab } = g;
    const cpt = compteResultats(p);
    if (cpt) attendu = cpt.sur;
    const colUnite = gab.texte.find((c) => c.cle === "unite");
    for (const l of ls.slice(g.i + 1)) {
      if (l.y <= gab.yFinEntete) continue;
      if (estLigneFin(l)) break;
      const fr = l.frags;
      const txt = sansIcones(fr);
      if (!txt.length) continue;
      // titre de section : « Fournitures (5) »
      const sec = /^(.+?)\s*\((\d+)\)$/.exec(l.texte.replace(/[-]/g, "").trim());
      if (sec && txt[0].x0 < gab.xPartie + 10 && txt.length === 1) {
        famille = sec[1].trim();
        enCommentaire = null;
        continue;
      }
      const ancre = colUnite && txt.some((f) => colonneDe(f, [colUnite], "gauche") && /\p{L}/u.test(f.s));
      const bulle = fr.some((f) => estIcone(f.s) && f.s.includes(""));
      // Commentaire intercalé : bulle, ou texte qui démarre entre la case
      // « confirmé » et la colonne Partie, ou suite d'un commentaire.
      const debutCommentaire = !ancre && (bulle || (txt[0].x0 > 30 && txt[0].x0 < gab.xPartie - 5 && txt.length === 1));
      const suiteCommentaire = !ancre && enCommentaire && Math.abs(txt[0].x0 - enCommentaire.x) < 6 && txt.length === 1;
      if ((debutCommentaire || suiteCommentaire) && out.length) {
        const cur = out[out.length - 1];
        const t = txt.map((f) => f.s).join(" ").trim();
        if (suiteCommentaire && !debutCommentaire) cur.l.commentaires[cur.l.commentaires.length - 1] += " " + t;
        else cur.l.commentaires.push(t);
        enCommentaire = { x: txt[0].x0 };
        continue;
      }
      enCommentaire = null;
      if (ancre) out.push({ l: ligneVide(famille, { page: p.n, y: Math.round(l.y) }), cells: {}, dims: {}, qtes: {} });
      const cur = out[out.length - 1];
      if (!cur) continue;
      for (const f of txt) {
        const q = colonneDe(f, gab.qtes, "centre");
        if (q) {
          cur.qtes[q.cle] = f.s.trim();
          continue;
        }
        const d = colonneDe(f, gab.dims, "centre");
        if (d) {
          cur.dims[d.cle] = f.s.trim();
          continue;
        }
        const c = colonneDe(f, gab.texte, "gauche");
        if (!c) continue;
        (cur.cells[c.cle] ??= []).push(f.s);
      }
    }
  }
  const lignesOut = out.map(({ l, cells, dims, qtes }) => {
    const v = (k: string) => joindre(cells[k] ?? []);
    l.partie = v("partie");
    l.emplacement = v("emplacement");
    l.composant = v("composant");
    l.fournisseur = v("fournisseur");
    l.reference = v("reference");
    l.couleur = v("couleur");
    const segs = l.composant.replace(/^-\s*/, "").split(/\s+-\s+/).map((s) => s.trim()).filter(Boolean);
    l.composant = l.composant.replace(/^-\s*/, "");
    l.code = /\s-\s/.test(l.composant) ? (segs[0] ?? "").replace(/^-\s*/, "") : "";
    if (!l.fournisseur && segs.length >= 4) l.fournisseur = segs[2];
    if (!l.reference && segs.length >= 4) l.reference = segs.slice(3).join(" - ");
    l.laize = nombre(v("laize"));
    l.unite = uniteNormale(v("unite"));
    const emploi = nombre(v("emploi"));
    const dim = v("dimension");
    if (Object.keys(qtes).length) {
      const q: Record<string, number> = {};
      for (const [t, s] of Object.entries(qtes)) {
        const n = nombre(s);
        if (n !== null) q[t] = n;
      }
      l.qteParTaille = q;
      const val = [...new Set(Object.values(q))];
      l.qteParPiece = val.length === 1 ? val[0] : null;
    } else l.qteParPiece = emploi;
    if (Object.keys(dims).length) l.dimensionParTaille = dims;
    else if (dim) l.dimensionParTaille = { "*": dim };
    const com = v("commentaires");
    if (com) l.commentaires.unshift(com);
    l.repartition = lireRepartition(l.commentaires);
    return l;
  });
  if (attendu && attendu !== lignesOut.length) {
    alertes.push({ niveau: "bloquant", code: "lignes_manquantes", onglet: "nomenclature", message: `Le dossier annonce ${attendu} composants, ${lignesOut.length} ont été lus.` });
  }
  return lignesOut;
}

/* ───────────── mesures ───────────── */

type TableMesures = { tailles: string[]; base: boolean; points: PointMesure[]; attendu: number; pages: number[]; informatifs: boolean };

const RE_TAILLE = /^(T\d{1,2}|\d{2,3}|X{0,4}[SL]|XS|M|TU)$/;

function lireTablesMesures(pages: PagePdf[]): TableMesures[] {
  const tables: TableMesures[] = [];
  let cur: TableMesures | null = null;
  for (const p of pages) {
    const b = bandeau(p, 80);
    if (!/TABLEAU DE MESURES|Tableau de mesures/i.test(b)) continue;
    const ls = lignes(p.frags);
    const iT = ls.findIndex((l) => l.frags.some((f) => /^Code$/i.test(f.s)) && l.frags.some((f) => /^Tol/i.test(f.s)));
    if (iT < 0) continue;
    const tete = ls[iT].frags;
    const fTol = tete.find((f) => /^Tol/i.test(f.s))!;
    const fTailles = tete.filter((f) => f.x0 > fTol.x1 && RE_TAILLE.test(f.s.trim()));
    if (!fTailles.length) continue;
    const sousTete = ls.slice(iT + 1, iT + 3).map((l) => l.texte).join(" ");
    const base = /Patronnage|Fini/.test(sousTete);
    const nomsT = fTailles.map((f) => f.s.trim());
    const cpt = compteResultats(p);
    const nouvelle = !cur || cur.tailles.join() !== nomsT.join() || cur.base !== base || (cpt && cpt.de === 1);
    if (nouvelle) {
      cur = { tailles: nomsT, base, points: [], attendu: cpt?.sur ?? 0, pages: [], informatifs: false };
      tables.push(cur);
    }
    const table = cur!;
    table.pages.push(p.n);
    // colonnes de texte (bord gauche) jusqu'à « Mesure avec retrait » / Tol
    const codes = tete.filter((f) => /^Code$/i.test(f.s));
    const ent: { cle: string; x0: number }[] = [];
    codes.forEach((f, k) => ent.push({ cle: codes.length > 1 && k === 0 ? "code2" : "code", x0: f.x0 }));
    for (const f of tete) {
      const s = f.s.trim();
      if (/^Dimension$|^Mesure$/i.test(s)) ent.push({ cle: "libelle", x0: f.x0 });
      else if (/^Dimension \(EN\)$/i.test(s)) ent.push({ cle: "libelleEn", x0: f.x0 });
      else if (/^Precisions?$/i.test(s)) ent.push({ cle: "precision", x0: f.x0 });
      else if (/^Precision \(EN\)$/i.test(s)) ent.push({ cle: "precisionEn", x0: f.x0 });
      else if (/^Mesure avec/i.test(s)) ent.push({ cle: "retrait", x0: f.x0 });
    }
    const texte = colonnesDepuisGauches(ent, 4, fTol.x0 - 12);
    const colTol: Colonne = { cle: "tol", x0: fTol.x0 - 14, x1: (fTol.x1 + fTailles[0].x0) / 2, centre: centre(fTol) };
    const colsT = colonnesDepuisCentres(fTailles.map((f) => ({ cle: f.s.trim(), centre: centre(f) })), colTol.x1, p.w);
    const colCode = texte.find((c) => c.cle === "code2") ?? texte.find((c) => c.cle === "code")!;
    let informatif = false;
    let pt: (PointMesure & { cells: Record<string, string[]> }) | null = null;
    for (const l of ls.slice(iT + 1)) {
      if (estLigneFin(l)) break;
      if (/MESURES INFORMATIVES/i.test(l.texte)) {
        informatif = true;
        table.informatifs = true;
        continue;
      }
      const fr = sansIcones(l.frags);
      if (!fr.length) continue;
      const tol = fr.find((f) => colonneDe(f, [colTol], "centre") && nombre(f.s) !== null);
      const codeF = fr.find((f) => colonneDe(f, [colCode], "gauche") && /^[A-Z]{1,4}\d*[A-Z0-9]*$/.test(f.s.trim()));
      if (codeF && tol) {
        const t = nombre(tol.s)!;
        pt = {
          code: "", code2: "", libelle: "", libelleEn: "", precision: "", tolMoins: Math.abs(t), tolPlus: Math.abs(t),
          valeurs: {}, informatif, origine: { page: p.n, y: Math.round(l.y) }, cells: {},
        };
        table.points.push(pt);
      }
      if (!pt) continue;
      for (const f of fr) {
        if (f === tol) continue;
        const ct = colonneDe(f, colsT, "centre");
        if (ct) {
          const n = nombre(f.s);
          if (n !== null && pt.valeurs[ct.cle] === undefined) pt.valeurs[ct.cle] = n;
          continue;
        }
        const c = colonneDe(f, texte, "gauche");
        if (c) (pt.cells[c.cle] ??= []).push(f.s);
      }
    }
  }
  for (const t of tables) {
    for (const pt0 of t.points) {
      const pt = pt0 as PointMesure & { cells?: Record<string, string[]> };
      const c = pt.cells ?? {};
      const v = (k: string) => joindre(c[k] ?? []);
      pt.code = v("code");
      pt.code2 = c.code2 ? v("code2") : "";
      // Centric (Claudie Pierlot) : « FR | EN » dans une seule colonne
      let lib = v("libelle");
      let libEn = v("libelleEn");
      if (!libEn && lib.includes("|")) [lib, libEn] = lib.split("|").map((s) => s.trim());
      let prec = v("precision");
      if (prec.includes("|")) prec = prec.split("|")[0].trim();
      pt.libelle = lib;
      pt.libelleEn = libEn;
      pt.precision = prec.replace(/^\|$/, "");
      delete pt.cells;
    }
  }
  return tables;
}

/* ───────────── évaluation prototype & essayage ───────────── */

function lireEvaluations(pages: PagePdf[]): PointVigilance[] {
  const out: PointVigilance[] = [];
  for (const p of pages) {
    const b = bandeau(p, 80);
    const m = /(Evaluation Prototype \d*)/i.exec(b);
    if (!m) continue;
    const date = /Sauvegard[ée] (\d{2}\/\d{2}\/\d{4})/.exec(b)?.[1] ?? "";
    const ls = lignes(p.frags);
    const iT = ls.findIndex((l) => l.frags.some((f) => /^Code$/i.test(f.s)) && l.frags.some((f) => /^Tol/i.test(f.s)));
    const iS = ls.findIndex((l, k) => k > iT && l.frags.some((f) => /^Cible$/i.test(f.s)));
    if (iT < 0 || iS < 0) continue;
    const taille = ls[iT].frags.find((f) => RE_TAILLE.test(f.s.trim()) && f.x0 > ls[iT].frags.find((g) => /^Tol/i.test(g.s))!.x1)?.s.trim() ?? "";
    const sous = ls[iS].frags;
    const col = (re: RegExp) => sous.find((f) => re.test(f.s));
    const cCible = col(/^Cible$/i), cMes = col(/^Mesur[ée]$/i), cEc = col(/^Ecart$/i);
    const fTol = ls[iT].frags.find((f) => /^Tol/i.test(f.s))!;
    const fCom = ls[iT].frags.find((f) => /^Commentaire$/i.test(f.s));
    const fCode = ls[iT].frags.find((f) => /^Code$/i.test(f.s))!;
    const fDim = ls[iT].frags.find((f) => /^Dimension$/i.test(f.s));
    if (!cCible || !cMes) continue;
    const centres = colonnesDepuisCentres(
      [
        { cle: "tol", centre: centre(fTol) },
        { cle: "cible", centre: centre(cCible) },
        { cle: "mesure", centre: centre(cMes) },
        ...(cEc ? [{ cle: "ecart", centre: centre(cEc) }] : []),
        ...(col(/^OK$/i) ? [{ cle: "ok", centre: centre(col(/^OK$/i)!) }] : []),
      ],
      fTol.x0 - 20,
      fCom ? fCom.x0 - 5 : p.w,
    );
    for (const l of ls.slice(iS + 1)) {
      if (estLigneFin(l)) break;
      const fr = sansIcones(l.frags);
      const code = fr.find((f) => f.x0 >= fCode.x0 - 6 && f.x0 < fCode.x1 + 15 && /^[A-Z]{1,4}\d*[A-Z0-9]*$/.test(f.s.trim()));
      if (!code) continue;
      const val: Record<string, number> = {};
      for (const f of fr) {
        const c = colonneDe(f, centres, "centre");
        const n = nombre(f.s);
        if (c && n !== null && val[c.cle] === undefined) val[c.cle] = n;
      }
      const libelle = fDim ? fr.filter((f) => f.x0 >= fDim.x0 - 4 && f.x0 < fDim.x0 + 110).map((f) => f.s).join(" ") : "";
      const commentaire = fCom ? fr.filter((f) => f.x0 >= fCom.x0 - 4).map((f) => f.s).join(" ") : "";
      if (val.mesure !== undefined && val.cible !== undefined && val.tol !== undefined) {
        const ecart = val.ecart ?? Math.round((val.mesure - val.cible) * 100) / 100;
        const tol = Math.abs(val.tol);
        if (Math.abs(ecart) > tol + 1e-9) {
          out.push({
            categorie: "evaluation",
            texte: `${m[1]} — ${code.s.trim()} ${libelle} : mesuré ${val.mesure} pour ${val.cible} (écart ${ecart > 0 ? "+" : ""}${ecart}, tolérance ±${tol})`,
            auteur: "",
            date,
            mesure: { code: code.s.trim(), libelle, taille, cible: val.cible, mesure: val.mesure, ecart, tolMoins: tol, tolPlus: tol },
            origine: { page: p.n, y: Math.round(l.y) },
          });
        }
      }
      if (commentaire && nombre(commentaire) === null) {
        out.push({ categorie: "evaluation", texte: `${m[1]} — ${code.s.trim()} ${libelle} : ${commentaire}`, auteur: "", date, origine: { page: p.n, y: Math.round(l.y) } });
      }
    }
  }
  return out;
}

function lireEssayages(pages: PagePdf[]): PointVigilance[] {
  const out: PointVigilance[] = [];
  const vus = new Set<string>();
  for (const p of pages) {
    const b = bandeau(p, 45);
    const m = /(ESSAYAGE DE PROD[^|]*?P\d+|ESSAYAGE[^|]{0,30})/i.exec(b + " " + bandeau(p, 30));
    if (!m && !/ESSAYAGE/i.test(lignes(p.frags).slice(0, 4).map((l) => l.texte).join(" "))) continue;
    const titre = /ESSAYAGE[^\n]*?P\d+/i.exec(lignes(p.frags).slice(0, 4).map((l) => l.texte).join(" "))?.[0] ?? "Essayage";
    const ls = lignes(p.frags).filter((l) => l.y > 60 && !/^Page \d+ of/.test(l.texte));
    let auteur = "";
    let date = "";
    let section = "";
    let courant: PointVigilance | null = null;
    let xBase: number | null = null;
    for (const l of ls) {
      const t = l.texte.replace(/[-]/g, "").trim();
      if (!t) continue;
      if (/^\d{2}\/\d{2}$/.test(t)) {
        date = t;
        continue;
      }
      const a = /^(.+?)\s+(\d{1,2}:\d{2})$/.exec(t);
      if (a && !auteur && !/^-/.test(t)) {
        auteur = a[1];
        continue;
      }
      if (/^ESSAYAGE/i.test(t) || /MFPCM|CFPSH|E\d\d\s/.test(t) || /En cours/.test(t)) continue;
      if (/^[A-ZÀ-Ü0-9 '&/.-]{4,}$/.test(t) && !/^-/.test(t)) {
        section = t;
        courant = null;
        continue;
      }
      if (/^-\s*/.test(t)) {
        const texte = t.replace(/^-\s*/, "");
        if (/^RAS$/i.test(texte)) {
          courant = null;
          continue;
        }
        courant = { categorie: "essayage", texte: (section ? `[${section}] ` : "") + texte, auteur, date, origine: { page: p.n, y: Math.round(l.y) } };
        out.push(courant);
        continue;
      }
      // texte libre (pages photos, conclusion) : une phrase = un point ; une
      // ligne en retrait complète le point en cours
      const x = l.frags.find((f) => !estIcone(f.s))!.x0;
      const base = xBase ?? (xBase = x);
      const retrait = x > base + 8;
      const suite = courant && (retrait || /^\p{Ll}/u.test(t) || !(/^\p{Lu}/u.test(t) || /^\d+\//.test(t)));
      if (courant && suite) {
        const sep = retrait && /^\p{Lu}/u.test(t) && !/[,]$/.test(courant.texte.trim()) && !/:$/.test(courant.texte.trim()) ? " ; " : " ";
        courant.texte += sep + t;
      }
      else {
        courant = { categorie: "essayage", texte: t, auteur, date, origine: { page: p.n, y: Math.round(l.y) } };
        out.push(courant);
      }
    }
    void titre;
  }
  // une même consigne recopiée sur les pages photos n'est gardée qu'une fois
  return out.filter((v) => {
    const k = norm(v.texte.replace(/^\[[^\]]*\]\s*/, ""));
    if (vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

/* ───────────── assemblage ───────────── */

export function analyserCentric(pages: PagePdf[]): DossierExtrait {
  const d = dossierVide("centric", VERSION_CENTRIC);
  const p1 = pages.find((p) => /Propri[ée]t[ée]s/.test(lignes(p.frags).slice(0, 8).map((l) => l.texte).join(" "))) ?? pages[0];
  const b1 = bandeau(pages[1] ?? p1, 80);
  const enTete = /\b([EH]\d{2})\s+([A-Z]{2,}[A-Z0-9]*\d)\s*-\s*(\S+)/.exec(bandeau(p1, 80) + " " + b1);
  d.modele.saison = enTete?.[1] ?? "";
  d.modele.reference = valeurDe(p1, /^Code Produit$/, LIBELLES_PROPRIETES) || enTete?.[2] || "";
  d.modele.nom = valeurDe(p1, /^Nom$/, LIBELLES_PROPRIETES) || enTete?.[3] || "";
  d.modele.client = MARQUES.find(([re]) => re.test(d.modele.reference))?.[1] ?? "";
  d.modele.description = valeurDe(p1, /^Description du produit$/, LIBELLES_PROPRIETES, true);
  const plage = valeurDe(p1, /^Tailles$/, LIBELLES_PROPRIETES);
  d.modele.tailleBase = valeurDe(p1, /^Taille par d[ée]faut$/, LIBELLES_PROPRIETES);
  const fam = /^(\p{L}+)/u.exec(d.modele.description)?.[1] ?? "";
  d.modele.famille = fam ? fam[0].toUpperCase() + fam.slice(1).toLowerCase() : "";
  for (const p of pages.slice(0, 4)) {
    const c = valeurDe(p, /^Composition$/, /^(Informations|Entretien|Mati[èe]re principale)$/, true);
    if (c) {
      d.modele.composition = c.replace(/\s*Informations r[ée]glementaires.*$/, "");
      break;
    }
  }

  d.nomenclature = lireNomenclature(pages, d.alertes);

  const tables = lireTablesMesures(pages);
  // le barème gradué (toutes les tailles) prime sur le tableau « taille de base »
  const choix = [...tables].sort((a, b) => Number(a.base) - Number(b.base) || b.tailles.length - a.tailles.length)[0];
  if (choix) {
    d.taillesMesures = choix.tailles;
    d.mesures = choix.points;
    d.tailleBaseMesures = d.modele.tailleBase;
    if (choix.attendu && choix.attendu !== choix.points.length) {
      // Centric compte aussi les mesures « informatives pour le digital »,
      // qu'il n'imprime pas sous la ligne de séparation
      const masques = choix.informatifs && choix.attendu > choix.points.length;
      d.alertes.push(
        masques
          ? { niveau: "info", code: "mesures_informatives", onglet: "mesures", message: `${choix.attendu - choix.points.length} mesure(s) « informatives pour le digital » comptées par le dossier mais non imprimées : non importées.` }
          : { niveau: "bloquant", code: "lignes_manquantes", onglet: "mesures", message: `Le tableau de mesures annonce ${choix.attendu} points, ${choix.points.length} ont été lus.` },
      );
    }
    if (tables.length > 1) {
      const autres = tables.filter((t) => t !== choix).map((t) => `${t.base ? "taille de base" : t.tailles.join("-")} (p. ${t.pages.join(", ")})`);
      d.alertes.push({ niveau: "info", code: "plusieurs_tableaux", onglet: "mesures", message: `Plusieurs tableaux de mesures : retenu le tableau gradué ${choix.tailles.join("-")} (p. ${choix.pages.join(", ")}) ; ignoré ${autres.join(", ")}.` });
    }
  }
  d.modele.tailles = tailles(plage, d.taillesMesures.length ? d.taillesMesures : []);
  d.vigilance = [...lireEvaluations(pages), ...lireEssayages(pages)];
  // pages « Images nommées » : consignes en images (détails techniques,
  // thermocollage, étiquetage…) — non lisibles par le code, signalées
  const images = pages.filter((p) => {
    const corps = p.frags.filter((f) => f.y > 70 && f.y < p.h - 20);
    return corps.length > 0 && corps.every((f) => /^Images nomm[ée]es$/i.test(f.s));
  });
  if (images.length) {
    const titres = [...new Set(images.map((p) => p.frags.filter((f) => f.y < 70 && f.x0 > 530 && f.x0 < 670 && !/^En cours|^\d|Produit à|^DT -/i.test(f.s)).map((f) => f.s).join(" ")).filter(Boolean))];
    const nums = images.map((p) => p.n);
    const plages: string[] = [];
    for (let i = 0; i < nums.length; i++) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      plages.push(j > i ? `${nums[i]}–${nums[j]}` : `${nums[i]}`);
      i = j;
    }
    d.alertes.push({ niveau: "info", code: "consignes_images", onglet: "vigilance", message: `${images.length} page(s) de consignes en images (p. ${plages.join(", ")})${titres.length ? ` — ${titres.join(", ")}` : ""} : non lisibles par le code, à consulter sur le PDF joint au modèle.` });
  }
  return d;
}
