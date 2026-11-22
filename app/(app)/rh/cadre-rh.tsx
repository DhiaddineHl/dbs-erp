"use client";

import { useEffect, useRef, useState } from "react";
import { annoncerVuesRh } from "@/components/layout/rh-vues";

/* Les écrans RH tournent dans un cadre (iframe) qui occupe toute la zone de
 * travail de PilotPro. Intégrés, ils n'affichent PAS leur propre menu : leurs
 * écrans (Présences, Rapports & paie, Personnel…) sont des sous-liens de
 * l'entrée « RH » du menu de PilotPro, qui mènent à /rh?v=<écran>.
 *
 * Le cadre n'est chargé qu'une fois : changer d'écran ne fait que changer
 * l'ancre (#/<écran>) de l'application RH, qui se redessine sans recharger
 * ses données. Dans l'autre sens, un lien interne à l'application RH (la
 * cloche, « voir l'employée »…) met à jour l'adresse, donc le menu. */
const VUE = /^[a-z]{3,20}$/;

export function CadreRh({ vue }: { vue: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  // adresse figée au premier rendu : la recharger relancerait tout le module
  const [src] = useState(() => `/rh-app/index.html#/${vue}`);

  // menu de PilotPro → écran RH
  useEffect(() => {
    const w = ref.current?.contentWindow;
    if (!w) return;
    try {
      // pas avant que l'application soit chargée (about:blank) : `src` porte déjà l'écran
      if (w.location.pathname.startsWith("/rh-app/") && w.location.hash !== `#/${vue}`) w.location.hash = `#/${vue}`;
    } catch {
      /* même origine : ne devrait pas arriver */
    }
  }, [vue]);

  // écran RH → adresse (et sous-lien actif) de PilotPro
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    const suivre = () => {
      try {
        const v = (f.contentWindow?.location.hash ?? "").replace("#/", "");
        if (VUE.test(v) && new URLSearchParams(window.location.search).get("v") !== v)
          window.history.replaceState(null, "", `/rh?v=${v}`);
      } catch {
        /* même origine : ne devrait pas arriver */
      }
    };
    const brancher = () => {
      const w = f.contentWindow;
      if (!w) return;
      w.addEventListener("hashchange", suivre);
      // un sous-lien cliqué pendant le chargement : on rattrape l'écran demandé
      const voulu = new URLSearchParams(window.location.search).get("v");
      if (voulu && VUE.test(voulu) && w.location.hash !== `#/${voulu}`) w.location.hash = `#/${voulu}`;
    };
    f.addEventListener("load", brancher);
    return () => f.removeEventListener("load", brancher);
  }, []);

  // l'application RH annonce les écrans ouverts au compte (niveau RH)
  useEffect(() => {
    const recevoir = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== ref.current?.contentWindow) return;
      const d = e.data as { type?: string; vues?: unknown };
      if (d?.type === "rh-vues" && Array.isArray(d.vues)) annoncerVuesRh(d.vues.filter((v): v is string => typeof v === "string"));
    };
    window.addEventListener("message", recevoir);
    return () => window.removeEventListener("message", recevoir);
  }, []);

  return (
    <div className="-mx-4 -my-4 h-[calc(100vh-60px)] lg:-mx-7 lg:-my-6" style={{ minHeight: 480 }}>
      <iframe
        ref={ref}
        src={src}
        title="Ressources humaines"
        className="h-full w-full border-0"
        style={{ display: "block", background: "#faf8f3" }}
      />
    </div>
  );
}
