import { centre, colonneDe, colonnesDepuisCentres, colonnesDepuisGauches, lignes, nombre, type Colonne, type Fragment, type Ligne, type PagePdf } from "../extraction/pdf";
import { bandeau, compteResultats, estLigneFin, joindre, sansIcones, valeurDe } from "../extraction/outils";
import { dossierVide, ligneVide, lireRepartition, type DossierExtrait, type LigneNomenclature, type PointMesure, type PointVigilance } from "../modele";

/* Analyseur AMI Paris.
 *
 * Nomenclature : le tableau « Placements » est trop large pour la page. Le
 * logiciel l'imprime en DEUX pages côte à côte : composants, emplois et
 * premier coloris sur la page de gauche, coloris suivants (et quantités) sur
 * la page de droite. Les deux pages portent le même repère « Résultats
 * affichés a - b sur n » et les lignes sont dans le même ordre : on les
 * recolle ligne à ligne. Les autres vues des placements (par taille, par
 * coloris, étiquettes) répètent les mêmes composants : elles servent de
 * contrôle, pas de source.
 *
 * Mesures : l'en-tête annonce toute la grille (XXXS à XXXL) mais seules les
 * tailles ouvertes ont une valeur. Chaque valeur est placée sous la taille
 * dont elle est VERTICALEMENT alignée — jamais d'après son rang. */

export const VERSION_AMI = "ami/1";

export function estAmi(pages: PagePdf[]): boolean {
  const t = pages.slice(0, 3).map((p) => bandeau(p, 85)).join(" ");
  return /AMI Paris/i.test(t) && /Placements|Propri[ée]t[ée]s/.test(t);
}

const RE_TAILLE = /^(X{0,4}S|M|X{0,4}L|\d{2})$/;

/* ───────────── nomenclature ───────────── */

type BlocCouleur = { coloris: string; x0: number; x1: number };

function entetes(ls: Ligne[], iTete: number) {
  // l'en-tête des placements s'étale sur 4 lignes serrées
  return ls.slice(iTete, iTete + 5).filter((l) => l.y <= ls[iTete].y + 36);
}

