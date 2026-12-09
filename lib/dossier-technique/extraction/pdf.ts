/* Lecture POSITIONNELLE d'un PDF : chaque morceau de texte avec sa place
 * sur la page (x, y). C'est ce qui permet de rattacher une valeur à sa
 * colonne par sa position, et jamais par son ordre — le piège des tableaux
 * dont l'en-tête annonce 9 tailles mais qui n'ont que 7 valeurs.
 *
 * Coordonnées : origine en HAUT à gauche (y croît vers le bas), en points PDF.
 * Pur calcul, aucune base de données : testable seul. */

export type Fragment = {
  /** Texte du morceau, espaces de bord retirés. */
  s: string;
  x0: number;
  x1: number;
  /** Ligne de base (haut → bas). */
  y: number;
  /** Hauteur de la police. */
  h: number;
  page: number;
};

export type PagePdf = {
  n: number;
  w: number;
  h: number;
  frags: Fragment[];
  /** Texte vertical (en-têtes de colonnes tournés) : x = abscisse de la
   * ligne de texte, y = point de départ. Tenu à part des lignes. */
  verticaux?: Fragment[];
};

export const centre = (f: Pick<Fragment, "x0" | "x1">) => (f.x0 + f.x1) / 2;

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjs: PdfJs | null = null;

async function charger(): Promise<PdfJs> {
  if (!pdfjs) pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs;
}

/** Découpe un morceau pdf.js en « mots-cellules » : pdf.js regroupe parfois
 * deux cellules voisines séparées par plusieurs espaces dans un seul morceau.
 * La largeur est répartie au prorata des caractères. */
function decouper(s: string, x0: number, largeur: number, y: number, h: number, page: number): Fragment[] {
  const brut = s.replace(/ /g, " ");
  if (!brut.trim()) return [];
  const parCar = brut.length ? largeur / brut.length : 0;
  const out: Fragment[] = [];
  const re = /\S+(?: \S+)*/g; // un espace simple reste dans la même cellule
  let m: RegExpExecArray | null;
  while ((m = re.exec(brut))) {
    out.push({ s: m[0], x0: x0 + m.index * parCar, x1: x0 + (m.index + m[0].length) * parCar, y, h, page });
  }
  return out;
}

export async function lirePdf(data: Uint8Array): Promise<PagePdf[]> {
  const { getDocument } = await charger();
  const tache = getDocument({ data: new Uint8Array(data), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const doc = await tache.promise;
  const pages: PagePdf[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n);
      const vp = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const frags: Fragment[] = [];
      const verticaux: Fragment[] = [];
      for (const it of tc.items) {
        if (!("str" in it) || !it.str) continue;
        const [a, b, , d, e, f] = it.transform as number[];
        // texte tourné : rangé à part (en-têtes verticaux de certains tableaux)
        if (Math.abs(b) > 0.01) {
          if (it.str.trim()) verticaux.push({ s: it.str.trim(), x0: e - Math.abs(b), x1: e, y: vp.height - f, h: Math.abs(b), page: n });
          continue;
        }
        const h = Math.abs(d) || Math.abs(a) || 8;
        frags.push(...decouper(it.str, e, it.width, vp.height - f, h, n));
      }
      pages.push({ n, w: vp.width, h: vp.height, frags, verticaux });
      p.cleanup();
    }
  } finally {
    await tache.destroy();
  }
  return pages;
}

export type Ligne = { y: number; frags: Fragment[]; texte: string };

/** Regroupe les morceaux d'une page en lignes (même ligne de base, à
 * quelques dixièmes de police près), de haut en bas et de gauche à droite. */
export function lignes(frags: Fragment[]): Ligne[] {
  const tri = [...frags].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const out: Ligne[] = [];
  for (const f of tri) {
    const l = out[out.length - 1];
    if (l && Math.abs(f.y - l.y) <= Math.max(1.5, f.h * 0.35)) l.frags.push(f);
    else out.push({ y: f.y, frags: [f], texte: "" });
  }
  for (const l of out) {
    l.frags.sort((a, b) => a.x0 - b.x0);
    l.texte = l.frags.map((f) => f.s).join(" ");
  }
  return out;
}

export const texteDe = (frags: Fragment[]) => lignes(frags).map((l) => l.texte).join("\n");

/** Morceaux dans un rectangle. */
export function dans(frags: Fragment[], r: { x0?: number; x1?: number; y0?: number; y1?: number }): Fragment[] {
  return frags.filter(
    (f) => (r.x0 === undefined || centre(f) >= r.x0) && (r.x1 === undefined || centre(f) < r.x1) && (r.y0 === undefined || f.y >= r.y0) && (r.y1 === undefined || f.y < r.y1),
  );
}

export type Colonne = { cle: string; x0: number; x1: number; centre: number };

/** Colonnes à partir des centres des en-têtes : chaque colonne s'étend
 * jusqu'à mi-chemin de ses voisines. */
export function colonnesDepuisCentres(entetes: { cle: string; centre: number }[], xmin = -Infinity, xmax = Infinity): Colonne[] {
  const t = [...entetes].sort((a, b) => a.centre - b.centre);
  return t.map((c, i) => ({
    cle: c.cle,
    centre: c.centre,
    x0: i === 0 ? xmin : (t[i - 1].centre + c.centre) / 2,
    x1: i === t.length - 1 ? xmax : (c.centre + t[i + 1].centre) / 2,
  }));
}

/** Colonnes à partir de bornes GAUCHES (pour les colonnes de texte, alignées
 * à gauche : une cellule commence là où commence son en-tête). */
export function colonnesDepuisGauches(entetes: { cle: string; x0: number }[], marge = 4, xmax = Infinity): Colonne[] {
  const t = [...entetes].sort((a, b) => a.x0 - b.x0);
  return t.map((c, i) => {
    const x0 = c.x0 - marge;
    const x1 = i === t.length - 1 ? xmax : t[i + 1].x0 - marge;
    return { cle: c.cle, x0, x1, centre: (x0 + x1) / 2 };
  });
}

/** La colonne d'un morceau, d'après son centre (valeurs numériques) ou son
 * bord gauche (texte). */
export function colonneDe(f: Fragment, cols: Colonne[], par: "centre" | "gauche" = "centre"): Colonne | null {
  const x = par === "centre" ? centre(f) : f.x0 + 0.5;
  return cols.find((c) => x >= c.x0 && x < c.x1) ?? null;
}

/** Nombre décimal français (« 1,49 », « -0,50 », « 1 234,5 ») ; null sinon. */
export function nombre(s: string): number | null {
  const t = s.replace(/[\s ]/g, "").replace(",", ".");
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
