"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { activerRapport, genererRapportMaintenant } from "@/lib/actions/rapport-ia";
import type { RapportHebdo } from "@/lib/services/rapport-ia";

const RAISONS: Record<string, string> = {
  inactif: "rapport désactivé",
  cle_absente: "clé ANTHROPIC_API_KEY absente sur le serveur",
  refus: "l'IA a refusé de répondre",
  erreur: "erreur de l'IA",
  en_cours: "un rapport est déjà en préparation, réessayez dans une minute",
};

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const finSemaine = (lundi: string) => {
  const [a, m, j] = lundi.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j + 6));
  return d.toISOString().slice(0, 10);
};

const tonPriorite = { haute: "#b42318", moyenne: "#b45309", basse: "#475467" } as const;

/** Rapport hebdomadaire d'amélioration de PilotPro (écran Alertes). */
export function RapportHebdoPanel({ rapports, actif, admin }: { rapports: RapportHebdo[]; actif: boolean; admin: boolean }) {
  const router = useRouter();
  const tries = [...rapports].sort((a, b) => b.semaine.localeCompare(a.semaine));
  const [choix, setChoix] = useState(tries[0]?.semaine ?? "");
  const [message, setMessage] = useState("");
  const [enCours, demarrer] = useTransition();
  const r = tries.find((x) => x.semaine === choix) ?? tries[0];

  const generer = (semaine: "precedente" | "en_cours") =>
    demarrer(async () => {
      setMessage("Analyse en cours par Claude Opus 5.5… (une à deux minutes)");
      const res = await genererRapportMaintenant(semaine);
      if (res.ok) {
        setChoix(res.rapport.semaine);
        setMessage("");
        router.refresh();
      } else setMessage(`Échec : ${RAISONS[res.raison] ?? res.raison}${res.detail ? ` (${res.detail})` : ""}`);
    });

  return (
    <div className="px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        <span>
          Une fois activé, chaque lundi, Claude Opus 5.5 lit l&apos;usage de la semaine écoulée de tous les modules, par rôle (jamais
          par personne), et propose des améliorations. Rien n&apos;est changé automatiquement.
        </span>
        {tries.length > 1 && (
          <select value={r?.semaine} onChange={(e) => setChoix(e.target.value)} className="rounded border px-1 py-0.5">
            {tries.map((x) => (
              <option key={x.semaine} value={x.semaine}>
                Semaine du {frDate(x.semaine)}
              </option>
            ))}
          </select>
        )}
      </div>

      {admin && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            disabled={enCours}
            onClick={() => generer("precedente")}
            className="rounded-md border px-2.5 py-1 text-[12px] font-medium hover:bg-muted disabled:opacity-50"
          >
            Générer maintenant (semaine écoulée)
          </button>
          <button
            disabled={enCours}
            onClick={() => generer("en_cours")}
            className="rounded-md border px-2.5 py-1 text-[12px] font-medium hover:bg-muted disabled:opacity-50"
          >
            Semaine en cours
          </button>
          <label className="text-[12px]">
            <input
              type="checkbox"
              defaultChecked={actif}
              onChange={(e) => void activerRapport(e.target.checked).then(() => router.refresh())}
              className="mr-1 align-middle"
            />
            Rapport automatique du lundi
          </label>
          {message && <span className="text-[12px] text-muted-foreground">{message}</span>}
        </div>
      )}

      {!r ? (
        <div className="mt-3 text-muted-foreground">
          Aucun rapport pour l&apos;instant. Cochez « Rapport automatique du lundi » (il faut la variable
          ANTHROPIC_API_KEY sur Railway), ou générez-en un maintenant.
        </div>
      ) : (
        <div className="mt-3">
          <div className="text-[12px] text-muted-foreground">
            Semaine du {frDate(r.semaine)} au {frDate(finSemaine(r.semaine))} · {r.evenements} actions lues · rédigé le{" "}
            {new Date(r.le).toLocaleString("fr-FR", { timeZone: "Africa/Tunis", dateStyle: "short", timeStyle: "short" })}
          </div>
          {r.synthese && <p className="mt-2 whitespace-pre-wrap">{r.synthese}</p>}
          <ol className="mt-2 space-y-2">
            {r.ameliorations.map((a, i) => (
              <li key={i} className="rounded-md border px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <b>
                    {i + 1}. {a.module}
                  </b>
                  <span style={{ color: tonPriorite[a.priorite] ?? "#475467" }} className="text-[11px] font-semibold uppercase">
                    priorité {a.priorite}
                  </span>
                  <span className="text-[11px] text-muted-foreground">effort {a.effort}</span>
                </div>
                <div className="mt-1 text-muted-foreground">{a.constat}</div>
                <div className="mt-1">
                  <b>Proposition :</b> {a.proposition}
                </div>
                {a.gain && (
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    <b>Gain :</b> {a.gain}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {r.aMesurer.length > 0 && (
            <div className="mt-2 text-[12px] text-muted-foreground">
              <b>À mesurer en plus :</b> {r.aMesurer.join(" · ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