function lirePlacements(pages: PagePdf[], d: DossierExtrait) {
  type Brou = { l: LigneNomenclature; cells: Record<string, string[]>; tailles: Record<string, string>; couleurs: string[] };
  const lignesOut: Brou[] = [];
  const parRepere = new Map<string, Brou[]>();
  let famille = "";
  let attendu = 0;
  // seule la PREMIÈRE vue des placements est lue (1 - n sur N, pages à suivre) ;
  // les vues suivantes (par taille, par coloris, étiquettes) la répètent
  let vue: { sur: number; prochain: number; fini: boolean } | null = null;
  for (const p of pages) {
    if (!/^Placements$/.test(lignes(p.frags).find((l) => l.y > 70 && l.y < 90)?.texte.trim() ?? "")) continue;
    const ls = lignes(p.frags);
    const cpt = compteResultats(p);
    if (!cpt) continue; // les vues « Displaying n groups » sont des répétitions
    const repere = `${cpt.de}-${cpt.a}`;
    const iTete = ls.findIndex((l) => l.y > 90 && l.frags.length >= 3);
    if (iTete < 0) continue;
    const tete = entetes(ls, iTete);
    const tous = tete.flatMap((l) => l.frags);
    const aEmploi = tous.some((f) => /^Emploi$/i.test(f.s));
    const blocs: BlocCouleur[] = tete[0].frags
      .filter((f) => /^\d{2,4} - /.test(f.s))
      .map((f) => ({ coloris: f.s.trim(), x0: f.x0 - 10, x1: Infinity }));
    if (aEmploi) {
      /* page de gauche */
      if (!vue && cpt.de === 1) vue = { sur: cpt.sur, prochain: 1, fini: false };
      if (!vue || vue.fini || cpt.sur !== vue.sur || cpt.de !== vue.prochain) continue;
      vue.prochain = cpt.a + 1;
      vue.fini = cpt.a >= cpt.sur;
      attendu = cpt.sur;
      const l1 = tete[0].frags;
      const fou = l1.filter((f) => /^Fournisseur$/i.test(f.s));
      const ent: { cle: string; x0: number }[] = [];
      if (fou[0]) ent.push({ cle: "codeFournisseur", x0: fou[0].x0 });
      if (fou[1]) ent.push({ cle: "fournisseur", x0: fou[1].x0 });
      const lab: [RegExp, string][] = [
        [/^Placement$/i, "emplacement"], [/^Famille/i, "partie"], [/^Main$/i, "main"], [/^Fourni par$/i, "fourniPar"],
        [/^Composant$/i, "composant"], [/^R[ée]f[ée]rence$/i, "reference"], [/^Emploi$/i, "emploi"], [/^Commentaires$/i, "commentaires"],
        [/^Only for$/i, "only"], [/^Taille$/i, "taille"],
      ];
      for (const f of l1) {
        const r = lab.find(([re]) => re.test(f.s.trim()));
        if (r && !ent.some((e) => e.cle === r[1])) ent.push({ cle: r[1], x0: f.x0 });
      }
      // colonnes du 1er coloris (le titre du coloris est décalé à droite :
      // on se repère sur les sous-titres Couleur / Couleur Code / Commentaires)
      const xTaille = ent.find((e) => e.cle === "taille")?.x0 ?? 0;
      const xCouleur = tous.find((f) => /^Couleur$/i.test(f.s.trim()) && f.x0 > xTaille)?.x0 ?? p.w;
      const xCode = tous.find((f) => /^Couleur Code$/i.test(f.s.trim()) && f.x0 > xCouleur)?.x0 ?? xCouleur + 50;
      const xFinBloc = tous.find((f) => /^Commentaires$/i.test(f.s.trim()) && f.x0 > xCode)?.x0 ?? xCode + 50;
      // tailles du composant (dimension : « 11MM »)
      const fT = tous.filter((f) => RE_TAILLE.test(f.s.trim()) && f.x0 > xTaille - 40 && f.x1 < xCouleur);
      const colsTaille = colonnesDepuisCentres(fT.map((f) => ({ cle: f.s.trim(), centre: centre(f) })));
      const pas = colsTaille.length > 1 ? colsTaille[1].centre - colsTaille[0].centre : 30;
      if (colsTaille.length) {
        colsTaille[0].x0 = colsTaille[0].centre - pas / 2;
        colsTaille[colsTaille.length - 1].x1 = colsTaille[colsTaille.length - 1].centre + pas / 2;
      }
      const texte = colonnesDepuisGauches(ent.filter((e) => e.cle !== "taille"), 4, (colsTaille[0]?.x0 ?? xCouleur) - 1);
      const colEmploi = texte.find((c) => c.cle === "emploi");
      const yFin = tete[tete.length - 1].y;
      const lot: Brou[] = [];
      for (const l of ls) {
        if (l.y <= yFin) continue;
        if (estLigneFin(l)) break;
        const fr = sansIcones(l.frags);
        if (!fr.length) continue;
        const sec = /^(Fabrics|Trims|Labeling|Packaging|[A-Z][\w ]+)\s*\((\d+)\)$/.exec(l.texte.trim());
        if (sec && fr.length === 1) {
          famille = sec[1];
          continue;
        }
        // ancre : l'emploi (nombre aligné à droite sous « Emploi (collection) »)
        const emploi = fr.find((f) => colEmploi && f.x1 > colEmploi.x0 && f.x1 <= colEmploi.x1 + 14 && nombre(f.s) !== null);
        if (emploi) {
          const b: Brou = { l: ligneVide(famille, { page: p.n, y: Math.round(l.y) }), cells: {}, tailles: {}, couleurs: [] };
          b.l.qteParPiece = nombre(emploi.s);
          lot.push(b);
        }
        const cur = lot[lot.length - 1];
        if (!cur) continue;
        for (const f of fr) {
          if (f === emploi) continue;
          if (f.x0 >= xCouleur - 3 && f.x0 < xCode - 3) {
            cur.couleurs[0] = joindre([cur.couleurs[0] ?? "", f.s]);
            continue;
          }
          if (f.x0 >= xCode - 3 && f.x0 < xFinBloc - 3) {
            cur.couleurs[1] = joindre([cur.couleurs[1] ?? "", f.s]);
            continue;
          }
          if (f.x0 >= xFinBloc - 3) continue; // devis, prix : la façon ne les reprend pas
          const t = colonneDe(f, colsTaille, "centre");
          if (t) {
            cur.tailles[t.cle] = f.s.trim();
            continue;
          }
          const c = colonneDe(f, texte, "gauche");
          if (c) (cur.cells[c.cle] ??= []).push(f.s);
        }
      }
      for (const b of lot) {
        if (b.couleurs.length) b.couleurs = [`${blocs[0]?.coloris ?? ""} : ${joindre([b.couleurs[0] ?? ""])}${b.couleurs[1] ? ` (${b.couleurs[1]})` : ""}`];
      }
      lignesOut.push(...lot);
      parRepere.set(repere, lot);
    } else {
      /* page de droite : coloris suivants, recollés dans l'ordre */
      const gauche = parRepere.get(repere);
      if (!gauche || !blocs.length) continue;
      parRepere.delete(repere);
      const l2 = tete.flatMap((l) => l.frags);
      const xCouleur = l2.find((f) => /^Couleur$/i.test(f.s))?.x0 ?? blocs[0].x0;
      const xCode = l2.find((f) => /^Couleur Code$/i.test(f.s))?.x0 ?? xCouleur + 45;
      const xFin = l2.find((f) => f.x0 > xCode && /^Commentaires$/i.test(f.s))?.x0 ?? xCode + 45;
      const yFin = tete[tete.length - 1].y;
      // ancre : la colonne Quantité (toujours remplie, ne serait-ce que 0)
      const xQ = l2.filter((f) => /^Quantit[ée]$/i.test(f.s)).map((f) => f.x1);
      const rangs: { couleur: string; code: string }[] = [];
      for (const l of ls) {
        if (l.y <= yFin) continue;
        if (estLigneFin(l)) break;
        const fr = sansIcones(l.frags);
        const ancre = xQ.length && fr.some((f) => xQ.some((x) => Math.abs(f.x1 - x) < 6) && nombre(f.s) !== null);
        if (ancre) rangs.push({ couleur: "", code: "" });
        const r = rangs[rangs.length - 1];
        if (!r) continue;
        for (const f of fr) {
          if (f.x0 >= xCouleur - 3 && f.x0 < xCode - 3) r.couleur = joindre([r.couleur, f.s]);
          else if (f.x0 >= xCode - 3 && f.x0 < xFin - 3) r.code = joindre([r.code, f.s]);
        }
      }
      if (rangs.length !== gauche.length) {
        d.alertes.push({ niveau: "bloquant", code: "recollage", onglet: "nomenclature", message: `Placements ${repere} : ${gauche.length} lignes à gauche (p. ${p.n - 1}) mais ${rangs.length} à droite (p. ${p.n}) — les coloris n'ont pas pu être recollés.` });
        continue;
      }
      rangs.forEach((r, k) => {
        if (r.couleur || r.code) gauche[k].couleurs.push(`${blocs[0].coloris} : ${r.couleur}${r.code ? ` (${r.code})` : ""}`);
      });
    }
  }
  if (attendu && attendu !== lignesOut.length) {
    d.alertes.push({ niveau: "bloquant", code: "lignes_manquantes", onglet: "nomenclature", message: `Le dossier annonce ${attendu} placements, ${lignesOut.length} ont été lus.` });
  }
  return lignesOut.map(({ l, cells, tailles, couleurs }) => {
    const v = (k: string) => joindre(cells[k] ?? []);
    l.emplacement = v("emplacement");
    l.partie = v("partie");
    l.composant = v("composant");
    l.code = /^(\S+)\s+-\s+/.exec(l.composant)?.[1] ?? "";
    l.fournisseur = v("fournisseur") || v("codeFournisseur");
    l.reference = v("reference");
    l.couleur = couleurs.join(" · ");
    const com = v("commentaires");
    // « Milieu devant x7 Poignets x2 Bouton de rappel x1 » : une répartition
    // par ligne dans le dossier, recollée par la lecture → on resépare
    const morceaux = (cells.commentaires ?? []).map((s) => s.trim()).filter(Boolean);
    l.commentaires = com ? [com] : [];
    l.repartition = lireRepartition(morceaux);
    const somme = l.repartition.reduce((a, r) => a + r.qte, 0);
    if (l.repartition.length && l.qteParPiece !== null && somme !== l.qteParPiece) {
      d.alertes.push({ niveau: "attention", code: "repartition", onglet: "nomenclature", origine: l.origine, message: `${l.composant} (${l.emplacement}) : la répartition des commentaires totalise ${somme} pour un emploi de ${l.qteParPiece}.` });
    }
    if (Object.keys(tailles).length) l.dimensionParTaille = tailles;
    // AMI ne donne pas d'unité : mètres pour la matière, pièces sinon
    l.unite = /fabric|tissu/i.test(l.famille) ? "m" : "pcs";
    return l;
  });
}

