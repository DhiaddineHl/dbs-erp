import { centre, lignes, nombre, type Fragment, type Ligne, type PagePdf } from "../extraction/pdf";
import { joindre, norm } from "../extraction/outils";
import { dossierVide, ligneVide, type DossierExtrait, type LigneNomenclature, type PointMesure, type PointVigilance } from "../modele";

/* Analyseur Gérard Darel : classeur Excel (5 onglets) exporté en PDF — ou
 * le classeur lui-même (.xlsx), converti en pages par extraction/xlsx.ts.
 *
 *  p1 consignes de montage (FR | EN), annotations du dessin, coutures
 *  p2 matières (DB1, TH1…), parfois « ??? »
 *  p3 fils, composition, consignes de repassage / thermocollage
 *  p4 tableau de mesures : MESURES PATRONS (en-tête vertical), GRADA, T0…T4,
 *     puis des colonnes « ##### » (tailles non nommées : la cellule Excel
 *     était trop étroite), TOLERANCES ; bloc GRADATION ELASTIQUE (smocks)
 *  p5 nomenclature par taille : pour chaque taille un code (taille de la puce,
 *     diamètre du bouton, référence de cintre…) et une quantité. */

export const VERSION_GD = "gerard-darel/1";

export function estGerardDarel(pages: PagePdf[]): boolean {
  const t = pages.slice(0, 2).map((p) => p.frags.filter((f) => f.y < 120).map((f) => f.s).join(" ")).join(" ");
  return /G[ée]rard Darel/i.test(t) && /MODELE \/ STYLE/i.test(t);
}

const estCode = (s: string) => /^T\d$|^#+$/.test(s.trim());

/* ───────────── en-tête commun ───────────── */

function valeurApres(p: PagePdf, re: RegExp, xMax = Infinity): string {
  for (const l of lignes(p.frags)) {
    const i = l.frags.findIndex((f) => re.test(f.s));
    if (i >= 0) {
      const f = l.frags[i];
      const m = re.exec(f.s);
      const reste = f.s.slice((m?.index ?? 0) + (m?.[0].length ?? 0)).trim();
      if (reste) return reste;
      const suiv = l.frags[i + 1];
      if (suiv && suiv.x0 < xMax) return suiv.s.trim();
    }
  }
  return "";
}

/** Ligne MODELE / STYLE : la valeur est sur la ligne du dessous, dans la colonne du libellé. */
function sousLibelle(p: PagePdf, re: RegExp): string {
  const ls = lignes(p.frags);
  for (let i = 0; i < ls.length; i++) {
    const f = ls[i].frags.find((x) => re.test(x.s));
    if (!f) continue;
    for (const l of ls.slice(i + 1, i + 5)) {
      const v = l.frags.find((x) => Math.abs(x.x0 - f.x0) < 6 && x.s.trim() !== "*");
      if (v) return v.s.trim();
    }
  }
  return "";
}

/* ───────────── p5 : nomenclature par taille ───────────── */

type Sous = { taille: string; type: "code" | "qt"; x0: number };

