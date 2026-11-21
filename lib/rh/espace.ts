import "server-only";
import { rendementParCle } from "@/lib/services/portail";
import { employeDepuisLigne, ligneParJeton } from "./employes";
import { comsPour, cibleOk, lireComs, modifierNotes, modifierVotes } from "./coms";
import { ajouterJours, aujourdhui, dateValide, egalConstant, hexAleatoire, horodatage, propre } from "./outils";
import { audit, joursSalarie, lireMeta, modifierMeta, reglages } from "./store";

/* Espace salarié (« /moi ») — la carte unique.
 *
 * On y entre par n'importe laquelle des cartes déjà distribuées : la carte QR
 * de PilotRH, la carte « rendement » de PilotPro, ou la nouvelle carte. Toutes
 * mènent à la même personne, et au même code personnel à 6 chiffres. Une fois
 * le code saisi, l'ouvrière voit son pointage, ses absences et retards, ses
 * congés, ses messages, ses sondages — et sa production (rendement GPAO). */

const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const erreur = (m: string, status = 400) => json({ error: m }, status);

/* anti-force brute du code (mémoire du processus, comme PilotRH) */
const ECHECS = new Map<string, [number, number]>();
const bloque = (cle: string) => Date.now() < (ECHECS.get(cle)?.[1] ?? 0);
function echec(cle: string) {
  const n = (ECHECS.get(cle)?.[0] ?? 0) + 1;
  const delai = n < 5 ? 0 : Math.min(900, 15 * 2 ** (n - 5));
  ECHECS.set(cle, [n, Date.now() + delai * 1000]);
}
const reussite = (cle: string) => ECHECS.delete(cle);

type Ligne = NonNullable<Awaited<ReturnType<typeof ligneParJeton>>>;

/** Jeton + code vérifiés. Renvoie la fiche, ou la réponse d'erreur à rendre. */
async function authentifier(b: Record<string, unknown>, ip: string, exigerPin = true): Promise<Ligne | Response> {
  const l = await ligneParJeton(String(b.t ?? ""));
  if (!l) return erreur("Lien invalide", 401);
  if (!exigerPin) return l;
  const cle = `${l.rhId}|${ip}`;
  if (bloque(cle)) return erreur("Trop de tentatives. Patientez quelques minutes.", 429);
  const attendu = String((l.rh as Record<string, unknown>)?.pin ?? "");
  if (!attendu) return erreur("Accès non configuré — demandez votre code au service RH.", 403);
  if (!egalConstant(String(b.pin ?? ""), attendu)) {
    echec(cle);
    return json({ need_pin: true }, 401);
  }
  reussite(cle);
  return l;
}

