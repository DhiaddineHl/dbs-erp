import { centre, lignes, nombre, type Fragment, type Ligne, type PagePdf } from "./pdf";

/* Outils communs aux analyseurs PDF. */

/** Glyphe d'icône (zone Unicode privée) : case cochée, bulle de commentaire… */
export const estIcone = (s: string) => /^[-]+$/.test(s);
export const sansIcones = (fr: Fragment[]) => fr.filter((f) => !estIcone(f.s));

export const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Joint les lignes d'une cellule : un trait d'union collé en fin de ligne
 * (« 4- » + « 50mm ») recolle le mot ; sinon une espace. */
export function joindre(morceaux: string[]): string {
  let out = "";
  for (const m0 of morceaux) {
    const m = m0.trim();
    if (!m) continue;
    if (!out) out = m;
    else if (/[^\s]-$/.test(out)) out += m;
    else out += " " + m;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** Texte de l'en-tête de page (bandeau du haut). */
export function bandeau(p: PagePdf, yMax = 75): string {
  return lignes(p.frags.filter((f) => f.y < yMax)).map((l) => l.texte).join(" ");
}

/** « Résultats affichés 7 - 9 sur 13 » / « Affichage de 12 résultats ». */
export function compteResultats(p: PagePdf): { de: number; a: number; sur: number } | null {
  for (const l of lignes(p.frags)) {
    let m = /R[ée]sultats a(?:ﬃ|ffi)ch[ée]s\s+(\d+)\s*-\s*(\d+)\s+sur\s+(\d+)/i.exec(l.texte);
    if (m) return { de: Number(m[1]), a: Number(m[2]), sur: Number(m[3]) };
    m = /Affichage de (\d+) r[ée]sultats/i.exec(l.texte);
    if (m) return { de: 1, a: Number(m[1]), sur: Number(m[1]) };
    m = /Displaying \d+ groups? and (\d+) results?/i.exec(l.texte);
    if (m) return { de: 1, a: Number(m[1]), sur: Number(m[1]) };
  }
  return null;
}

export const estLigneFin = (l: Ligne) =>
  /R[ée]sultats a(?:ﬃ|ffi)ch[ée]s|Affichage de \d+ r[ée]sultats|Displaying \d+ groups|^Page \d+ of \d+/i.test(l.texte);

/** Valeur à droite d'un libellé sur la même ligne, jusqu'au libellé suivant
 * (fiches « Propriétés »). Les lignes suivantes dont le texte reste dans la
 * même bande de x sont ajoutées (valeur sur plusieurs lignes). */
export function valeurDe(p: PagePdf, libelle: RegExp, libellesConnus: RegExp, multi = false): string {
  const ls = lignes(p.frags);
  for (let i = 0; i < ls.length; i++) {
    const fr = ls[i].frags;
    const k = fr.findIndex((f) => libelle.test(f.s.trim()));
    if (k < 0) continue;
    const lab = fr[k];
    const suivants = fr.slice(k + 1);
    const fin = suivants.findIndex((f) => libellesConnus.test(f.s.trim()));
    const val = (fin < 0 ? suivants : suivants.slice(0, fin)).filter((f) => !estIcone(f.s));
    const out = [val.map((f) => f.s).join(" ")];
    if (multi && val.length) {
      const x0 = val[0].x0 - 3;
      const x1 = fin < 0 ? Infinity : suivants[fin].x0 - 3;
      let yPrec = ls[i].y;
      for (let j = i + 1; j < ls.length; j++) {
        const lj = ls[j].frags;
        if (lj.some((f) => f.x0 < x0 && f.x0 >= lab.x0 - 5 && f.x1 <= x0)) break; // un nouveau libellé à gauche
        const dansBande = lj.filter((f) => f.x0 >= x0 && f.x0 < x1);
        if (!dansBande.length) continue; // ligne d'une autre colonne
        if (ls[j].y - yPrec > 22) break;
        yPrec = ls[j].y;
        out.push(dansBande.map((f) => f.s).join(" "));
      }
    }
    return joindre(out);
  }
  return "";
}

export { centre, lignes, nombre };
