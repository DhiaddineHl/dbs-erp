"use client";

import { useEffect, useRef, useState } from "react";
import { type GpaoState, type Journee, dayOuvrieres, findC } from "./store";
import {
  ANNONCE_DEFAUT,
  PHRASES_DEFAUT,
  annonceChaine,
  cleAnnonce,
  derniereHeureSaisie,
  normaliserAnnonce,
  texteAnnonceAtelier,
  type PhrasesAnnonce,
  type ReglagesAnnonce,
} from "@/lib/domain/annonce-vocale";
import { aujourdhui } from "@/lib/domain/rendement-personne";
import { analyseIAHeure } from "./actions";
import type { ResultatAnalyse } from "@/lib/services/analyse-ia";

const RAISONS: Record<string, string> = {
  inactive: "analyse IA désactivée",
  cle_absente: "clé ANTHROPIC_API_KEY absente sur le serveur",
  rien_a_analyser: "aucune journée saisie aujourd'hui",
  refus: "l'IA a refusé de répondre",
  erreur: "erreur de l'IA",
};
export const raisonEchec = (r: ResultatAnalyse) =>
  r.ok ? "" : `${RAISONS[r.raison] ?? r.raison}${r.detail ? ` (${r.detail})` : ""}`;

/* Annonce vocale horaire (écran d'atelier).
 *
 * La voix est celle du NAVIGATEUR du PC (Web Speech API) : il faut que ce PC
 * soit relié aux haut-parleurs de l'atelier et que l'écran TV y reste ouvert.
 * Les navigateurs n'autorisent le son qu'après un premier clic sur la page :
 * l'écran affiche un bouton pour ça tant que ce n'est pas fait. */

const MEMOIRE = "gpao.annoncesDites";

/* ─────────── synthèse vocale ─────────── */

const disponible = () => typeof window !== "undefined" && "speechSynthesis" in window;

const normLang = (l: string) => l.replace("_", "-").toLowerCase();

/** Voix la plus proche de la langue demandée : exacte (ar-TN), sinon une voix
 * de la même langue (ar-*), en préférant les voix en ligne (meilleure qualité). */
export function choisirVoix(langue: string): SpeechSynthesisVoice | null {
  if (!disponible()) return null;
  const voix = window.speechSynthesis.getVoices();
  const l = normLang(langue);
  const base = l.split("-")[0];
  const exacte = voix.filter((v) => normLang(v.lang) === l);
  const meme = voix.filter((v) => normLang(v.lang).split("-")[0] === base);
  const tri = (vs: SpeechSynthesisVoice[]) => [...vs].sort((a, b) => Number(a.localService) - Number(b.localService));
  return tri(exacte)[0] ?? tri(meme)[0] ?? null;
}

/** Lit un texte, phrase par phrase (Chrome coupe les longues lectures). */
export function parler(texte: string, langue: string) {
  if (!disponible() || !texte.trim()) return;
  const s = window.speechSynthesis;
  s.cancel();
  const voix = choisirVoix(langue);
  for (const phrase of texte.split(/(?<=[.!?؟])\s+/)) {
    if (!phrase.trim()) continue;
    const u = new SpeechSynthesisUtterance(phrase);
    u.lang = voix?.lang ?? langue;
    if (voix) u.voice = voix;
    u.rate = 0.9;
    s.speak(u);
  }
}

/** Les voix se chargent après la page : on se réabonne quand la liste change. */
function useVoix(langue: string): SpeechSynthesisVoice | null | undefined {
  const [v, setV] = useState<SpeechSynthesisVoice | null | undefined>(undefined);
  useEffect(() => {
    const maj = () => setV(disponible() ? choisirVoix(langue) : null);
    const premier = setTimeout(maj, 0); // après l'hydratation
    if (!disponible()) return () => clearTimeout(premier);
    window.speechSynthesis.addEventListener("voiceschanged", maj);
    return () => {
      clearTimeout(premier);
      window.speechSynthesis.removeEventListener("voiceschanged", maj);
    };
  }, [langue]);
  return v;
}

/* ─────────── ce qu'il y a à dire ─────────── */

function annoncesDuJour(state: GpaoState, journees: Journee[], seuil: number) {
  return journees.map((j) => {
    const roster = dayOuvrieres(state, j);
    const col = derniereHeureSaisie(j, roster);
    return { journee: j, annonce: col ? annonceChaine(j, roster, findC(state, j.chaineId)?.nom ?? "", seuil, col) : null };
  });
}

