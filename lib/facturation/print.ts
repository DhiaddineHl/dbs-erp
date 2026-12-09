import { ligneSociete, societe, SOCIETE_NOM, SOCIETE_NOM_MAJ } from "@/lib/societe";
/* Pure HTML builders for the printable invoice document and the management
   reports. Kept framework-agnostic; rendered inline via dangerouslySetInnerHTML
   and re-used for printing in a popup window. */
import {
  CLIENT_NAMES,
  type Couts,
  type Facture,
  MOIS_FR,
  caNet,
  clientAnalysis,
  fdate,
  fid,
  getLine,
  nbI,
} from "./store";
import { DEVISES, type Devise, formatMontant } from "@/lib/domain/montants";
import { dansPeriode, type Periode } from "@/lib/domain/periode";
import { arrondi, calculer, formater, montantLettres, type Taxes } from "./taxes";

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ─────────── INVOICE DOCUMENT (modèle Lassanis Tunisie) ─────────── */
export type FactureForm = {
  num: string;
  date: string;
  typeDoc: string;
  incoterm: string;
  devise: string;
  clientNom: string;
  clientAdresse: string;
  clientMf: string;
  livraison: string;
  paiement: string;
  poids: string;
  mp: string;
  colis: string;
  taxes: Taxes | null;
  lignes: { modele: string; desig: string; ref: string; couleur: string; qte: number; pu: number }[];
  /** Saisies sur la facture ; le bloc n'est imprimé que si l'un des champs est rempli. */
  banque?: CoordonneesBancaires;
};

export type CoordonneesBancaires = { nom: string; rib: string; swift: string };

function banqueHTML(b: CoordonneesBancaires | undefined): string {
  const nom = b?.nom.trim(), rib = b?.rib.trim(), swift = b?.swift.trim();
  if (!nom && !rib && !swift) return "";
  const lignes = [
    rib && `RIB : ${esc(rib)}`,
    (swift || nom) && [swift && `SWIFT : ${esc(swift)}`, nom && esc(nom)].filter(Boolean).join(" — "),
  ].filter(Boolean);
  return `<div class="exp"><div class="t">COORDONNÉES BANCAIRES</div><div class="mono">${lignes.join("<br>")}</div></div>`;
}

/** Feuille A4 : émetteur (fiche société), facturé à / livraison, lignes,
 * total HT, FODEC, TVA, timbre, TTC, somme en lettres, expédition. */
