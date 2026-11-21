/* Petits outils communs au module RH (ex-PilotRH).
 *
 * Tout ce qui touche aux dates « du jour » se calcule dans le fuseau de
 * l'usine (Africa/Tunis), comme le faisait PilotRH : le serveur Railway tourne
 * en UTC, et à 23 h 30 en Tunisie il est déjà « demain » pour lui. */

export const TZ_USINE = process.env.TZ_USINE || "Africa/Tunis";

const pad = (n: number) => String(n).padStart(2, "0");

function partiesLocales(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ_USINE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return o;
}

/** Date du jour à l'usine, AAAA-MM-JJ. */
export function aujourdhui(d = new Date()): string {
  const o = partiesLocales(d);
  return `${o.year}-${o.month}-${o.day}`;
}

/** Horodatage local de l'usine, AAAA-MM-JJTHH:MM:SS (format de PilotRH). */
export function horodatage(d = new Date()): string {
  const o = partiesLocales(d);
  return `${o.year}-${o.month}-${o.day}T${o.hour}:${o.minute}:${o.second}`;
}

/** Ajoute n jours à une date ISO (calcul en UTC pur : pas de changement d'heure). */
export function ajouterJours(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Jour de la semaine aligné sur JavaScript : dimanche = 0. */
export function jourSemaine(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function dateValide(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** « 0123 », « 123 » et « 123 » (espaces) désignent le même badge. */
export function normBadge(b: unknown): string {
  const s = String(b ?? "").trim();
  if (/^\d+$/.test(s)) return s.replace(/^0+/, "") || "0";
  return s;
}

export function txt(v: unknown, n: number): string {
  return String(v ?? "").slice(0, n);
}

/** Texte « propre » : tabulations et retours chariot neutralisés, tronqué. */
export function propre(v: unknown, n: number): string {
  return String(v ?? "")
    .replace(/[\r\t]/g, " ")
    .trim()
    .slice(0, n);
}

export function hexAleatoire(octets: number): string {
  const b = new Uint8Array(octets);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Équivalent de secrets.token_urlsafe(n) : n octets aléatoires en base64url. */
export function jetonUrl(octets: number): string {
  const b = new Uint8Array(octets);
  crypto.getRandomValues(b);
  return Buffer.from(b).toString("base64url");
}

/** Code à 6 chiffres tiré au hasard cryptographique. */
export function codeSixChiffres(): string {
  const b = new Uint32Array(1);
  let n: number;
  do {
    crypto.getRandomValues(b);
    n = b[0];
  } while (n >= 4_294_000_000); // rejet : distribution uniforme sur 0..999999
  return String(n % 1_000_000).padStart(6, "0");
}

/** Comparaison en temps constant. */
export function egalConstant(a: string, b: string): boolean {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  let r = 0;
  for (let i = 0; i < x.length; i++) r |= x[i] ^ y[i];
  return r === 0;
}

/** Fêtes tunisiennes à date fixe (les fêtes religieuses se saisissent dans
 * les paramètres horaires). Identique à PilotRH. */
export const FERIES_FIXES = [
  { md: "01-01", nom: "Nouvel An" },
  { md: "01-14", nom: "Fête de la Révolution" },
  { md: "03-20", nom: "Fête de l'Indépendance" },
  { md: "04-09", nom: "Jour des Martyrs" },
  { md: "05-01", nom: "Fête du Travail" },
  { md: "07-25", nom: "Fête de la République" },
  { md: "08-13", nom: "Fête de la Femme" },
  { md: "10-15", nom: "Fête de l'Évacuation" },
];

export type ReglagesRh = Record<string, unknown> & {
  jours?: Record<string, Record<string, unknown>>;
  periodes?: { du?: string; au?: string; jours?: Record<string, Record<string, unknown>> }[];
  feriesActifs?: boolean;
  feriesFixes?: { md?: string; nom?: string; off?: boolean }[];
  feries?: { date?: string; jours?: number; nom?: string }[];
  clotures?: string[];
};

export function reglagesParDefaut(): ReglagesRh {
  const base = { actif: true, debut: "07:30", fin: "16:30", pause: 30, tol: 15, grace: 15, pauseDe: "12:00", pauseA: "12:30" };
  const sam = { actif: true, debut: "07:30", fin: "13:00", pause: 0, tol: 15, grace: 15, pauseDe: "", pauseA: "" };
  const jours: Record<string, Record<string, unknown>> = {};
  for (const d of [1, 2, 3, 4, 5]) jours[String(d)] = { ...base };
  jours["6"] = sam;
  jours["0"] = { actif: false };
  return {
    modeHS: "fin",
    jours,
    periodes: [],
    arrondi: 0,
    arrondiSens: "proche",
    arrondiPortee: "jour",
    feriesActifs: true,
    feriesFixes: FERIES_FIXES.map((f) => ({ ...f })),
    feries: [],
    clotures: [],
    tauxHoraireDefaut: 0,
    tauxJourDefaut: 0,
  };
}

/** Le régime horaire d'une date (période spéciale — séance unique, ramadan —
 * sinon semaine type). Même règle que mdb_import._regime. */
export function regimeDu(reglages: ReglagesRh, ds: string): Record<string, unknown> {
  const dow = String(jourSemaine(ds));
  // Comme en Python : un objet vide compte pour « absent ».
  const plein = (o: Record<string, unknown> | undefined) => (o && Object.keys(o).length ? o : null);
  for (const p of reglages.periodes ?? []) {
    if (p.du && p.au && p.du <= ds && ds <= p.au) return plein((p.jours ?? {})[dow]) ?? { actif: false };
  }
  return plein((reglages.jours ?? {})[dow]) ?? { actif: true };
}

/** Dates fériées parmi `dates` (fêtes fixes non désactivées + fêtes saisies). */
export function feriesParmi(reglages: ReglagesRh | null | undefined, dates: Iterable<string>): Set<string> {
  const out = new Set<string>();
  if (!reglages || reglages.feriesActifs === false) return out;
  const fixes = new Set(
    (reglages.feriesFixes ?? FERIES_FIXES)
      .filter((f) => f.md && !(f as { off?: boolean }).off)
      .map((f) => f.md as string),
  );
  for (const d of dates) if (fixes.has(d.slice(5))) out.add(d);
  for (const f of reglages.feries ?? []) {
    if (!f.date || !dateValide(f.date)) continue;
    const n = Math.max(1, Math.trunc(Number(f.jours) || 1));
    for (let k = 0; k < n; k++) out.add(ajouterJours(f.date, k));
  }
  return out;
}