function lireNomenclature(p: PagePdf, d: DossierExtrait) {
  const ls = lignes(p.frags);
  const iT = ls.findIndex((l) => l.frags.filter((f) => /^T\d$/.test(f.s.trim())).length >= 2);
  const iS = ls.findIndex((l, k) => k > iT && l.frags.some((f) => /^Composant$/i.test(f.s)) && l.frags.some((f) => /^Qt$/i.test(f.s)));
  if (iT < 0 || iS < 0) return { tailles: [] as string[], nom: "" };
  const titres = ls[iT].frags.filter((f) => f.x0 > 200); // T0…T4 puis C4001, C4050…
  const sous = ls[iS].frags;
  const xLib = sous.find((f) => /Libell[ée]/i.test(f.s))?.x0 ?? 77;
  const xApp = sous.find((f) => /^Approv/i.test(f.s))?.x0 ?? 185;
  // chaque titre (taille ou coloris) couvre un couple Code / Qt
  const codes = sous.filter((f) => /^Code$/i.test(f.s));
  const qts = sous.filter((f) => /^Qt$/i.test(f.s));
  const cols: Sous[] = [];
  const tailles: string[] = [];
  const coloris: string[] = [];
  for (const t of titres) {
    const c = codes.find((f) => Math.abs(f.x0 - t.x0) < 8);
    const q = qts.find((f) => c && f.x0 > c.x0 && f.x0 - c.x0 < 45);
    if (!c || !q) continue;
    const nom = t.s.trim();
    (/^T\d$/.test(nom) ? tailles : coloris).push(nom);
    cols.push({ taille: nom, type: "code", x0: c.x0 - 3 }, { taille: nom, type: "qt", x0: q.x0 - 3 });
  }
  cols.sort((a, b) => a.x0 - b.x0);
  const colDe = (f: Fragment) => {
    let r: Sous | null = null;
    for (const c of cols) if (f.x0 >= c.x0) r = c;
    return r;
  };
  for (const l of ls.slice(iS + 1)) {
    const fr = l.frags;
    const code = fr.find((f) => f.x0 < xLib - 4);
    if (!code) continue;
    const ln: LigneNomenclature = ligneVide("", { page: p.n, y: Math.round(l.y) });
    ln.code = code.s.trim();
    ln.composant = fr.filter((f) => f.x0 >= xLib - 4 && f.x0 < xApp - 4).map((f) => f.s).join(" ").trim();
    ln.partie = fr.filter((f) => f.x0 >= xApp - 4 && f.x0 < (cols[0]?.x0 ?? 230)).map((f) => f.s).join(" ").trim(); // Interne / Externe
    const qte: Record<string, number> = {};
    const dim: Record<string, string> = {};
    const coul: Record<string, string> = {};
    for (const f of fr) {
      const c = colDe(f);
      if (!c) continue;
      if (tailles.includes(c.taille)) {
        if (c.type === "qt") {
          const n = nombre(f.s);
          if (n !== null) qte[c.taille] = n;
        } else dim[c.taille] = f.s.trim();
      } else if (c.type === "code") coul[c.taille] = f.s.trim();
    }
    ln.qteParTaille = qte;
    if (Object.keys(dim).length) ln.dimensionParTaille = dim;
    const vals = tailles.map((t) => qte[t]).filter((v) => v !== undefined);
    ln.qteParPiece = vals.length === tailles.length && vals.every((v) => v === vals[0]) ? vals[0] : null;
    ln.couleur = Object.entries(coul).map(([k, v]) => `${k} : ${v}`).join(" · ");
    ln.famille = famille(ln.composant, ln.code);
    ln.unite = ln.famille === "Tissu" ? "m" : /THERMO/i.test(ln.composant) ? "m" : "pcs";
    d.nomenclature.push(ln);
  }
  const nom = ls.find((l) => l.y > ls[iT].y - 4 && l.y < ls[iT].y + 4)?.frags.find((f) => f.x0 < xLib)?.s.trim() ?? "";
  return { tailles, nom };
}

function famille(lib: string, code: string): string {
  if (/^F\d+/.test(code)) return "Tissu";
  if (/THERMO/i.test(lib)) return "Thermocollant";
  if (/BOUTON|PRESSION|ELASTIQUE|ZIP/i.test(lib)) return "Fournitures";
  if (/ETIQUETTE|PUCE|GRIFFE|ROND DE TAILLE/i.test(lib)) return "Étiquetage";
  if (/HOUSSE|CINTRE/i.test(lib)) return "Conditionnement";
  return "Fournitures";
}

/* ───────────── p4 : mesures ───────────── */