/* ───────────── mesures ───────────── */

function teteMesures(ls: Ligne[]) {
  const i = ls.findIndex((l) => l.frags.some((f) => /^Tol \(-\)$/i.test(f.s)) && l.frags.some((f) => /^Tol \(\+\)$/i.test(f.s)));
  return i;
}

function lireMesures(pages: PagePdf[], d: DossierExtrait) {
  const points: PointMesure[] = [];
  let grille: string[] = [];
  let attendu = 0;
  let groupes = 0;
  const avecValeur = new Set<string>();
  for (const p of pages) {
    const ls = lignes(p.frags);
    const titre = ls.find((l) => l.y > 70 && l.y < 140 && /Points de mesure|Tableau de mesures/i.test(l.texte));
    if (!titre || /Revue de tableau/i.test(bandeau(p, 95))) continue;
    const i = teteMesures(ls);
    if (i < 0) continue;
    const tete = ls[i].frags;
    const fTolM = tete.find((f) => /^Tol \(-\)$/i.test(f.s))!;
    const fTolP = tete.find((f) => /^Tol \(\+\)$/i.test(f.s))!;
    const fT = tete.filter((f) => f.x0 > fTolP.x1 && RE_TAILLE.test(f.s.trim()));
    grille = fT.map((f) => f.s.trim());
    const colsT = colonnesDepuisCentres(fT.map((f) => ({ cle: f.s.trim(), centre: centre(f) })), fTolP.x1 + 4, p.w);
    const fDim = tete.find((f) => /^Dimension$/i.test(f.s))!;
    const fDesc = tete.find((f) => /^Descriptions?$/i.test(f.s))!;
    const cpt = compteResultats(p);
    if (cpt) attendu = cpt.sur;
    let cur: PointMesure | null = null;
    let lignesDesc = 0;
    for (const l of ls.slice(i + 1)) {
      if (estLigneFin(l)) break;
      const fr = sansIcones(l.frags);
      if (!fr.length) continue;
      const code = fr.find((f) => f.x0 < fDesc.x0 - 4 && f.x0 >= fDim.x0 - 2);
      const tm = fr.find((f) => Math.abs(centre(f) - centre(fTolM)) < 14 && nombre(f.s) !== null);
      const tp = fr.find((f) => Math.abs(centre(f) - centre(fTolP)) < 14 && nombre(f.s) !== null);
      if (code && tm && tp) {
        cur = {
          code: code.s.trim(), code2: "", libelle: "", libelleEn: "", precision: "",
          tolMoins: Math.abs(nombre(tm.s)!), tolPlus: Math.abs(nombre(tp.s)!),
          valeurs: {}, informatif: false, origine: { page: p.n, y: Math.round(l.y) },
        };
        points.push(cur);
        lignesDesc = 0;
      } else if (code && fr.length === 1) {
        // titre de groupe (BACK, COLLAR / NECKLINE…) : compté dans « sur N »
        groupes++;
        cur = null;
        continue;
      }
      if (!cur) continue;
      const desc = fr.filter((f) => f.x0 >= fDesc.x0 - 4 && f.x1 < fTolM.x0 - 2).map((f) => f.s).join(" ");
      if (desc) {
        // 1re ligne en anglais, 2e en français
        if (lignesDesc === 0) cur.libelleEn = desc;
        else cur.libelle = joindre([cur.libelle, desc]);
        lignesDesc++;
      }
      for (const f of fr) {
        const c = colonneDe(f, colsT, "centre");
        const n = nombre(f.s);
        if (c && n !== null && f !== tm && f !== tp) {
          cur.valeurs[c.cle] = n;
          avecValeur.add(c.cle);
        }
      }
    }
  }
  for (const pt of points) if (!pt.libelle) pt.libelle = pt.libelleEn;
  if (attendu && attendu !== points.length + groupes) {
    d.alertes.push({ niveau: "bloquant", code: "lignes_manquantes", onglet: "mesures", message: `Le tableau annonce ${attendu} lignes (${groupes} titres de groupe compris), ${points.length + groupes} ont été lues.` });
  }
  return { points, grille, tailles: grille.filter((t) => avecValeur.has(t)) };
}

