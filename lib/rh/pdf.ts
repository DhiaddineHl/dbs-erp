import "server-only";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

/* Documents PDF du module RH : rapports (paie, absences, retards…) et cartes
 * QR de l'espace salarié. Remplace ReportLab (Python). Même mise en page :
 * A4 paysage pour les rapports, trois cartes par ligne pour les QR. */

const INK = "#1a1d29";
const GOLD = "#8a6d1f";
const LINE = "#e7e1d4";
const SOFT = "#fbf9f4";
const MUTED = "#5c6270";
const mm = (n: number) => (n * 72) / 25.4;

/** Helvetica de base ne connaît que WinAnsi : on remplace ce qu'elle ne sait
 * pas dessiner plutôt que d'imprimer des carrés. */
function t(s: unknown): string {
  return String(s ?? "")
    .replace(/[   ]/g, " ")
    .replace(/[‐-–]/g, "-")
    .replace(/−/g, "-")
    .replace(/[^\u0000-ÿŒœŠšŸŽžƒˆ˜—‘-„†-•…‰‹›€™]/g, "?");
}

function enBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((ok, ko) => {
    const parts: Buffer[] = [];
    doc.on("data", (c: Buffer) => parts.push(c));
    doc.on("end", () => ok(Buffer.concat(parts)));
    doc.on("error", ko);
    doc.end();
  });
}

export type Section = { title?: string; columns?: string[]; rows?: unknown[][] };

export async function rapportPdf(b: { title?: string; subtitle?: string; note?: string; sections?: Section[] }, qui: string, quand: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margins: { top: mm(14), bottom: mm(12), left: mm(14), right: mm(14) }, bufferPages: true });
  const L = doc.page.margins.left;
  const largeur = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const bas = () => doc.page.height - doc.page.margins.bottom;
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(18).text(t(b.title || "Rapport"), { align: "center" });
  doc.moveDown(0.2);
  doc.font("Helvetica").fontSize(10).fillColor(MUTED);
  if (b.subtitle) doc.text(t(b.subtitle));
  if (b.note) doc.text(t(b.note));
  doc.moveDown(0.6);
  for (const sec of b.sections ?? []) {
    const cols = sec.columns ?? [];
    const n = Math.max(1, cols.length);
    const poids = cols.map((c) => {
      const lc = String(c).toLowerCase();
      return lc.startsWith("nom") ? 2.6 : lc.includes("mat") ? 1.1 : 1;
    });
    const tot = poids.reduce((a, x) => a + x, 0) || 1;
    const cw = poids.length ? poids.map((w) => (largeur * w) / tot) : [largeur];
    const rows = sec.rows?.length ? sec.rows : [Array(n).fill("—")];
    if (doc.y > bas() - 60) doc.addPage();
    doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(12).text(t(sec.title || ""), L, doc.y + 6);
    doc.moveDown(0.3);
    const pad = 5;
    const hauteur = (cells: unknown[], gras: boolean) => {
      doc.font(gras ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      let h = 0;
      cells.forEach((c, i) => {
        h = Math.max(h, doc.heightOfString(t(c), { width: (cw[i] ?? cw[0]) - 2 * pad }));
      });
      return h + 2 * 4;
    };
    const ligne = (cells: unknown[], y: number, entete: boolean, fond: string | null) => {
      const h = hauteur(cells, entete);
      if (fond) doc.rect(L, y, largeur, h).fill(fond);
      let x = L;
      cells.forEach((c, i) => {
        const w = cw[i] ?? cw[0];
        doc.fillColor(entete ? "#ffffff" : INK).font(entete ? "Helvetica-Bold" : "Helvetica").fontSize(8);
        doc.text(t(c), x + pad, y + 4, { width: w - 2 * pad });
        x += w;
      });
      doc.moveTo(L, y + h).lineTo(L + largeur, y + h).lineWidth(0.4).strokeColor(LINE).stroke();
      return h;
    };
    let y = doc.y;
    y += ligne(cols, y, true, INK);
    rows.forEach((r, i) => {
      const h = hauteur(r, false);
      if (y + h > bas()) {
        doc.addPage();
        y = doc.page.margins.top;
        y += ligne(cols, y, true, INK);
      }
      y += ligne(r, y, false, i % 2 ? SOFT : null);
    });
    doc.x = L;
    doc.y = y + 8;
  }
  doc.moveDown(0.6);
  if (doc.y > bas() - 20) doc.addPage();
  doc.fillColor("#7b8291").font("Helvetica").fontSize(8).text(t(`Édité le ${quand} par ${qui} — PilotPro RH · Lassanis Tunisie`), L);
  return enBuffer(doc);
}

export type Carte = { nom: string; matricule: string; url: string; pin?: string };

export async function cartesQrPdf(cartes: Carte[], avecCodes: boolean): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margins: { top: mm(14), bottom: mm(12), left: mm(12), right: mm(12) } });
  const L = doc.page.margins.left;
  const largeur = doc.page.width - L - doc.page.margins.right;
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(15).text("Mon espace — carte personnelle", { align: "center" });
  doc.moveDown(0.3);
  let txt =
    "Lassanis Tunisie · Chaque salariée scanne son QR puis saisit son code personnel : présences, retards, absences, congés, production et messages. Document confidentiel.";
  if (avecCodes) txt += " ATTENTION : cette version imprime les codes — à remettre en main propre, séparément des cartes.";
  doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(t(txt));
  doc.moveDown(0.8);
  const cw = mm(60);
  const decal = (largeur - 3 * cw) / 2;
  const ch = mm(avecCodes ? 56 : 52);
  let y = doc.y;
  for (let i = 0; i < cartes.length; i++) {
    const col = i % 3;
    if (col === 0 && i > 0) y += ch;
    if (y + ch > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    const x = L + decal + col * cw;
    const c = cartes[i];
    doc.rect(x, y, cw, ch).lineWidth(0.4).strokeColor(LINE).stroke();
    const png = await QRCode.toBuffer(c.url, { errorCorrectionLevel: "M", margin: 1, width: 300, color: { dark: INK, light: "#ffffff" } });
    const q = mm(34);
    doc.image(png, x + (cw - q) / 2, y + mm(4), { width: q, height: q });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(10).text(t(c.nom), x + 4, y + mm(40), { width: cw - 8, align: "center", lineBreak: false, ellipsis: true });
    doc.fillColor(MUTED).font("Helvetica").fontSize(8).text(t(`Matricule ${c.matricule}`), x + 4, y + mm(45), { width: cw - 8, align: "center" });
    if (avecCodes) doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(11).text(t(`Code : ${c.pin || "------"}`), x + 4, y + mm(49), { width: cw - 8, align: "center" });
  }
  return enBuffer(doc);
}
