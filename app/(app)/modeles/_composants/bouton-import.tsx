"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/* « Importer dossier technique » : PDF, classeur Excel ou archive ZIP Lectra.
 * Le fichier part à l'analyse ; on arrive ensuite sur la prévisualisation,
 * où rien n'est enregistré dans le magasin ni le QC avant validation. */
export function BoutonImport({ cle, label, variante = "default" }: { cle?: string; label?: string; variante?: "default" | "outline" }) {
  const ref = useRef<HTMLInputElement>(null);
  const [encours, setEncours] = useState(false);
  const router = useRouter();

  async function envoyer(f: File) {
    setEncours(true);
    const t = toast.loading(`Analyse de « ${f.name} »…`);
    try {
      const fd = new FormData();
      fd.append("fichier", f);
      if (cle) fd.append("cle", cle);
      if (label) fd.append("label", label);
      const r = await fetch("/api/dossier-technique", { method: "POST", body: fd });
      const j = (await r.json().catch(() => ({ ok: false, error: `Erreur ${r.status}` }))) as { ok: boolean; id?: number; cle?: string; error?: string };
      if (!j.ok || !j.id || !j.cle) throw new Error(j.error ?? "Erreur");
      toast.success("Dossier analysé — vérifiez puis validez chaque onglet", { id: t });
      router.push(`/modeles/${encodeURIComponent(j.cle)}/import/${j.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur", { id: t });
    } finally {
      setEncours(false);
      if (ref.current) ref.current.value = "";
    }
  }

  return (
    <>
      <input
        ref={ref}
        type="file"
        accept=".pdf,.xlsx,.zip,application/pdf,application/zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void envoyer(f);
        }}
      />
      <Button size="sm" variant={variante} disabled={encours} onClick={() => ref.current?.click()}>
        {encours ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
        Importer dossier technique
      </Button>
    </>
  );
}
