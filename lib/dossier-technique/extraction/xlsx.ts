import type { Fragment, PagePdf } from "./pdf";

/* Un classeur Excel présenté comme des « pages » positionnelles : chaque
 * onglet devient une page, chaque cellule un fragment placé à l'endroit où
 * Excel l'imprimerait (largeurs de colonnes, hauteurs de lignes). Les
 * analyseurs PDF s'appliquent donc tels quels au .xlsx d'origine — avec
 * l'avantage que les en-têtes ne sont plus tronqués en « ##### ».
 *
 * Unités : 1 caractère de largeur Excel ≈ 5,6 pt ; hauteur en points. */

const PT_PAR_CAR = 5.6;

function texte(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  if (v instanceof Date) return `${String(v.getDate()).padStart(2, "0")}/${String(v.getMonth() + 1).padStart(2, "0")}/${v.getFullYear()}`;
  if (typeof v === "object") {
    const o = v as { richText?: { text: string }[]; text?: string; result?: unknown; formula?: string };
    if (o.richText) return o.richText.map((r) => r.text).join("");
    if (o.text !== undefined) return String(o.text);
    if ("result" in o) return texte(o.result);
    return "";
  }
  return String(v);
}

export async function lireXlsx(data: Uint8Array): Promise<PagePdf[]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(data) as unknown as ArrayBuffer);
  const pages: PagePdf[] = [];
  let n = 0;
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return;
    n++;
    const nCols = Math.max(ws.columnCount, 1);
    const xs: number[] = [20];
    for (let c = 1; c <= nCols; c++) xs.push(xs[c - 1] + (ws.getColumn(c).width ?? 9) * PT_PAR_CAR);
    const frags: Fragment[] = [];
    const verticaux: Fragment[] = [];
    let y = 20;
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const h = row.height ?? 15;
      y += h;
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        if (cell.isMerged && cell.master !== cell) return;
        const s = texte(cell.value).replace(/\s+/g, " ").trim();
        if (!s) return;
        const x0 = xs[c - 1] + 2;
        const larg = Math.max(4, s.length * 4.4);
        const rot = cell.alignment?.textRotation;
        if (rot && rot !== 0) {
          verticaux.push({ s, x0: x0 + 2, x1: x0 + 8, y, h: 8, page: n });
          return;
        }
        // nombres alignés à droite comme à l'impression
        const droite = typeof cell.value === "number" || cell.alignment?.horizontal === "right";
        const x1c = xs[c] - 2;
        frags.push(droite ? { s, x0: x1c - larg, x1: x1c, y, h: 8, page: n } : { s, x0, x1: x0 + larg, y, h: 8, page: n });
      });
    }
    pages.push({ n, w: xs[xs.length - 1] + 20, h: y + 20, frags, verticaux, feuille: ws.name } as PagePdf & { feuille: string });
  });
  return pages;
}