export function buildFactureDocHTML(d: FactureForm): string {
  const c = calculer(d.lignes, d.taxes, d.devise);
  const F = (v: number) => `${formater(v, c.dec)} ${c.sym}`;
  const t = d.taxes;
  const so = societe();
  const emetteur = [so.adresse, so.matriculeFiscal && `MF : ${so.matriculeFiscal}`, so.telephone && `Tél : ${so.telephone}`, so.email]
    .filter(Boolean)
    .join("\n");
  const rows = d.lignes
    .filter((l) => l.modele || l.desig || l.ref || l.qte || l.pu)
    .map(
      (l) =>
        `<tr><td class="m">${esc(l.modele)}</td><td>${esc(l.desig)}</td><td>${esc(l.ref)}</td><td>${esc(l.couleur)}</td>` +
        `<td class="r">${esc(Number.isInteger(l.qte) ? l.qte : formater(l.qte, 2))}</td><td class="r mono">${formater(l.pu, c.dec)}</td>` +
        `<td class="r mono">${F(arrondi(l.qte * l.pu, c.dec))}</td></tr>`,
    )
    .join("");
  const qte = Number.isInteger(c.qte) ? String(c.qte) : formater(c.qte, 2);
  const cliAdr = [d.clientAdresse, d.clientMf && `MF : ${d.clientMf}`].filter(Boolean).join("\n");
  const titre = d.typeDoc || "FACTURE";
  const taux = (n: number) => formater(n, n % 1 ? 2 : 0);
  return `<div class="fx-sheet">
  <div class="hd">
    <div><div class="co">${esc(so.raisonSociale)}</div><div class="co-sub">${esc(emetteur)}</div></div>
    <div><div class="fno">${esc(titre)} N° ${esc(d.num || "—")}</div><div class="fdate">Le ${esc(fdate(d.date))}</div><div class="fdate">${esc(d.incoterm)}</div></div>
  </div>
  <div class="parties">
    <div><div class="ptit">FACTURÉ À</div><div class="pname">${esc(d.clientNom)}</div><div class="padr">${esc(cliAdr)}</div></div>
    <div><div class="ptit">ADRESSE DE LIVRAISON</div><div class="padr">${esc(d.livraison)}</div></div>
  </div>
  <table class="it">
    <thead><tr><th>Nom du modèle</th><th>Désignation</th><th>Référence</th><th>Couleur</th><th class="r">Qté</th><th class="r">P.U. ${esc(c.sym)}</th><th class="r">Montant</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="sumrow ht"><span>TOTAL HT</span><span style="margin-left:auto;margin-right:30mm">${qte}</span><span class="val">${F(c.ht)}</span></div>
  ${t?.fodecOn ? `<div class="sumrow"><span class="lab">FODEC ${esc(taux(t.fodecTaux))} %</span><span class="val">${F(c.fodec)}</span></div>` : ""}
  ${t ? `<div class="sumrow"><span class="lab">TVA ${esc(taux(c.tvaTaux))} %</span><span class="val">${F(c.tva)}</span></div>` : ""}
  ${t?.timbreOn ? `<div class="sumrow"><span class="lab">DROIT DE TIMBRE</span><span class="val">${F(c.timbre)}</span></div>` : ""}
  <div class="sumrow ttc"><span class="lab">${t ? "TOTAL TTC" : "TOTAL"}</span><span class="val">${F(c.ttc)}</span></div>
  <div class="words">La présente facture est arrêtée à la somme de :<br>${esc(montantLettres(c.ttc, d.devise))}</div>
  <div class="exp"><div class="t">EXPÉDITION</div>
    <div>Poids : ${esc(d.poids || "—")}</div>
    <div>Valeur Matière Première : ${esc(d.mp || "—")}</div>
    <div>Nombre de colis : ${esc(d.colis || "—")}</div>
    <div>Incoterm : ${esc(d.incoterm || "—")}</div>
    <div>Mode de paiement : ${esc(d.paiement || "—")}</div>
  </div>
  ${banqueHTML(d.banque)}
  ${t?.exoneration ? `<div class="note">${esc(t.exoneration)}</div>` : ""}
</div>`;
}