const lireMemoire = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(MEMOIRE) || "[]");
  } catch {
    return [];
  }
};
const ecrireMemoire = (cles: string[]) => {
  try {
    localStorage.setItem(MEMOIRE, JSON.stringify(cles.slice(-300)));
  } catch {
    /* stockage plein ou interdit : on annoncera peut-être deux fois, rien de grave */
  }
};

/** Texte de test : ce qui serait dit maintenant (sans tenir compte de ce qui
 * a déjà été annoncé), ou une phrase d'essai s'il n'y a personne sous le seuil. */
export function texteTest(state: GpaoState, journees: Journee[], r: ReglagesAnnonce): string {
  const t = texteAnnonceAtelier(annoncesDuJour(state, journees, r.seuil).map((x) => x.annonce), r.phrases);
  return t ?? [r.phrases.ouverture, r.phrases.cloture].filter((x) => x.trim()).join(" ") ?? "";
}

/* ─────────── l'annonceur de l'écran TV ─────────── */

/** Annonce à la minute réglée de chaque heure. Ne parle que pour la journée
 * d'aujourd'hui et ne relit jamais une heure déjà annoncée. */
export function AnnonceurAtelier({ state, journees }: { state: GpaoState; journees: Journee[] }) {
  const r = state.reglages.annonce ?? ANNONCE_DEFAUT;
  const [sonOk, setSonOk] = useState(false);
  /** Dernier point lu (IA ou phrases fixes), affiché à l'écran pendant 10 min. */
  const [affiche, setAffiche] = useState<{ texte: string; ia: boolean } | null>(null);
  const [etatIa, setEtatIa] = useState("");
  const derniereHeure = useRef("");
  const voix = useVoix(r.langue);
  /* Les données changent toutes les 20 s (rechargement de l'écran) : on lit
   * la dernière version au moment de parler, sans relancer la minuterie. */
  const courant = useRef({ state, journees, r });
  useEffect(() => {
    courant.current = { state, journees, r };
  });

  useEffect(() => {
    const maj = () => setSonOk(!!navigator.userActivation?.hasBeenActive);
    const premier = setTimeout(maj, 0);
    window.addEventListener("pointerdown", maj);
    window.addEventListener("keydown", maj);
    return () => {
      clearTimeout(premier);
      window.removeEventListener("pointerdown", maj);
      window.removeEventListener("keydown", maj);
    };
  }, []);

  // Le point reste affiché 10 minutes.
  useEffect(() => {
    if (!affiche) return;
    const t = setTimeout(() => setAffiche(null), 10 * 60_000);
    return () => clearTimeout(t);
  }, [affiche]);

  useEffect(() => {
    if (!r.actif) return;
    const tic = () => {
      const { state: s, journees: js, r: rr } = courant.current;
      const now = new Date();
      if (now.getMinutes() !== rr.minute) return;
      const heure = `${aujourdhui()}T${now.getHours()}`;
      if (derniereHeure.current === heure) return;
      derniereHeure.current = heure;

      const dites = lireMemoire();
      const nouvelles = annoncesDuJour(
        s,
        js.filter((j) => j.date === aujourdhui()),
        rr.seuil,
      ).filter((x) => x.annonce && !dites.includes(cleAnnonce(x.journee.id, x.annonce.col)));
      if (!nouvelles.length) return; // aucune nouvelle heure saisie : rien à dire
      ecrireMemoire([...dites, ...nouvelles.map((x) => cleAnnonce(x.journee.id, x.annonce!.col))]);
      const secours = texteAnnonceAtelier(
        nouvelles.map((x) => x.annonce),
        rr.phrases,
      );
      const dire = (texte: string, ia: boolean) => {
        parler(texte, rr.langue);
        setAffiche({ texte, ia });
      };

      if (!rr.ia) {
        if (secours) dire(secours, false);
        return;
      }
      /* Analyse IA ; si elle échoue (clé absente, réseau, refus), on lit les
       * phrases fixes : l'atelier a toujours son point de l'heure. */
      void analyseIAHeure(aujourdhui())
        .then((res) => {
          if (res.ok) {
            setEtatIa("");
            dire(res.analyse.annonce, true);
          } else {
            setEtatIa(raisonEchec(res));
            if (secours) dire(secours, false);
          }
        })
        .catch(() => {
          setEtatIa("serveur injoignable");
          if (secours) dire(secours, false);
        });
    };
    const t = setInterval(tic, 15_000);
    return () => clearInterval(t);
  }, [r.actif]);

  if (!r.actif) return null;
  const visible = affiche;
  return (
    <>
      {visible && (
        <div
          dir="rtl"
          onClick={() => setAffiche(null)}
          title="Cliquer pour masquer"
          style={{
            position: "fixed",
            left: "50%",
            transform: "translateX(-50%)",
            bottom: 56,
            zIndex: 60,
            maxWidth: "80vw",
            background: "rgba(10,18,40,.94)",
            border: `2px solid ${visible.ia ? "#7c9cff" : "#f5bd55"}`,
            borderRadius: 14,
            padding: "14px 22px",
            color: "#fff",
            fontSize: 26,
            lineHeight: 1.5,
            textAlign: "right",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: 13, color: "#aebcdd", direction: "ltr", textAlign: "left", marginBottom: 4 }}>
            {visible.ia ? "🤖 Point de l'heure — analyse IA" : "🔊 Point de l'heure"}
          </div>
          {visible.texte}
        </div>
      )}
      <div
      style={{
        position: "fixed",
        left: 12,
        bottom: 10,
        zIndex: 50,
        display: "flex",
        gap: 8,
        alignItems: "center",
        fontSize: 12,
        color: "#aebcdd",
        background: "rgba(10,18,40,.85)",
        border: "1px solid #24345e",
        borderRadius: 8,
        padding: "4px 8px",
      }}
    >
      <span>
        🔊 Annonce à :{String(r.minute).padStart(2, "0")} sous {r.seuil} %
        {voix === null ? " · aucune voix arabe sur ce PC" : ""}
      </span>
      {!sonOk && (
        <button
          onClick={() => {
            setSonOk(true);
            parler(r.phrases.ouverture, r.langue);
          }}
          style={{ background: "#f5bd55", color: "#1b2340", border: 0, borderRadius: 6, padding: "3px 8px", fontWeight: 700, cursor: "pointer" }}
        >
          Activer le son
        </button>
      )}
      <button
        onClick={() => parler(texteTest(state, journees, r), r.langue)}
        style={{ background: "transparent", color: "#aebcdd", border: "1px solid #3a4a75", borderRadius: 6, padding: "3px 8px", cursor: "pointer" }}
      >
        Tester
      </button>
      {r.ia && <span title={etatIa || "Analyse IA active"}>{etatIa ? `🤖 secours : ${etatIa}` : "🤖 IA"}</span>}
    </div>
    </>
  );
}

