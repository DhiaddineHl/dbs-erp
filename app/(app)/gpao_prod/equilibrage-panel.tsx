"use client";

import { useMemo } from "react";
import { type GpaoState, type Journee, dayOuvrieres } from "./store";
import { equilibrage } from "@/lib/domain/equilibrage";
import {
  analyseDesequilibre,
  ECART_POSTE_DEFAUT,
  lignesEquilibrage,
  SEUIL_EQUILIBRAGE_DEFAUT,
} from "@/lib/domain/alertes-gpao";

/* Panneau Équilibrage (points 1+2+3) sur une journée : goulot, indice
 * d'équilibrage, débits par poste (barres), et suggestions de rééquilibrage.
 * Tout est dérivé de la saisie du jour (poste + SAM + pièces par ouvrière).
 * Les postes trop loin de la moyenne et un indice trop bas déclenchent une
 * alerte — la même que l'écran Alertes, avec les mêmes seuils réglables. */
export function EquilibragePanel({
  state,
  journee: j,
  onReglages,
}: {
  state: GpaoState;
  journee: Journee;
  onReglages?: (r: { ecartPoste?: number; seuilEquilibrage?: number }) => void;
}) {
  const ecartPoste = state.reglages.ecartPoste ?? ECART_POSTE_DEFAUT;
  const seuilEq = state.reglages.seuilEquilibrage ?? SEUIL_EQUILIBRAGE_DEFAUT;
  const eq = useMemo(() => equilibrage(lignesEquilibrage(j, dayOuvrieres(state, j))), [state, j]);
  const des = useMemo(() => analyseDesequilibre(eq, ecartPoste, seuilEq), [eq, ecartPoste, seuilEq]);
  const horsMoyenne = new Map<string, number>(
    [...(des?.sousMoyenne ?? []), ...(des?.surMoyenne ?? [])].map((p) => [p.poste, p.ecartPct]),
  );

  if (!eq.goulot) {
    return (
      <div className="gp-card" style={{ padding: 12, marginTop: 12 }}>
        <b>⚖️ Équilibrage</b>
        <div style={{ fontSize: 12, color: "#8fa3c8", marginTop: 4 }}>
          Pas encore assez de production saisie pour analyser l&apos;équilibrage de la chaîne.
        </div>
      </div>
    );
  }

  const debitMax = Math.max(...eq.postes.map((p) => p.debit));
  const tauxTone = eq.tauxEquilibrage == null ? "#8fa3c8" : eq.tauxEquilibrage >= 85 ? "#067647" : eq.tauxEquilibrage >= seuilEq ? "#b45309" : "#b42318";

  return (
    <div className="gp-card" style={{ padding: 12, marginTop: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16, marginBottom: 10 }}>
        <b style={{ fontSize: 15 }}>⚖️ Équilibrage de chaîne</b>
        <span style={{ fontSize: 13 }}>
          Goulot : <b style={{ color: "#b42318" }}>{eq.goulot.poste}</b> ({eq.debitChaine}/h)
        </span>
        <span style={{ fontSize: 13 }}>
          Débit de chaîne : <b>{eq.debitChaine} pièces/h</b>
        </span>
        <span style={{ fontSize: 13 }}>
          Indice d&apos;équilibrage : <b style={{ color: tauxTone }}>{eq.tauxEquilibrage ?? "—"}%</b>
        </span>
      </div>

      {/* Alerte : postes trop loin de la moyenne, indice trop bas. */}
      {des?.alerte && (
        <div
          style={{
            background: "#fff7ed",
            border: "1px solid #fdba74",
            color: "#9a3412",
            borderRadius: 8,
            padding: "8px 10px",
            marginBottom: 10,
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          <b>⚠ Chaîne déséquilibrée</b> (moyenne des postes : {des.moyenne}/h)
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {des.sousMoyenne.map((p) => (
              <li key={`s-${p.poste}`}>
                <b>{p.poste}</b> à {p.debit}/h, {p.ecartPct} % sous la moyenne : ce poste freine la chaîne ({p.noms.join(", ")}).
              </li>
            ))}
            {des.surMoyenne.map((p) => (
              <li key={`h-${p.poste}`}>
                <b>{p.poste}</b> à {p.debit}/h, +{p.ecartPct} % au-dessus de la moyenne : ce poste attend du travail.
              </li>
            ))}
            {des.tauxBas && (
              <li>
                Indice d&apos;équilibrage {des.tauxEquilibrage} %, sous le minimum de {seuilEq} %.
              </li>
            )}
          </ul>
        </div>
      )}

      {/* Barres de débit par poste : le goulot en rouge. */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {eq.postes.map((p) => {
          const w = debitMax > 0 ? Math.max(4, (p.debit / debitMax) * 100) : 0;
          const couleur = p.goulot ? "#e11d48" : p.ecartGoulotPct != null && p.ecartGoulotPct >= 30 ? "#0ea5e9" : "#64748b";
          return (
            <div key={p.poste} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <div style={{ width: 160, textAlign: "right", fontWeight: p.goulot ? 800 : 500 }}>
                {p.goulot ? "🔴 " : horsMoyenne.has(p.poste) ? "⚠ " : ""}
                {p.poste}
                {p.effectif > 1 ? ` ×${p.effectif}` : ""}
              </div>
              <div style={{ flex: 1, background: "#eef2f7", borderRadius: 6, height: 18, position: "relative" }}>
                <div style={{ position: "absolute", inset: 0, width: `${w}%`, background: couleur, borderRadius: 6 }} />
              </div>
              <div style={{ width: 120, fontWeight: 700, whiteSpace: "nowrap" }}>
                {p.debit}/h
                {p.ecartGoulotPct != null && p.ecartGoulotPct !== 0 && (
                  <span style={{ color: p.ecartGoulotPct > 0 ? "#067647" : "#b42318", fontWeight: 500 }}>
                    {" "}
                    ({p.ecartGoulotPct > 0 ? "+" : ""}
                    {p.ecartGoulotPct}%)
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Suggestions de rééquilibrage. */}
      {eq.suggestions.length > 0 && (
        <div style={{ marginTop: 10, borderTop: "1px solid #e5e7eb", paddingTop: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "#8fa3c8", marginBottom: 4 }}>
            💡 Pistes de rééquilibrage
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.5 }}>
            {eq.suggestions.map((s, i) => (
              <li key={i}>{s.message}</li>
            ))}
          </ul>
          <div style={{ fontSize: 11, color: "#8fa3c8", marginTop: 4 }}>
            Aide à la décision — le chef de chaîne garde la main (polyvalence, machines…).
          </div>
        </div>
      )}
      {/* Seuils de l'alerte, communs à tous les postes et à l'écran Alertes. */}
      {onReglages && (
        <div style={{ marginTop: 10, fontSize: 11.5, color: "#64748b" }}>
          ⚙ Alerte si un poste s&apos;écarte de plus de{" "}
          <input
            type="number"
            min={5}
            max={200}
            defaultValue={ecartPoste}
            onBlur={(e) => onReglages({ ecartPoste: +e.target.value })}
            title="Écart toléré entre le débit d'un poste et la moyenne des postes"
            style={inputStyle}
          />{" "}
          % de la moyenne des postes, ou si l&apos;indice d&apos;équilibrage passe sous{" "}
          <input
            type="number"
            min={10}
            max={100}
            defaultValue={seuilEq}
            onBlur={(e) => onReglages({ seuilEquilibrage: +e.target.value })}
            title="Indice d'équilibrage minimum de la chaîne"
            style={inputStyle}
          />{" "}
          % — réglage commun à toutes les chaînes.
        </div>
      )}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: 48,
  padding: "1px 4px",
  border: "1px solid var(--border)",
  borderRadius: 5,
  textAlign: "center",
  fontWeight: 700,
  fontSize: 11,
};