function lireMesures(p: PagePdf, d: DossierExtrait) {
  const ls = lignes(p.frags);
  const iTete = ls.findIndex((l) => l.frags.some((f) => /^DESIGNATIONS?$/i.test(f.s)));
  if (iTete < 0) return null;
  const tete = ls[iTete].frags.filter((f) => estCode(f.s));
  // tailles : T0…T4 nommées, puis ##### (non nommées) → T5?, T6?
  const noms = tete.map((f, i) => {
    const s = f.s.trim();
    if (/^T\d$/.test(s)) return s;
    const precedent = tete.slice(0, i).reverse().find((x) => /^T\d$/.test(x.s.trim()));
    const n = precedent ? Number(precedent.s.trim().slice(1)) + (i - tete.indexOf(precedent)) : i;
    return `T${n}?`;
  });
  const nonNommees = noms.filter((n) => n.endsWith("?"));
  const pas = tete.length > 1 ? centre(tete[1]) - centre(tete[0]) : 27;
  const colsT = tete.map((f, i) => ({ cle: noms[i], c: centre(f) }));
  // en-têtes verticaux : MESURES PATRONS Txx, GRADA, TOLERANCES
  const v = p.verticaux ?? [];
  const xPatron = v.find((f) => /PATRONS?/i.test(f.s));
  const tPatron = /T\s?(\d{2})/.exec(xPatron?.s ?? "")?.[1] ?? "";
  const xGrada = v.find((f) => /^GRADA/i.test(f.s));
  const xTol = v.find((f) => /^TOL[ÉE]RANCES?/i.test(f.s));
  const cPatron = xPatron ? (xPatron.x0 + xPatron.x1) / 2 - 3 : centre(tete[0]) - 2.3 * pas;
  const cGrada = xGrada ? (xGrada.x0 + xGrada.x1) / 2 : centre(tete[0]) - pas;
  const cTol = xTol ? (xTol.x0 + xTol.x1) / 2 : centre(tete[tete.length - 1]) + pas;
  const xLabelMax = cPatron - pas / 2 - 4;
  const proche = (f: Fragment, c: number) => Math.abs(centre(f) - c) < pas * 0.5;

  type Rang = { l: Ligne; pt: PointMesure; patron: number | null; grada: number | null; elastique: boolean };
  const rangs: Rang[] = [];
  const textes: Ligne[] = [];
  let elastique = false;
  for (const l of ls.slice(iTete + 1)) {
    const fr = l.frags.filter((f) => f.x0 < cTol + pas * 0.6);
    if (!fr.length) continue;
    const valeurs = fr.filter((f) => f.x0 > xLabelMax && nombre(f.s) !== null);
    const dansTailles = valeurs.filter((f) => colsT.some((c) => proche(f, c.c)));
    if (dansTailles.length >= 3) {
      const code = fr.find((f) => f.x1 < 40)?.s.trim() ?? "";
      const pt: PointMesure = {
        code, code2: "", libelle: "", libelleEn: "", precision: "", tolMoins: 0, tolPlus: 0,
        valeurs: {}, informatif: false, origine: { page: p.n, y: Math.round(l.y) },
      };
      let patron: number | null = null, grada: number | null = null;
      for (const f of valeurs) {
        const n = nombre(f.s)!;
        const c = colsT.find((x) => proche(f, x.c));
        if (c) pt.valeurs[c.cle] = n;
        else if (proche(f, cTol)) pt.tolMoins = pt.tolPlus = Math.abs(n);
        else if (proche(f, cGrada)) grada = n;
        else if (Math.abs(centre(f) - cPatron) < pas) patron = n;
      }
      rangs.push({ l, pt, patron, grada, elastique });
      continue;
    }
    if (fr[0].x0 > 170 && fr[0].x0 < xLabelMax) {
      // titre de bloc centré (MESURES PRISES SUR…, GRADATION ELASTIQUE…)
      if (/ELASTI/i.test(l.texte)) elastique = true;
      continue;
    }
    const lab = fr.filter((f) => f.x1 <= xLabelMax + 30 && f.x0 < xLabelMax);
    if (!lab.length) continue;
    textes.push({ ...l, frags: lab });
  }
  // libellés : sur la ligne du point et sur les lignes voisines sans valeur
  for (const r of rangs) {
    r.pt.libelle = r.l.frags.filter((f) => f.x0 >= 40 && f.x1 <= xLabelMax + 30 && nombre(f.s) === null).map((f) => f.s).join(" ");
  }
  for (const t of textes) {
    let best: Rang | null = null;
    for (const r of rangs) if (!best || Math.abs(r.l.y - t.y) < Math.abs(best.l.y - t.y)) best = r;
    if (!best || Math.abs(best.l.y - t.y) > 16) continue;
    const s = t.frags.map((f) => f.s).join(" ");
    best.pt.libelle = t.y < best.l.y ? joindre([s, best.pt.libelle]) : joindre([best.pt.libelle, s]);
  }
  for (const r of rangs) {
    const [fr, ...en] = r.pt.libelle.split(/\s*\/\s+/);
    r.pt.libelle = (fr ?? "").trim();
    r.pt.libelleEn = en.join(" / ").trim();
    if (!r.pt.code || r.pt.code === "*") r.pt.code = r.elastique ? "ELAST" : "";
  }
  const points = rangs.map((r) => r.pt);
  const toutes = noms.filter((n) => points.some((p) => p.valeurs[n] !== undefined));

  if (nonNommees.length) {
    d.alertes.push({
      niveau: "info", code: "tailles_non_nommees", onglet: "mesures",
      message: `${nonNommees.length} colonne(s) de taille sans nom dans l'en-tête (« ##### » : cellule Excel trop étroite à l'export) — valeurs gardées sous ${nonNommees.join(", ")}, d'après la suite des tailles.`,
    });
  }
  // contrôles : gradation et mesure patron
  const base = d.modele.tailleBase || "T2";
  for (const r of rangs) {
    const vs = noms.filter((n) => !n.endsWith("?")).map((n) => r.pt.valeurs[n]);
    if (r.grada !== null && vs.every((x) => x !== undefined)) {
      const sauts = vs.slice(1).map((x, i) => Math.round((x! - vs[i]!) * 100) / 100);
      if (sauts.some((s) => Math.abs(s - r.grada!) > 0.02)) {
        d.alertes.push({ niveau: "attention", code: "gradation", onglet: "mesures", origine: r.pt.origine, message: `${r.pt.code} ${r.pt.libelle} : gradation annoncée ${r.grada}, écarts lus ${sauts.join(" / ")}.` });
      }
    }
    const vb = r.pt.valeurs[base];
    if (r.patron !== null && vb !== undefined && Math.abs(r.patron - vb) > r.pt.tolPlus + 1e-9) {
      d.alertes.push({ niveau: "attention", code: "patron_hors_tolerance", onglet: "mesures", origine: r.pt.origine, message: `${r.pt.code} ${r.pt.libelle} : mesure patron ${r.patron} pour ${vb} en ${base} (tolérance ±${r.pt.tolPlus}).` });
    }
  }
  return { points, tailles: toutes, tPatron, elastiques: rangs.filter((r) => r.elastique).map((r) => r.pt) };
}

