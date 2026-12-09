/* Calcul et écriture d'une facture — modèle Lassanis Tunisie.
 * Devise au choix (dinar à 3 décimales, euro, dollar, livre), FODEC, TVA
 * (sur HT, avec ou sans le FODEC), droit de timbre, total TTC et somme en
 * toutes lettres dans la devise. Fonctions pures, partagées par le formulaire,
 * l'aperçu et l'impression. */

export type Devise = "TND" | "EUR" | "USD" | "GBP";

export const DEVISES: Record<Devise, { libelle: string; dec: number; sym: string; u: [string, string]; s: [string, string] }> = {
  TND: { libelle: "TND — Dinar tunisien", dec: 3, sym: "DT", u: ["dinar", "dinars"], s: ["millime", "millimes"] },
  EUR: { libelle: "EUR — Euro", dec: 2, sym: "€", u: ["euro", "euros"], s: ["centime", "centimes"] },
  USD: { libelle: "USD — Dollar US", dec: 2, sym: "$", u: ["dollar", "dollars"], s: ["cent", "cents"] },
  GBP: { libelle: "GBP — Livre sterling", dec: 2, sym: "£", u: ["livre sterling", "livres sterling"], s: ["penny", "pence"] },
};

export const devise = (d: string | undefined | null) => DEVISES[(d as Devise) in DEVISES ? (d as Devise) : "EUR"];

export type Taxes = {
  fodecOn: boolean;
  fodecTaux: number;
  /** 0 | 7 | 13 | 19 */
  tva: number;
  /** FODEC inclus dans la base TVA */
  tvaSurFodec: boolean;
  timbreOn: boolean;
  /** montant du timbre, dans la devise de la facture */
  timbre: number;
  exoneration: string;
};

export const TAXES_SANS: Taxes = { fodecOn: false, fodecTaux: 1, tva: 0, tvaSurFodec: true, timbreOn: false, timbre: 1, exoneration: "" };
export const TAXES_DEFAUT: Taxes = { fodecOn: true, fodecTaux: 1, tva: 19, tvaSurFodec: true, timbreOn: true, timbre: 1, exoneration: "" };

export const arrondi = (n: number, dec: number) => Math.round((n + Number.EPSILON) * 10 ** dec) / 10 ** dec;

export function nombre(v: unknown): number {
  const x = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
}

/** 12 345,678 */
export function formater(n: number, dec: number): string {
  const neg = n < 0;
  const [i, d] = Math.abs(n).toFixed(dec).split(".");
  return (neg ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (dec ? "," + d : "");
}

export type Calcul = {
  dec: number;
  sym: string;
  qte: number;
  ht: number;
  fodec: number;
  baseTva: number;
  tvaTaux: number;
  tva: number;
  timbre: number;
  ttc: number;
};

export function calculer(lignes: { qte: number | string; pu: number | string }[], taxes: Taxes | null | undefined, dev: string): Calcul {
  const d = devise(dev);
  const t = taxes ?? TAXES_SANS;
  const dec = d.dec;
  let qte = 0;
  let ht = 0;
  for (const l of lignes) {
    const q = nombre(l.qte);
    qte += q;
    ht += arrondi(q * nombre(l.pu), dec);
  }
  ht = arrondi(ht, dec);
  const fodec = t.fodecOn ? arrondi((ht * nombre(t.fodecTaux)) / 100, dec) : 0;
  const baseTva = ht + (t.tvaSurFodec ? fodec : 0);
  const tvaTaux = nombre(t.tva);
  const tva = arrondi((baseTva * tvaTaux) / 100, dec);
  const timbre = t.timbreOn ? arrondi(nombre(t.timbre), dec) : 0;
  const ttc = arrondi(ht + fodec + tva + timbre, dec);
  return { dec, sym: d.sym, qte, ht, fodec, baseTva, tvaTaux, tva, timbre, ttc };
}

/* ─────────── nombres en lettres (règles françaises) ─────────── */

const U = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const T = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante"];

function moins100(n: number): string {
  if (n < 20) return U[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (t === 7 || t === 9) return (t === 7 ? "soixante" : "quatre-vingt") + (t === 7 && u === 1 ? " et " : "-") + U[10 + u];
  if (t === 8) return u === 0 ? "quatre-vingts" : "quatre-vingt-" + U[u];
  if (u === 0) return T[t];
  if (u === 1) return T[t] + " et un";
  return T[t] + "-" + U[u];
}

function moins1000(n: number, final: boolean): string {
  const c = Math.floor(n / 100);
  const r = n % 100;
  let s = "";
  if (c > 0) {
    s = c === 1 ? "cent" : U[c] + " cent";
    if (r === 0 && c > 1 && final) s += "s";
  }
  if (r > 0) {
    let w = moins100(r);
    if (!final && w === "quatre-vingts") w = "quatre-vingt";
    s += (s ? " " : "") + w;
  }
  return s;
}

export function enLettres(n: number): string {
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const mrd = Math.floor(n / 1e9);
  const mil = Math.floor((n % 1e9) / 1e6);
  const k = Math.floor((n % 1e6) / 1e3);
  const r = n % 1e3;
  if (mrd) parts.push(moins1000(mrd, true) + " milliard" + (mrd > 1 ? "s" : ""));
  if (mil) parts.push(moins1000(mil, true) + " million" + (mil > 1 ? "s" : ""));
  if (k) parts.push(k === 1 ? "mille" : moins1000(k, false) + " mille");
  if (r) parts.push(moins1000(r, true));
  return parts.join(" ");
}

/** « MILLE DEUX CENT TRENTE-QUATRE DINARS ET CINQ CENT SOIXANTE-SEPT MILLIMES » */
export function montantLettres(v: number, dev: string): string {
  const d = devise(dev);
  const f = 10 ** d.dec;
  const tot = Math.round(Math.abs(v) * f);
  const ent = Math.floor(tot / f);
  const sub = tot % f;
  const de = /^[aeiouyéh]/.test(d.u[0]) ? "d'" : "de ";
  let s = enLettres(ent) + " " + (ent >= 1e6 && ent % 1e6 === 0 ? de : "") + (ent > 1 ? d.u[1] : d.u[0]);
  if (sub) s += " et " + enLettres(sub) + " " + (sub > 1 ? d.s[1] : d.s[0]);
  return (v < 0 ? "moins " : "") + s.toUpperCase();
}