/** « Revue de tableau de mesures » : mesures relevées sur le prototype. */
function lireRevue(pages: PagePdf[]): { points: PointVigilance[]; lus: number; taille: string; date: string } {
  const out: PointVigilance[] = [];
  let lus = 0, tailleRevue = "", dateRevue = "";
  for (const p of pages) {
    if (!/Revue de tableau de mesures/i.test(bandeau(p, 95))) continue;
    const ls = lignes(p.frags);
    const i = teteMesures(ls);
    if (i < 0) continue;
    const tete = ls[i].frags;
    const taille = tete.find((f) => RE_TAILLE.test(f.s.trim()) && f.x0 > 380)?.s.trim() ?? "";
    const iS = ls.findIndex((l, k) => k > i && l.frags.some((f) => /^Cible$/i.test(f.s)));
    if (iS < 0) continue;
    const s = ls[iS].frags;
    const fC = s.find((f) => /^Cible$/i.test(f.s))!;
    const fM = s.find((f) => /^Mesures relev[ée]es$/i.test(f.s));
    const fD = s.find((f) => /Delta$/i.test(f.s));
    const fTolM = tete.find((f) => /^Tol \(-\)$/i.test(f.s))!;
    const fTolP = tete.find((f) => /^Tol \(\+\)$/i.test(f.s))!;
    const fDesc = tete.find((f) => /^Descriptions?$/i.test(f.s))!;
    const fCom = tete.find((f) => /^Commentaire/i.test(f.s));
    if (!fM || !fD) continue;
    const cols: Colonne[] = colonnesDepuisCentres([
      { cle: "tm", centre: centre(fTolM) }, { cle: "tp", centre: centre(fTolP) },
      { cle: "cible", centre: centre(fC) }, { cle: "mesure", centre: centre(fM) }, { cle: "delta", centre: centre(fD) },
    ], fTolM.x0 - 10, (fCom?.x0 ?? p.w) - 30);
    const date = /Approved (\d{2}\/\d{2}\/\d{4})/.exec(bandeau(p, 95))?.[1] ?? "";
    for (const l of ls.slice(iS + 1)) {
      if (estLigneFin(l)) break;
      const fr = sansIcones(l.frags);
      const code = fr.find((f) => f.x0 < fDesc.x0 - 4);
      const v: Record<string, number> = {};
      for (const f of fr) {
        const c = colonneDe(f, cols, "centre");
        const n = nombre(f.s);
        if (c && n !== null && v[c.cle] === undefined) v[c.cle] = n;
      }
      if (!code || v.cible === undefined || v.mesure === undefined) continue;
      lus++;
      tailleRevue = taille;
      dateRevue ||= date;
      const libelle = fr.filter((f) => f.x0 >= fDesc.x0 - 4 && f.x1 < fTolM.x0).map((f) => f.s).join(" ");
      const ecart = v.delta ?? Math.round((v.mesure - v.cible) * 100) / 100;
      const tm = Math.abs(v.tm ?? 0), tp = Math.abs(v.tp ?? 0);
      if (ecart < -tm - 1e-9 || ecart > tp + 1e-9) {
        out.push({
          categorie: "evaluation",
          texte: `Revue de mesures — ${code.s.trim()} ${libelle} : mesuré ${v.mesure} pour ${v.cible} (écart ${ecart > 0 ? "+" : ""}${ecart}, tolérance -${tm}/+${tp})`,
          auteur: "", date,
          mesure: { code: code.s.trim(), libelle, taille, cible: v.cible, mesure: v.mesure, ecart, tolMoins: tm, tolPlus: tp },
          origine: { page: p.n, y: Math.round(l.y) },
        });
      }
      const com = fCom ? fr.filter((f) => f.x0 >= fCom.x0 - 4).map((f) => f.s).join(" ") : "";
      if (com) out.push({ categorie: "evaluation", texte: `Revue de mesures — ${code.s.trim()} ${libelle} : ${com}`, auteur: "", date, origine: { page: p.n, y: Math.round(l.y) } });
    }
  }
  return { points: out, lus, taille: tailleRevue, date: dateRevue };
}