/* ───────────── p1 / p3 : consignes ───────────── */

/** Paragraphes : lignes successives (écart ≤ 13 pt) d'une même zone. */
function paragraphes(ls: Ligne[], filtre: (f: Fragment) => boolean): { y: number; texte: string }[] {
  const out: { y: number; x: number; texte: string; yDer: number }[] = [];
  for (const l of ls) {
    // une ligne peut porter plusieurs blocs côte à côte : on coupe aux grands blancs
    const blocs: Fragment[][] = [];
    for (const f of l.frags.filter(filtre)) {
      const b = blocs[blocs.length - 1];
      if (b && f.x0 - b[b.length - 1].x1 < 40) b.push(f);
      else blocs.push([f]);
    }
    for (const fr of blocs) {
      const s = fr.map((f) => f.s).join(" ").trim();
      // suite d'un paragraphe ouvert : même alignement, ligne suivante
      const der = [...out].reverse().find((o) => Math.abs(o.x - fr[0].x0) <= 15 && l.y - o.yDer <= 13);
      if (der && !/^-/.test(s)) {
        der.texte = joindre([der.texte, s]);
        der.yDer = l.y;
      } else out.push({ y: l.y, x: fr[0].x0, texte: s, yDer: l.y });
    }
  }
  return out.sort((a, b) => a.y - b.y);
}

