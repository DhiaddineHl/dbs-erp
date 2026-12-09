"use client";

import { useEffect, useRef } from "react";

/* Les écrans RH tournent dans un cadre (iframe) qui occupe toute la zone de
 * travail de PilotPro : ils gardent leur propre menu d'écrans (Présences,
 * Rapports & paie, Personnel…), et le menu de PilotPro reste à gauche. */
export function CadreRh({ vue }: { vue: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    // l'adresse suit l'écran RH ouvert : un lien copié ramène au même écran
    const f = ref.current;
    if (!f) return;
    const suivre = () => {
      try {
        const h = f.contentWindow?.location.hash ?? "";
        const v = h.replace("#/", "");
        if (v && /^[a-z]{3,20}$/.test(v)) window.history.replaceState(null, "", `/rh?v=${v}`);
      } catch {
        /* même origine : ne devrait pas arriver */
      }
    };
    const brancher = () => f.contentWindow?.addEventListener("hashchange", suivre);
    f.addEventListener("load", brancher);
    return () => f.removeEventListener("load", brancher);
  }, []);
  return (
    <div className="-mx-4 -my-4 h-[calc(100vh-60px)] lg:-mx-7 lg:-my-6" style={{ minHeight: 480 }}>
      <iframe
        ref={ref}
        src={`/rh-app/index.html#/${vue}`}
        title="Ressources humaines"
        className="h-full w-full border-0"
        style={{ display: "block", background: "#faf8f3" }}
      />
    </div>
  );
}