/* ───────────── assemblage ───────────── */

function plage(s: string, grille: string[]): string[] {
  const m = /^\s*(\S+)\s*-\s*(\S+)\s*$/.exec(s);
  if (!m) return s ? [s.trim()] : [];
  const i = grille.indexOf(m[1]);
  const j = grille.indexOf(m[2]);
  return i >= 0 && j >= i ? grille.slice(i, j + 1) : [m[1], m[2]];
}

export function analyserAmi(pages: PagePdf[]): DossierExtrait {
  const d = dossierVide("ami", VERSION_AMI);
  const p1 = pages[0];
  const conn = /^(Statut|CODE ARTICLE \*|Grille de tailles|Tailles ouvertes \*|Taille\(s\) de lancement|Genre|Forme|Sous Forme)$/;
  d.modele.client = "AMI Paris";
  d.modele.reference = valeurDe(p1, /^CODE ARTICLE/, conn) || (/\b([A-Z]{4,}\d+\.[A-Z]{2}\d+)\b/.exec(bandeau(p1, 70))?.[1] ?? "");
  d.modele.famille = valeurDe(p1, /^Forme$/, conn) || "Chemise";
  d.modele.sousFamille = valeurDe(p1, /^Sous Forme$/, conn);
  d.modele.nom = [d.modele.famille, d.modele.sousFamille].filter(Boolean).join(" ").trim();
  d.modele.saison = "";
  const lancement = valeurDe(p1, /^Taille\(s\) de lancement$/, conn);

  d.nomenclature = lirePlacements(pages, d);
  if (d.nomenclature.length) {
    d.alertes.push({ niveau: "attention", code: "unite_deduite", onglet: "nomenclature", message: "Le dossier ne donne pas d'unité : déduite (matière en mètres, le reste en pièces). Vérifier la colonne Unité avant validation." });
  }
  const m = lireMesures(pages, d);
  d.mesures = m.points;
  d.taillesMesures = m.tailles;
  d.tailleBaseMesures = valeurDe(pages.find((p) => /Taille de base/.test(texteBrut(p.frags))) ?? p1, /^Taille de base$/, /^(Source|Grilles? de tailles|Tailles utilis[ée]es)$/);
  d.modele.tailleBase = d.tailleBaseMesures;
  d.modele.tailles = plage(lancement, m.grille.length ? m.grille : m.tailles);
  if (m.grille.length && m.tailles.length && m.grille.length !== m.tailles.length) {
    d.alertes.push({
      niveau: "info", code: "nb_valeurs", onglet: "mesures",
      message: `L'en-tête annonce ${m.grille.length} tailles (${m.grille[0]} à ${m.grille[m.grille.length - 1]}) mais seules ${m.tailles.length} ont des valeurs (${m.tailles.join(", ")}) : chaque valeur a été placée sous la taille à laquelle elle est alignée.`,
    });
  }
  const revue = lireRevue(pages);
  d.vigilance = revue.points;
  if (revue.lus) {
    const hors = revue.points.filter((v) => v.mesure).length;
    d.alertes.push({
      niveau: hors ? "attention" : "info", code: "revue", onglet: "vigilance",
      message: `Revue de mesures${revue.date ? ` du ${revue.date}` : ""} (taille ${revue.taille}) : ${revue.lus} points relevés, ${hors ? `${hors} hors tolérance` : "tous dans la tolérance"}.`,
    });
  }
  return d;
}

const texteBrut = (fr: Fragment[]) => fr.map((f) => f.s).join(" ");