/** Feuille de style de la facture : aperçu à l'écran ET impression. */
export const FACTURE_CSS = `
.fx-sheet{--navy:#0f1d3a;--gold:#c9a227;width:210mm;min-height:297mm;background:#fff;box-shadow:0 4px 24px rgba(15,29,58,.12);padding:16mm 14mm;color:#1c2333;font:9.5pt/1.45 Arial,Helvetica,sans-serif;box-sizing:border-box;margin:0 auto}
.fx-sheet *{box-sizing:border-box}
.fx-sheet .hd{display:flex;justify-content:space-between;gap:20px}
.fx-sheet .co{font-weight:800;font-size:15pt;color:var(--navy);letter-spacing:.02em}
.fx-sheet .co-sub{font-size:8.5pt;color:#555;margin-top:4px;white-space:pre-line}
.fx-sheet .fno{text-align:right;font-family:"Courier New",monospace;font-size:13pt;color:#9aa1ad;font-weight:700;letter-spacing:.04em;white-space:nowrap}
.fx-sheet .fdate{text-align:right;font-size:8pt;color:#9aa1ad;margin-top:2px}
.fx-sheet .parties{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin:16mm 0 10mm;padding:0 3mm}
.fx-sheet .ptit{font-size:7pt;letter-spacing:.18em;font-weight:700;color:#333;margin-bottom:5px}
.fx-sheet .pname{font-weight:700;color:var(--navy);font-size:10pt}
.fx-sheet .padr{font-size:8.5pt;color:#555;white-space:pre-line;margin-top:2px}
.fx-sheet table.it{width:100%;border-collapse:collapse}
.fx-sheet table.it th{font-size:6.5pt;letter-spacing:.14em;color:#b0b6c0;font-weight:700;text-align:left;padding:6px 5px 10px;text-transform:uppercase}
.fx-sheet table.it td{padding:8px 5px;font-size:8.5pt;vertical-align:middle;border-bottom:1px solid var(--navy)}
.fx-sheet table.it td.m{font-weight:700;color:var(--navy)}
.fx-sheet .r{text-align:right!important}
.fx-sheet .mono{font-family:"Courier New",monospace;white-space:nowrap}
.fx-sheet .sumrow{display:flex;justify-content:space-between;align-items:center;padding:9px 5px;border-bottom:1px solid #ddd6b8;font-size:8.5pt}
.fx-sheet .sumrow.ht{font-weight:800;color:var(--navy);font-size:10pt}
.fx-sheet .sumrow .lab{font-family:"Courier New",monospace;font-weight:700;margin-left:auto;margin-right:18px}
.fx-sheet .sumrow .val{font-family:"Courier New",monospace;font-weight:700;min-width:36mm;text-align:right;white-space:nowrap}
.fx-sheet .sumrow.ttc{border-bottom:0;color:var(--navy)}
.fx-sheet .words{border-left:4px solid var(--gold);padding:6px 12px;margin:9mm 0 6mm;font-style:italic;font-weight:700;color:var(--navy);font-size:8.5pt;text-transform:uppercase}
.fx-sheet .exp{border-top:1px solid #ddd;padding-top:10px;font-size:8pt;color:#333}
.fx-sheet .exp .t{font-size:7pt;letter-spacing:.16em;font-weight:700;margin-bottom:8px}
.fx-sheet .exp div{margin:3px 0}
.fx-sheet .note{font-size:7.5pt;color:#666;margin-top:8mm}
@media print{@page{size:A4;margin:0}body{margin:0;background:#fff}.fx-sheet{box-shadow:none;width:auto;min-height:auto}}
`;

/* ─────────── REPORTS ─────────── */
function reportHeader(titre: string, periode: string) {
  return (
    `<div style="display:flex;justify-content:space-between;align-items:flex-start">` +
    `<div><h1>${esc(SOCIETE_NOM_MAJ)}</h1><div class="r-sub">${esc(ligneSociete(societe()))}</div></div>` +
    `<div style="text-align:right;font-size:10px;color:#6B7589">Édité le ${fdate(
      new Date().toISOString().split("T")[0],
    )}</div></div>` +
    `<div style="font-size:15px;font-weight:800;margin-top:14px;text-transform:uppercase;letter-spacing:.5px">${esc(
      titre,
    )}</div>` +
    `<span class="r-period">${esc(periode)}</span>`
  );
}
const reportFooter = (devise: Devise) =>
  `<div class="r-foot"><span>${esc(SOCIETE_NOM)} — Document interne de gestion</span><span>Montants hors taxes, en ${esc(
    DEVISES[devise].unite[1],
  )}</span></div>`;

/** Rapport imprimable sur une PÉRIODE (lib/domain/periode) : exercice, mois,
 * trimestre, du… au…. Le libellé de la période est imprimé en tête, pour que
 * le papier dise toujours de quoi il parle. */
