"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { affecterAtelier, enregistrerReglages, majCapacite } from "@/lib/actions/plan-charge";
import type { ReglagesPlanCharge } from "@/lib/domain/plan-charge";

const dateFr = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "—");

/** Capacité journalière d'un façonnier, modifiable sur place (enregistrée à la sortie du champ). */
export function CapaciteAtelier({ faconnierId, valeur, defaut }: { faconnierId: number; valeur: number | null; defaut: number }) {
  const router = useRouter();
  const [v, setV] = useState(valeur == null ? "" : String(valeur));
  const [pending, start] = useTransition();
  const initial = valeur == null ? "" : String(valeur);
  return (
    <input
      type="number"
      min={0}
      inputMode="numeric"
      value={v}
      placeholder={String(defaut)}
      disabled={pending}
      title="Pièces par jour ouvré. Vide = valeur par défaut, 0 = jamais proposé"
      className="h-7 w-20 rounded-md border bg-background px-2 text-right text-xs tabular-nums"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v === initial) return;
        start(async () => {
          const r = await majCapacite(faconnierId, v);
          if (r.ok) {
            toast.success("Capacité enregistrée");
            router.refresh();
          } else {
            toast.error(r.error);
            setV(initial);
          }
        });
      }}
    />
  );
}

export type ChoixAtelier = { faconnierId: number; atelier: string; libreLe: string; capacite: number };

/** Une commande sans atelier : l'atelier proposé est présélectionné, le bureau
 * peut en choisir un autre, rien ne part sans clic sur « Affecter ». */
export function AffecterCommande({ commandeId, proposeId, choix }: { commandeId: number; proposeId: number | null; choix: ChoixAtelier[] }) {
  const router = useRouter();
  const [id, setId] = useState(proposeId != null ? String(proposeId) : "");
  const [pending, start] = useTransition();
  const [fait, setFait] = useState("");
  if (fait) return <span className="text-[11px] font-semibold text-success-foreground">Confiée à {fait}</span>;
  return (
    <div className="flex items-center justify-end gap-1.5">
      <select
        value={id}
        onChange={(e) => setId(e.target.value)}
        disabled={pending}
        className="h-7 max-w-[210px] rounded-md border bg-background px-1.5 text-xs"
      >
        <option value="">— choisir —</option>
        {choix.map((c) => (
          <option key={c.faconnierId} value={c.faconnierId}>
            {c.atelier} · libre {dateFr(c.libreLe)}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        variant="outline"
        disabled={!id || pending}
        onClick={() =>
          start(async () => {
            const r = await affecterAtelier(commandeId, Number(id));
            if (r.ok) {
              const nom = choix.find((c) => String(c.faconnierId) === id)?.atelier ?? "";
              setFait(nom);
              toast.success(`Commande confiée à ${nom}`);
              router.refresh();
            } else toast.error(r.error);
          })
        }
      >
        Affecter
      </Button>
    </div>
  );
}

/** Réglages du calcul, repliés par défaut. */
export function ReglagesPlan({ reglages }: { reglages: ReglagesPlanCharge }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    delaiSemaines: String(reglages.delaiSemaines),
    capaciteDefaut: String(reglages.capaciteDefaut),
    capaciteInterne: String(reglages.capaciteInterne),
    samedi: reglages.samedi,
    feries: reglages.feries.map(dateFr).join("\n"),
    joursSansAvancement: String(reglages.joursSansAvancement),
    joursTissuDormant: String(reglages.joursTissuDormant),
  });
  const champ = (cle: keyof typeof f, label: string, aide: string) => (
    <label className="flex flex-col gap-1 text-[11px]">
      <span className="font-semibold">{label}</span>
      <input
        type="number"
        min={1}
        value={String(f[cle])}
        onChange={(e) => setF({ ...f, [cle]: e.target.value })}
        className="h-8 w-28 rounded-md border bg-background px-2 text-right text-xs tabular-nums"
      />
      <span className="text-muted-foreground">{aide}</span>
    </label>
  );
  if (!ouvert)
    return (
      <Button size="sm" variant="outline" onClick={() => setOuvert(true)}>
        Réglages du calcul
      </Button>
    );
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 text-[13px] font-bold">Réglages du plan de charge</div>
      <div className="grid gap-4 sm:grid-cols-3">
        {champ("delaiSemaines", "Délai après tissu (semaines)", "Nouvelle date = arrivée réelle du tissu + ce délai")}
        {champ("capaciteDefaut", "Capacité façonnier (pcs/jour)", "Quand la fiche du façonnier n'en a pas")}
        {champ("capaciteInterne", "Capacité DBS (pcs/jour)", "Toutes chaînes internes ensemble")}
        {champ("joursSansAvancement", "Alerte avancement (jours)", "Commande lancée sans aucune saisie depuis…")}
        {champ("joursTissuDormant", "Alerte tissu dormant (jours)", "Tissu chez un façonnier sans commande depuis…")}
        <label className="flex items-center gap-2 self-start pt-5 text-[11px] font-semibold">
          <input type="checkbox" checked={f.samedi} onChange={(e) => setF({ ...f, samedi: e.target.checked })} />
          Samedi travaillé
        </label>
      </div>
      <label className="mt-4 flex flex-col gap-1 text-[11px]">
        <span className="font-semibold">Jours fériés (JJ/MM/AAAA, un par ligne)</span>
        <textarea
          rows={5}
          value={f.feries}
          onChange={(e) => setF({ ...f, feries: e.target.value })}
          className="w-64 rounded-md border bg-background px-2 py-1 font-mono text-xs"
        />
        <span className="text-muted-foreground">Ajoutez les fêtes religieuses (Aïd…) dont la date change chaque année.</span>
      </label>
      <div className="mt-4 flex gap-2">
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await enregistrerReglages(f);
              if (r.ok) {
                toast.success("Réglages enregistrés");
                setOuvert(false);
                router.refresh();
              } else toast.error(r.error);
            })
          }
        >
          Enregistrer
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOuvert(false)}>
          Fermer
        </Button>
      </div>
    </div>
  );
}