/** Garde la partie française d'un texte bilingue « FR / EN ». */
function francais(s: string): string {
  const m = /^(.{12,}?)\s*\/\s+\S/.exec(s);
  return (m ? m[1] : s).replace(/\s*:\s*$/, "").trim();
}

function consignes(pages: PagePdf[]): PointVigilance[] {
  const out: PointVigilance[] = [];
  const pousser = (texte: string, p: PagePdf, y: number, categorie = "consigne") => {
    const t = texte.replace(/\s+/g, " ").trim();
    if (t.length > 3 && !out.some((o) => norm(o.texte) === norm(t))) out.push({ categorie, texte: t, auteur: "", date: "", origine: { page: p.n, y: Math.round(y) } });
  };
  const p1 = pages[0];
  if (p1) {
    const ls = lignes(p1.frags);
    const xFr = p1.frags.find((f) => /^CONSIGNES DE MONTAGE$/i.test(f.s))?.x0 ?? 460;
    const xEn = p1.frags.find((f) => /^WORKMANSHIP/i.test(f.s))?.x0 ?? 640;
    // colonne « consignes de montage » (FR seulement) jusqu'au dessin
    const haut = ls.filter((l) => l.y > 70 && l.y < 140);
    let titre = "";
    for (const pa of paragraphes(haut, (f) => f.x0 >= xFr - 40 && f.x0 < xEn - 30)) {
      if (/:\s*$/.test(pa.texte)) {
        titre = pa.texte.replace(/\s*:\s*$/, "");
        continue;
      }
      // colonne déjà française : « / » y sépare deux consignes
      pousser(titre ? `${titre} : ${pa.texte.replace(/^-\s*/, "")}` : pa.texte.replace(/\s*\/\s*/g, " — ").replace(/ — $/, ""), p1, pa.y);
    }
    // annotations du dessin (bilingues : on garde le français)
    const yCout = ls.find((l) => /COUTURES\s*\/\s*SEAMS/i.test(l.texte))?.y ?? p1.h;
    const dessin = ls.filter((l) => l.y >= 140 && l.y < yCout - 4);
    for (const pa of paragraphes(dessin, (f) => f.x0 > 150)) pousser(francais(pa.texte), p1, pa.y);
    // coutures
    const cout = ls.filter((l) => l.y > yCout + 2 && l.frags.some((f) => f.x0 < 400));
    const lignesCout = cout.map((l) => l.frags.filter((f) => f.x0 < 400).map((f) => f.s).join(" ")).map(francais).map((s) => s.replace(/\s*\/\s*[A-Z][A-Z ]+$/, ""));
    if (lignesCout.length) pousser(`Coutures : ${lignesCout.join(" ; ")}`, p1, yCout, "couture");
  }
  const p3 = pages[2];
  if (p3) {
    const ls = lignes(p3.frags).filter((l) => l.y > 100 && l.y < 300);
    for (const pa of paragraphes(ls, (f) => f.x0 >= 270 && f.x0 < 630 && !/^(Topstitch|Threads|Soft|Don't|avoid|RESPECT FABRIC|FUSING)/i.test(f.s) && nombre(f.s) === null && !/^\d/.test(f.s))) {
      pousser(francais(pa.texte), p3, pa.y);
    }
  }
  return out;
}

/** p3 : composition et fils (ligne du tissu sous l'en-tête des fils). */
function fils(p: PagePdf | undefined) {
  if (!p) return { composition: "", texte: "" };
  const ls = lignes(p.frags);
  const composition = ls.map((l) => l.frags.find((f) => /^\d+\s?%/.test(f.s))?.s).find(Boolean) ?? "";
  const ligne = ls.find((l) => l.frags.some((f) => /^\d+\s?%/.test(f.s)));
  if (!ligne) return { composition, texte: "" };
  const entetes = ls.filter((l) => l.y < ligne.y && l.y > ligne.y - 70).flatMap((l) => l.frags).filter((f) => /^(COATS|GUTERMANN|SABA|SARTEL)$/i.test(f.s));
  const morceaux: string[] = [];
  for (const f of ligne.frags) {
    const e = entetes.filter((h) => Math.abs(h.x0 - f.x0) < 8).map((h) => h.s);
    if (e.length) morceaux.push(`${[...new Set(e)].join("/")} ${f.s}`);
  }
  return { composition, texte: morceaux.length ? `Fils : ${morceaux.join(" · ")}` : "" };
}

/* ───────────── assemblage ───────────── */

export function analyserGerardDarel(pages: PagePdf[]): DossierExtrait {
  const d = dossierVide("gerard-darel", VERSION_GD);
  const p1 = pages[0];
  d.modele.client = "Gérard Darel";
  d.modele.reference = sousLibelle(p1, /^MODELE \/ STYLE$/i);
  const tissu = sousLibelle(p1, /^TISSU \/ FABRIC$/i);
  d.modele.famille = (p1.frags.find((f) => /\/ shirt|\/ dress|\/ skirt|\/ (pant|trouser)s?|\/ jacket|\/ top/i.test(f.s))?.s ?? "").split("/")[0].trim();
  d.modele.saison = valeurApres(p1, /^ÉTÉ|^HIVER|^SAISON\/SEASON\s*:\s*\S+$/i) || (p1.frags.find((f) => /^(ÉTÉ|HIVER|ETE)\s*\d{2}$/i.test(f.s))?.s ?? "");
  d.modele.tailleBase = valeurApres(p1, /^TAILLE \/ SIZE$/i);
  const typeTissu = valeurApres(p1, /^TYPE TISSU$/i);
  d.modele.description = [d.modele.famille, tissu && `tissu ${tissu}`, typeTissu].filter(Boolean).join(" — ");

  const pNom = pages.find((p) => p.frags.some((f) => /^Composant Libell/i.test(f.s)));
  if (pNom) {
    const r = lireNomenclature(pNom, d);
    d.modele.tailles = r.tailles;
    d.modele.nom = r.nom;
    if (d.nomenclature.length) {
      d.alertes.push({ niveau: "attention", code: "unite_deduite", onglet: "nomenclature", message: "Le dossier ne donne pas d'unité : déduite (tissu et thermocollant en mètres, le reste en pièces). Vérifier la colonne Unité avant validation." });
    }
  }
  const pMes = pages.find((p) => p.frags.some((f) => /^DESIGNATIONS?$/i.test(f.s)));
  const m = pMes ? lireMesures(pMes, d) : null;
  if (m) {
    d.mesures = m.points;
    d.taillesMesures = m.tailles;
    d.tailleBaseMesures = d.modele.tailleBase;
  }
  const f3 = fils(pages[2]);
  d.modele.composition = f3.composition;
  d.vigilance = consignes(pages);
  if (f3.texte) d.vigilance.push({ categorie: "consigne", texte: f3.texte, auteur: "", date: "", origine: { page: 3 } });

  controles(pages, d, m);
  return d;
}

/** Les incohérences propres à ce dossier, que l'œil du bureau d'études
 * relève : matières « ??? », puces de taille, diamètre de bouton, élastique
 * des smocks absent de la nomenclature. */
function controles(pages: PagePdf[], d: DossierExtrait, m: ReturnType<typeof lireMesures>) {
  // correspondance T → taille numérique, depuis « MESURES PATRONS T38 » et la taille de base
  const base = d.modele.tailleBase;
  const iBase = d.modele.tailles.indexOf(base);
  const nBase = Number(m?.tPatron || NaN);
  const attendue = (t: string) => (iBase >= 0 && Number.isFinite(nBase) ? String(nBase + 2 * (d.modele.tailles.indexOf(t) - iBase)) : "");
  if (iBase >= 0 && Number.isFinite(nBase)) {
    d.correspondanceTailles = Object.fromEntries(d.modele.tailles.map((t) => [t, attendue(t)]));
    d.alertes.push({ niveau: "info", code: "correspondance_tailles", onglet: "general", message: `Correspondance déduite des mesures patron (${base} = ${nBase}) : ${d.modele.tailles.map((t) => `${t}=${attendue(t)}`).join(", ")}.` });
  }
  d.nomenclature.forEach((l, i) => {
    const dims = l.dimensionParTaille ?? {};
    // puce / rond de taille : le code doit être la taille
    if (/PUCE|ROND DE TAILLE|ETIQUETTE TAILLE/i.test(l.composant) && Number.isFinite(nBase)) {
      const faux = d.modele.tailles.filter((t) => dims[t] && /^\d+$/.test(dims[t]) && dims[t] !== attendue(t));
      if (faux.length) {
        d.alertes.push({ niveau: "bloquant", code: "puce_taille", onglet: "nomenclature", ligne: i, origine: l.origine, message: `${l.composant} : ${faux.map((t) => `${t} porte ${dims[t]} au lieu de ${attendue(t)}`).join(", ")}.` });
      }
    }
    // « BOUTON 12 » mais Ø11 dans les codes taille
    const mb = /BOUTON\S*\s+(\d{1,2})\b/i.exec(l.composant);
    if (mb) {
      const diam = [...new Set(Object.values(dims).filter((v) => /^\d{1,2}$/.test(v)))];
      if (diam.length && !diam.includes(mb[1])) {
        const p1 = pages[0]?.frags.map((f) => f.s).join(" ") ?? "";
        const consigne = /Ø\s?(\d+)\s?mm/i.exec(p1)?.[1];
        d.alertes.push({
          niveau: "attention", code: "diametre_bouton", onglet: "nomenclature", ligne: i, origine: l.origine,
          message: `${l.composant} : le libellé dit ${mb[1]} mais le code taille donne Ø${diam.join("/")}${consigne ? ` (consignes p1 : Ø${consigne} mm)` : ""}. Vérifier le diamètre commandé.`,
        });
      }
    }
  });
  // composant présent sur une partie des tailles seulement (cintres selon taille)
  const parLib = new Map<string, number[]>();
  d.nomenclature.forEach((l, i) => parLib.set(norm(l.composant), [...(parLib.get(norm(l.composant)) ?? []), i]));
  for (const [, idx] of parLib) {
    if (idx.length < 2) continue;
    const couverts = idx.map((i) => Object.keys(d.nomenclature[i].qteParTaille ?? {}));
    const union = new Set(couverts.flat());
    const disjoints = couverts.flat().length === union.size;
    if (disjoints && d.modele.tailles.every((t) => union.has(t))) {
      for (const i of idx) {
        const l = d.nomenclature[i];
        l.commentaires.push(`Selon la taille : ${Object.keys(l.qteParTaille ?? {}).join(", ")}`);
      }
      d.alertes.push({ niveau: "info", code: "selon_taille", onglet: "nomenclature", message: `${d.nomenclature[idx[0]].composant} : ${idx.map((i) => `${d.nomenclature[i].code} pour ${Object.keys(d.nomenclature[i].qteParTaille ?? {}).join("-")}`).join(", ")}.` });
    }
  }
  // élastique des smocks : gradué dans les mesures, absent de la nomenclature
  if (m?.elastiques.length && !d.nomenclature.some((l) => /ELASTI/i.test(l.composant))) {
    d.alertes.push({
      niveau: "bloquant", code: "composant_absent", onglet: "nomenclature",
      message: `Les mesures donnent une gradation d'élastique (${m.elastiques.map((p) => p.libelle).join(", ")}) mais aucun élastique n'est dans la nomenclature. À ajouter avant validation.`,
    });
  }
  // p2 : matières non renseignées
  const p2 = pages[1];
  if (p2) {
    for (const l of lignes(p2.frags)) {
      for (const f of l.frags.filter((x) => /\?{3}/.test(x.s))) {
        const lib = [...l.frags].reverse().find((x) => x.x1 < f.x0 && x.x0 > f.x0 - 110 && !/\?{3}/.test(x.s));
        d.alertes.push({ niveau: "attention", code: "inconnu", onglet: "general", origine: { page: p2.n, y: Math.round(l.y) }, message: `Matière ${lib?.s ?? ""} : référence « ??? » (p. ${p2.n}).` });
      }
    }
  }
}