export function buildReportHTML(
  type: string,
  periodeChoisie: Pick<Periode, "du" | "au" | "label">,
  all: Facture[],
  couts: Couts,
  clientKey: string,
  /** Devise de tous les montants reçus (un groupe de la vue devise). */
  devise: Devise = "EUR",
): string {
  const sym = DEVISES[devise].symbole;
  const fm = (n: number) => formatMontant(n, devise);
  const fmn = (n: number) => formatMontant(n, devise, { symbole: false });
  const periode = periodeChoisie.label;
  const inPeriod = (f: Facture) => dansPeriode(f.date, periodeChoisie);
  let html = "";

  if (type === "synthese") {
    const fs = all.filter((f) => f.type === "facture" && inPeriod(f));
    const avs = all.filter((f) => f.type === "avoir" && inPeriod(f));
    const ca = fs.reduce((s, f) => s + f.total, 0);
    const av = avs.reduce((s, f) => s + f.total, 0);
    const net = ca - av;
    const pcs = fs.reduce((s, f) => s + f.pieces, 0);
    const ana = clientAnalysis(all.filter(inPeriod));
    html =
      reportHeader("Synthèse générale de facturation", periode) +
      `<div class="r-kpis"><div class="r-kpi"><div class="l">CA net HT</div><div class="v">${fm(net)}</div></div>` +
      `<div class="r-kpi"><div class="l">Factures / Avoirs</div><div class="v">${fs.length} / ${avs.length}</div></div>` +
      `<div class="r-kpi"><div class="l">Pièces livrées</div><div class="v">${nbI(pcs)}</div></div>` +
      `<div class="r-kpi"><div class="l">PMP global</div><div class="v">${fm(ana.tot.pmp)}/pc</div></div></div>` +
      `<h2>Répartition par client</h2><table><thead><tr><th>Client</th><th class="r">Factures</th><th class="r">Pièces</th><th class="r">CA net ${sym}</th><th class="r">% CA</th><th class="r">PMP ${sym}/pc</th></tr></thead><tbody>` +
      ana.rows
        .map(
          (r) =>
            `<tr><td><strong>${esc(r.name)}</strong></td><td class="r">${r.n}</td><td class="r">${nbI(
              r.pcs,
            )}</td><td class="r">${fmn(r.ca)}</td><td class="r">${r.pctCA.toFixed(1)}%</td><td class="r">${fmn(
              r.pmp,
            )}</td></tr>`,
        )
        .join("") +
      `<tr class="total-row"><td>TOTAL</td><td class="r">${ana.tot.n}</td><td class="r">${nbI(
        ana.tot.pcs,
      )}</td><td class="r">${fmn(ana.tot.ca)}</td><td class="r">100%</td><td class="r">${fmn(ana.tot.pmp)}</td></tr>` +
      `</tbody></table>` +
      `<h2>Évolution mensuelle</h2><table><thead><tr><th>Mois</th><th class="r">Factures</th><th class="r">Pièces</th><th class="r">CA net ${sym}</th><th class="r">Cumul ${sym}</th></tr></thead><tbody>` +
      (() => {
        const byM: Record<string, { n: number; pcs: number; ca: number }> = {};
        // Mois de la PÉRIODE seulement, et clé AAAA-MM : janvier 2026 et
        // janvier 2027 ne doivent jamais s'additionner.
        all
          .filter((f) => f.type === "facture" && inPeriod(f))
          .forEach((f) => {
            const mm = f.date.substring(0, 7);
            if (!byM[mm]) byM[mm] = { n: 0, pcs: 0, ca: 0 };
            byM[mm].n++;
            byM[mm].pcs += f.pieces;
            byM[mm].ca += f.total;
          });
        all
          .filter((f) => f.type === "avoir" && inPeriod(f))
          .forEach((f) => {
            const mm = f.date.substring(0, 7);
            if (byM[mm]) byM[mm].ca -= f.total;
          });
        let cumul = 0;
        return Object.entries(byM)
          .sort()
          .map(([mm, v]) => {
            cumul += v.ca;
            return `<tr><td>${MOIS_FR[mm.substring(5, 7)]} ${mm.substring(0, 4)}</td><td class="r">${v.n}</td><td class="r">${nbI(v.pcs)}</td><td class="r">${fmn(
              v.ca,
            )}</td><td class="r">${fmn(cumul)}</td></tr>`;
          })
          .join("");
      })() +
      `</tbody></table>` +
      reportFooter(devise);
  }

  if (type === "clients") {
    const ana = clientAnalysis(all.filter(inPeriod));
    html =
      reportHeader("Rapport par client — CA, pièces, prix moyen pondéré", periode) +
      `<table><thead><tr><th>Client</th><th class="r">Factures</th><th class="r">Pièces</th><th class="r">CA net ${sym}</th><th class="r">% du CA</th><th class="r">PMP ${sym}/pc</th><th class="r">CA moy./facture ${sym}</th><th class="r">Fournitures ${sym}</th><th class="r">Fourn. % CA</th></tr></thead><tbody>` +
      ana.rows
        .map(
          (r) =>
            `<tr><td><strong>${esc(r.name)}</strong></td><td class="r">${r.n}</td><td class="r">${nbI(
              r.pcs,
            )}</td><td class="r">${fmn(r.ca)}</td><td class="r">${r.pctCA.toFixed(1)}%</td><td class="r">${fmn(
              r.pmp,
            )}</td><td class="r">${fmn(r.caMoyen)}</td><td class="r">${fmn(r.fourn)}</td><td class="r">${r.fournPct.toFixed(
              1,
            )}%</td></tr>`,
        )
        .join("") +
      `<tr class="total-row"><td>TOTAL</td><td class="r">${ana.tot.n}</td><td class="r">${nbI(
        ana.tot.pcs,
      )}</td><td class="r">${fmn(ana.tot.ca)}</td><td class="r">100%</td><td class="r">${fmn(
        ana.tot.pmp,
      )}</td><td class="r">${fmn(ana.tot.caMoyen)}</td><td></td><td class="r">${ana.tot.fournPct.toFixed(1)}%</td></tr>` +
      `</tbody></table><div style="font-size:9.5px;color:#6B7589;margin-top:8px">PMP = prix moyen pondéré par les quantités : Σ(Quantité × P.U.) ÷ Σ(Quantités). Les avoirs sont déduits du CA net.</div>` +
      reportFooter(devise);
  }

  if (type === "mensuel") {
    const fs = all.filter((f) => f.type !== "proforma" && inPeriod(f)).sort((a, b) => a.date.localeCompare(b.date));
    const tot = fs.reduce((s, f) => s + caNet(f), 0);
    const pcs = fs.filter((f) => f.type === "facture").reduce((s, f) => s + f.pieces, 0);
    html =
      reportHeader("Rapport mensuel — liste des factures", periode) +
      `<div class="r-kpis"><div class="r-kpi"><div class="l">Documents</div><div class="v">${fs.length}</div></div>` +
      `<div class="r-kpi"><div class="l">CA net</div><div class="v">${fm(tot)}</div></div>` +
      `<div class="r-kpi"><div class="l">Pièces</div><div class="v">${nbI(pcs)}</div></div>` +
      `<div class="r-kpi"><div class="l">PMP</div><div class="v">${pcs ? fmn(tot / pcs) : "—"} ${sym}/pc</div></div></div>` +
      `<table><thead><tr><th>N°</th><th>Date</th><th>Client</th><th>Type</th><th class="r">Pièces</th><th class="r">Fournitures ${sym}</th><th class="r">Montant HT ${sym}</th></tr></thead><tbody>` +
      fs
        .map(
          (f) =>
            `<tr><td>${fid(f)}</td><td>${fdate(f.date)}</td><td>${esc(
              CLIENT_NAMES[f.client] || f.client,
            )}</td><td>${f.type === "avoir" ? "Avoir" : "Facture"}</td><td class="r">${nbI(
              f.pieces,
            )}</td><td class="r">${f.fournitures ? fmn(f.fournitures) : "—"}</td><td class="r">${
              f.type === "avoir" ? "−" : ""
            }${fmn(f.total)}</td></tr>`,
        )
        .join("") +
      `<tr class="total-row"><td colspan="4">TOTAL NET</td><td class="r">${nbI(pcs)}</td><td></td><td class="r">${fmn(
        tot,
      )}</td></tr></tbody></table>` +
      reportFooter(devise);
  }

  if (type === "client_detail") {
    const fs = all
      .filter((f) => f.client === clientKey && f.type !== "proforma" && inPeriod(f))
      .sort((a, b) => a.date.localeCompare(b.date));
    const tot = fs.reduce((s, f) => s + caNet(f), 0);
    const pcs = fs.filter((f) => f.type === "facture").reduce((s, f) => s + f.pieces, 0);
    let sQP = 0;
    let sQ = 0;
    fs.filter((f) => f.type === "facture").forEach((f) =>
      f.lignes.forEach((l) => {
        if (l.qte > 0 && l.pu > 0) {
          sQP += l.qte * l.pu;
          sQ += l.qte;
        }
      }),
    );
    html =
      reportHeader("Relevé client — " + (CLIENT_NAMES[clientKey] || clientKey), periode) +
      `<div class="r-kpis"><div class="r-kpi"><div class="l">Documents</div><div class="v">${fs.length}</div></div>` +
      `<div class="r-kpi"><div class="l">CA net</div><div class="v">${fm(tot)}</div></div>` +
      `<div class="r-kpi"><div class="l">Pièces</div><div class="v">${nbI(pcs)}</div></div>` +
      `<div class="r-kpi"><div class="l">PMP</div><div class="v">${sQ ? fmn(sQP / sQ) : "—"} ${sym}/pc</div></div></div>` +
      `<table><thead><tr><th>N°</th><th>Date</th><th>Modèles</th><th class="r">Pièces</th><th class="r">Fournit. ${sym}</th><th class="r">Montant HT ${sym}</th></tr></thead><tbody>` +
      fs
        .map(
          (f) =>
            `<tr><td>${fid(f)}</td><td>${fdate(f.date)}</td><td style="font-size:9.5px">${esc(
              [...new Set(f.lignes.map((l) => l.modele))].slice(0, 4).join(", ") || "—",
            )}</td><td class="r">${nbI(f.pieces)}</td><td class="r">${
              f.fournitures ? fmn(f.fournitures) : "—"
            }</td><td class="r">${f.type === "avoir" ? "−" : ""}${fmn(f.total)}</td></tr>`,
        )
        .join("") +
      `<tr class="total-row"><td colspan="3">TOTAL NET</td><td class="r">${nbI(pcs)}</td><td></td><td class="r">${fmn(
        tot,
      )}</td></tr></tbody></table>` +
      reportFooter(devise);
  }

  if (type === "faconniers") {
    const byFacon: Record<string, { n: number; pcs: number; ca: number; cout: number }> = {};
    const agg = {
      interne: { ca: 0, cout: 0, pcs: 0 },
      faconnier: { ca: 0, cout: 0, pcs: 0 },
      nd: { ca: 0, pcs: 0 },
    };
    all
      .filter((f) => f.type !== "proforma" && inPeriod(f))
      .forEach((f) => {
        const sign = f.type === "avoir" ? -1 : 1;
        f.lignes.forEach((l, i) => {
          const c = getLine(couts, f, i);
          const cp = c.lieu === "interne" ? l.pu : c.cout !== "" ? parseFloat(c.cout) : NaN;
          if (c.lieu && !isNaN(cp)) {
            const k = c.lieu as "interne" | "faconnier";
            agg[k].ca += l.mt * sign;
            agg[k].cout += l.qte * cp;
            agg[k].pcs += l.qte;
            if (c.lieu === "faconnier" && c.fac) {
              if (!byFacon[c.fac]) byFacon[c.fac] = { n: 0, pcs: 0, ca: 0, cout: 0 };
              byFacon[c.fac].n++;
              byFacon[c.fac].pcs += l.qte;
              byFacon[c.fac].ca += l.mt * sign;
              byFacon[c.fac].cout += l.qte * cp;
            }
          } else {
            agg.nd.ca += l.mt * sign;
            agg.nd.pcs += l.qte;
          }
        });
      });
    html =
      reportHeader("Rapport façonniers & marges de sous-traitance", periode) +
      `<div class="r-kpis"><div class="r-kpi"><div class="l">CA interne</div><div class="v">${fm(agg.interne.ca)}</div></div>` +
      `<div class="r-kpi"><div class="l">CA façonniers</div><div class="v">${fm(agg.faconnier.ca)}</div></div>` +
      `<div class="r-kpi"><div class="l">Marge sur façon</div><div class="v">${fm(
        agg.faconnier.ca - agg.faconnier.cout,
      )}</div></div>` +
      `<div class="r-kpi"><div class="l">Non renseigné</div><div class="v">${fm(agg.nd.ca)}</div></div></div>` +
      `<h2>Détail par façonnier</h2>` +
      `<table><thead><tr><th>Façonnier</th><th class="r">Articles</th><th class="r">Pièces</th><th class="r">CA facturé ${sym}</th><th class="r">Coût façon ${sym}</th><th class="r">Marge ${sym}</th><th class="r">Marge %</th><th class="r">Coût moy./pc</th></tr></thead><tbody>` +
      (Object.keys(byFacon).length
        ? Object.entries(byFacon)
            .sort((a, b) => b[1].ca - a[1].ca)
            .map(([k, v]) => {
              const mg = v.ca - v.cout;
              return `<tr><td><strong>${esc(k)}</strong></td><td class="r">${v.n}</td><td class="r">${nbI(
                v.pcs,
              )}</td><td class="r">${fmn(v.ca)}</td><td class="r">${fmn(v.cout)}</td><td class="r">${fmn(
                mg,
              )}</td><td class="r">${v.ca ? ((mg / v.ca) * 100).toFixed(1) : "—"}%</td><td class="r">${
                v.pcs ? fmn(v.cout / v.pcs) : "—"
              }</td></tr>`;
            })
            .join("")
        : `<tr><td colspan="8" style="text-align:center;color:#6B7589">Aucune saisie façonnier — renseignez les articles dans «Marges par facture»</td></tr>`) +
      `</tbody></table><div style="font-size:9.5px;color:#6B7589;margin-top:8px">Basé sur vos saisies article par article. La production interne est valorisée au prix facturé (marge nulle par convention).</div>` +
      reportFooter(devise);
  }

  return html;
}