function bornesMois(ym: string): [string, string] {
  const [y, m] = ym.split("-").map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${ym}-01`, `${ym}-${String(fin).padStart(2, "0")}`];
}

async function payload(l: Ligne, mois: string) {
  const e = employeDepuisLigne(l);
  const t = aujourdhui();
  let premier = t.slice(0, 7) + "-01";
  if (/^\d{4}-\d{2}$/.test(mois) && `${mois}-01` <= premier) premier = `${mois}-01`;
  const [, dernier] = bornesMois(premier.slice(0, 7));
  const au = dernier < t ? dernier : t;
  const st = (await reglages()) as Record<string, unknown>;
  const jours = await joursSalarie(e.id, premier, au);

  let pDu: string | null = null;
  let pFin: string | null = null;
  if (dateValide(st.congesDu) && dateValide(st.congesAu) && (st.congesAu as string) >= (st.congesDu as string)) {
    pDu = st.congesDu as string;
    pFin = st.congesAu as string;
  } else {
    const cd = String(st.congesDebut ?? "08-15");
    let cm = Number(cd.slice(0, 2)), cj = Number(cd.slice(3, 5));
    if (!cm || !cj) {
      cm = 8;
      cj = 15;
    }
    const mmjj = `${String(cm).padStart(2, "0")}-${String(cj).padStart(2, "0")}`;
    const an = t.slice(5) >= mmjj ? Number(t.slice(0, 4)) : Number(t.slice(0, 4)) - 1;
    pDu = `${an}-${mmjj}`;
    pFin = ajouterJours(`${an + 1}-${mmjj}`, -1);
    if (!dateValide(pDu)) {
      pDu = `${an}-08-15`;
      pFin = `${an + 1}-08-14`;
    }
  }
  const pTo = pFin < t ? pFin : t;
  const cjours = await joursSalarie(e.id, pDu, pTo);
  const { notes, votes } = await lireComs();
  const c = comsPour(e, notes, votes);
  return {
    notes: c.notes,
    votes: c.votes,
    nom: e.nom ?? "",
    prenom: e.prenom ?? "",
    matricule: e.matricule || e.cin || e.id,
    categorie: e.categorie ?? "",
    sexe: e.sexe ?? "F",
    mois: premier.slice(0, 7),
    today: t,
    settings: st,
    jours,
    conges: { du: pDu, au: pFin, auEffectif: pTo, jours: cjours },
    production: true,
  };
}

const ASSIDUITE_MAX = 400;

export async function routeEspace(chemin: string, req: Request, ip: string): Promise<Response | null> {
  if (req.method === "GET" && chemin === "me") return json({ need_pin: true, post: true }, 401);
  if (req.method !== "POST" || !(chemin === "me" || chemin.startsWith("me/"))) return null;
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return erreur("Demande invalide");
  }
  if (!b || typeof b !== "object") return erreur("Demande invalide");

  switch (chemin) {
    case "me": {
      const l = await authentifier(b, ip);
      if (l instanceof Response) return l;
      return json(await payload(l, String(b.mois ?? "")));
    }
    case "me/assiduite": {
      const l = await authentifier(b, ip);
      if (l instanceof Response) return l;
      const t = aujourdhui();
      if (!dateValide(b.du) || !dateValide(b.au)) return erreur("Dates invalides");
      let du = b.du as string, au = b.au as string;
      if (au < du) [du, au] = [au, du];
      if (au > t) au = t;
      if (du > au) return erreur("La période commence après aujourd'hui");
      const n = (Date.parse(au) - Date.parse(du)) / 86400000 + 1;
      if (n > ASSIDUITE_MAX) return erreur(`Période trop longue : ${ASSIDUITE_MAX} jours au plus`);
      const e = employeDepuisLigne(l);
      const jours = await joursSalarie(e.id, du, au);
      const absences = ((await lireMeta<Record<string, unknown>[]>("absences")) ?? []).filter(
        (a) => a.id === e.id && a.statut === "justifiée" && String(a.debut ?? "") <= au && String(a.fin || a.debut || "") >= du,
      );
      return json({
        du, au, today: t,
        embauche: !e.aCompleter ? (e.embauche ?? "") : "",
        jours,
        justificatifs: absences.map((a) => ({ debut: a.debut ?? "", fin: a.fin || a.debut || "", type: String(a.type ?? "").slice(0, 40), statut: a.statut ?? "" })),
        settings: await reglages(),
      });
    }
    case "me/production": {
      const l = await authentifier(b, ip);
      if (l instanceof Response) return l;
      const r = await rendementParCle(l.portailCle);
      return json(r ?? { trouve: false });
    }
    case "me/flag": {
      const l = await authentifier(b, ip, false);
      if (l instanceof Response) return erreur("invalide", 401);
      const e = employeDepuisLigne(l);
      const cle = `flag|${e.id}`;
      if (bloque(cle)) return erreur("Vous avez déjà envoyé plusieurs signalements. Patientez.", 429);
      echec(cle);
      const qui = `${e.prenom ?? ""} ${e.nom ?? ""}`.trim();
      const msg = String(b.message ?? "").replace(/[<>\r\n\t]/g, " ").trim().slice(0, 500);
      const date = String(b.date ?? "").slice(0, 10);
      if (!msg) return erreur("Message vide");
      await audit(qui, `Signalement salarié · ${date} · ${msg}`, "salarie", ip);
      await modifierMeta<Record<string, unknown>[]>("signalements", (s) => ({
        valeur: [...(s ?? []), { emp: e.id, nom: qui, date, message: msg, ts: horodatage(), traite: false }].slice(-2000),
        retour: undefined,
      }));
      return json({ ok: true });
    }
    case "me/lu": {
      const l = await authentifier(b, ip, false);
      if (l instanceof Response) return erreur("invalide", 401);
      const e = employeDepuisLigne(l);
      const nid = String(b.id ?? "");
      await modifierNotes((notes) => {
        let touche = false;
        for (const n of notes) {
          if (n.id === nid && cibleOk(e, n.cible)) {
            n.lus ??= [];
            if (!n.lus.includes(e.id)) {
              n.lus.push(e.id);
              touche = true;
            }
          }
        }
        return { valeur: touche ? notes : undefined, retour: undefined };
      });
      return json({ ok: true });
    }
    case "me/repondre": {
      const l = await authentifier(b, ip, false);
      if (l instanceof Response) return erreur("invalide", 401);
      const e = employeDepuisLigne(l);
      const texte = propre(b.texte, 1000);
      if (!texte) return erreur("Message vide");
      const nid = String(b.id ?? "");
      const r = await modifierNotes<Response | null>((notes) => {
        const n = notes.find((x) => x.id === nid);
        if (!n) return { retour: erreur("Message introuvable", 404) };
        if (!cibleOk(e, n.cible)) return { retour: erreur("Ce message ne vous concerne pas", 403) };
        n.reponses ??= [];
        if (n.reponses.filter((x) => x.emp === e.id).length >= 20) {
          return { retour: erreur("Trop de réponses sur ce message. Voyez avec le service RH.", 429) };
        }
        n.reponses.push({
          id: "R" + hexAleatoire(4), emp: e.id, nom: `${e.prenom ?? ""} ${e.nom ?? ""}`.trim(),
          matricule: String(e.matricule || e.cin || ""), texte, ts: horodatage(), lu: false,
        });
        n.lus ??= [];
        if (!n.lus.includes(e.id)) n.lus.push(e.id);
        return { valeur: notes, retour: null };
      });
      return r ?? json({ ok: true, ts: horodatage() });
    }
    case "me/nouveautes": {
      const l = await authentifier(b, ip, false);
      if (l instanceof Response) return erreur("invalide", 401);
      const e = employeDepuisLigne(l);
      const { notes, votes } = await lireComs();
      const c = comsPour(e, notes, votes);
      const nonLus = c.notes.filter((n) => !n.lu);
      const aVoter = c.votes.filter((v) => !v.vote && !v.ferme);
      const d = nonLus[0];
      return json({
        ok: true, messages: nonLus.length, sondages: aVoter.length,
        titre: d?.titre ?? "", apercu: (d?.texte ?? "").slice(0, 140), important: !!d?.important, ts: d?.ts ?? "",
        prenom: e.prenom ?? "",
      });
    }
    case "me/vote": {
      const l = await authentifier(b, ip, false);
      if (l instanceof Response) return erreur("invalide", 401);
      const e = employeDepuisLigne(l);
      const vid = String(b.id ?? "");
      const choix = Number(b.choix);
      if (!Number.isInteger(choix)) return erreur("Réponse invalide");
      const t = aujourdhui();
      return modifierVotes<Response>((votes) => {
        const v = votes.find((x) => x.id === vid);
        if (!v) return { retour: erreur("Sondage introuvable", 404) };
        if (!cibleOk(e, v.cible)) return { retour: erreur("Ce sondage ne vous concerne pas", 403) };
        if (v.ferme || (v.fin && v.fin < t)) return { retour: erreur("Ce sondage est clos", 409) };
        if ((v.votants ?? []).includes(e.id)) return { retour: erreur("Vous avez déjà répondu", 409) };
        if (choix < 0 || choix >= (v.options ?? []).length) return { retour: erreur("Réponse invalide") };
        v.resultats ??= v.options.map(() => 0);
        v.resultats[choix] += 1;
        (v.votants ??= []).push(e.id);
        if (!v.anonyme) (v.detail ??= {})[e.id] = choix;
        return { valeur: votes, retour: json({ ok: true, resultats: v.resultats }) };
      });
    }
  }
  return erreur("erreur 404", 404);
}