/* ─────────── réglages (écran de la journée) ─────────── */

export function ReglagesAnnonceVocale({
  state,
  journee,
  onSave,
}: {
  state: GpaoState;
  journee: Journee;
  onSave: (r: ReglagesAnnonce) => void;
}) {
  const r = state.reglages.annonce ?? ANNONCE_DEFAUT;
  const [brouillon, setBrouillon] = useState<ReglagesAnnonce>(r);
  const [testIa, setTestIa] = useState("");
  const voix = useVoix(brouillon.langue);
  const journeesDuJour = state.journees.filter((j) => j.date === journee.date);
  const setPhrase = (k: keyof PhrasesAnnonce, v: string) => setBrouillon((b) => ({ ...b, phrases: { ...b.phrases, [k]: v } }));
  const enregistrer = (b: ReglagesAnnonce) => onSave(normaliserAnnonce(b));

  const champ = (k: keyof PhrasesAnnonce, label: string) => (
    <label style={{ display: "block", marginTop: 6 }}>
      <span style={{ fontSize: 11, color: "var(--muted)" }}>{label}</span>
      <input
        dir="rtl"
        value={brouillon.phrases[k]}
        onChange={(e) => setPhrase(k, e.target.value)}
        onBlur={() => enregistrer(brouillon)}
        style={{ display: "block", width: "100%", padding: "4px 6px", border: "1px solid var(--border)", borderRadius: 6, fontSize: 14 }}
      />
    </label>
  );

  return (
    <details className="gp-card" style={{ padding: 12, marginTop: 12 }}>
      <summary style={{ cursor: "pointer", fontWeight: 700 }}>
        🔊 Annonce vocale à l&apos;atelier {r.actif ? `— active, chaque heure à :${String(r.minute).padStart(2, "0")}` : "— désactivée"}
      </summary>
      <div style={{ fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
        <label style={{ fontWeight: 600, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={brouillon.actif}
            onChange={(e) => {
              const b = { ...brouillon, actif: e.target.checked };
              setBrouillon(b);
              enregistrer(b);
            }}
            style={{ verticalAlign: "middle", marginRight: 4 }}
          />
          Annoncer chaque heure, sur l&apos;écran d&apos;atelier (TV)
        </label>{" "}
        les ouvrières dont le rendement de la dernière heure saisie est sous{" "}
        <input
          type="number"
          min={1}
          max={200}
          value={brouillon.seuil}
          onChange={(e) => setBrouillon({ ...brouillon, seuil: +e.target.value })}
          onBlur={() => enregistrer(brouillon)}
          style={{ width: 52, textAlign: "center", border: "1px solid var(--border)", borderRadius: 5 }}
        />{" "}
        %, à la minute{" "}
        <input
          type="number"
          min={0}
          max={59}
          value={brouillon.minute}
          onChange={(e) => setBrouillon({ ...brouillon, minute: +e.target.value })}
          onBlur={() => enregistrer(brouillon)}
          style={{ width: 48, textAlign: "center", border: "1px solid var(--border)", borderRadius: 5 }}
        />{" "}
        de chaque heure.
        <div style={{ marginTop: 6 }}>
          <label style={{ fontWeight: 600, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={brouillon.ia}
              onChange={(e) => {
                const b = { ...brouillon, ia: e.target.checked };
                setBrouillon(b);
                enregistrer(b);
              }}
              style={{ verticalAlign: "middle", marginRight: 4 }}
            />
            🤖 Analyse IA (Claude Opus 5.5)
          </label>{" "}
          — l&apos;IA lit la gamme de chaque chaîne et la production de l&apos;heure, puis rédige le point en tunisien
          (goulot, stock, qui aider) et annonce les noms sous le seuil. Sans réponse de l&apos;IA, les phrases
          ci-dessous sont lues. Chaque point est gardé dans l&apos;écran Alertes.
        </div>
        {champ("ouverture", "Phrase d'ouverture")}
        {champ("chaine", "Pour chaque chaîne — repères {chaine} et {heure}")}
        {champ("personne", "Pour chaque ouvrière — repères {nom} et {objectif}")}
        {champ("cloture", "Phrase de fin")}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
          <button className="btn sm" onClick={() => parler(texteTest(state, journeesDuJour, brouillon), brouillon.langue)}>
            ▶ Tester l&apos;annonce
          </button>
          <button
            className="btn sm"
            disabled={testIa === "…"}
            title="Fait un vrai appel à Claude (quelques centimes)"
            onClick={() => {
              setTestIa("…");
              void analyseIAHeure(journee.date, true)
                .then((res) => {
                  if (res.ok) {
                    setTestIa(res.analyse.resumeDirection || "Analyse reçue.");
                    parler(res.analyse.annonce, brouillon.langue);
                  } else setTestIa(`Échec : ${raisonEchec(res)}`);
                })
                .catch(() => setTestIa("Échec : serveur injoignable"));
            }}
          >
            🤖 Tester l&apos;analyse IA
          </button>
          <button
            className="btn sm"
            onClick={() => {
              const b = { ...brouillon, phrases: PHRASES_DEFAUT };
              setBrouillon(b);
              enregistrer(b);
            }}
          >
            Phrases par défaut
          </button>
          <span style={{ color: "var(--muted)" }}>
            Voix :{" "}
            {voix === undefined ? "…" : voix ? `${voix.name} (${voix.lang})` : "aucune voix arabe installée sur ce PC"}
          </span>
        </div>
        {testIa && testIa !== "…" && (
          <div style={{ marginTop: 6, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6, whiteSpace: "pre-wrap" }}>
            {testIa}
          </div>
        )}
        <div style={{ color: "var(--muted)", marginTop: 6 }}>
          Le son sort du PC où l&apos;écran TV est ouvert : cliquez une fois sur cet écran pour autoriser le son (le
          navigateur l&apos;exige). La voix est celle du navigateur ; elle prononce le tunisien de façon approximative,
          et les noms écrits en lettres latines peuvent être mal lus. Une heure n&apos;est annoncée qu&apos;une fois.
        </div>
      </div>
    </details>
  );
}