/* ─────────── PRINT WINDOW ─────────── */
const REPORT_CSS = `
  body{font-family:'Inter',Arial,sans-serif;background:#fff;margin:0;padding:10px;color:#0F1F3D}
  .report-doc{background:#fff;width:794px;margin:0 auto;padding:36px 42px;font-size:12px}
  .report-doc h1{font-size:18px;font-weight:800;letter-spacing:.5px;margin:0 0 2px}
  .r-sub{font-size:11px;color:#6B7589;margin-bottom:4px}
  .r-period{display:inline-block;background:#0F1F3D;color:#fff;font-size:11px;font-weight:600;padding:4px 12px;border-radius:20px;margin:10px 0 18px}
  .report-doc h2{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin:22px 0 10px;padding-bottom:6px;border-bottom:2px solid #0F1F3D}
  .report-doc table{width:100%;border-collapse:collapse;margin-bottom:8px}
  .report-doc th{background:#FAFAF8;padding:7px 9px;font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#6B7589;border:1px solid #E2DDD5;text-align:left}
  .report-doc th.r{text-align:right}
  .report-doc td{padding:6px 9px;font-size:10.5px;border:1px solid #E2DDD5}
  .report-doc td.r{text-align:right;font-family:monospace;font-size:10px}
  .report-doc tr.total-row td{font-weight:700;background:#FAFAF8}
  .r-foot{margin-top:24px;padding-top:10px;border-top:1px solid #E2DDD5;font-size:9px;color:#6B7589;display:flex;justify-content:space-between}
  .r-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
  .r-kpi{background:#FAFAF8;border:1px solid #E2DDD5;border-radius:8px;padding:10px 12px}
  .r-kpi .l{font-size:9px;text-transform:uppercase;letter-spacing:1px;color:#6B7589}
  .r-kpi .v{font-size:15px;font-weight:700;font-family:monospace;margin-top:2px}
  @page{size:A4;margin:8mm}
`;

export function printDocument(innerHTML: string, kind: "facture" | "report", title: string) {
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) return;
  const css = kind === "facture" ? FACTURE_CSS : REPORT_CSS;
  const wrapped = kind === "report" ? `<div class="report-doc">${innerHTML}</div>` : innerHTML;
  w.document.write(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${wrapped}</body></html>`,
  );
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
