import type { NextConfig } from "next";

/* Version installable sur ordinateur (desktop/) : serveur autonome, sans
 * optimiseur d'images natif (binaire propre à chaque système). */
const BUREAU = process.env.PILOTPRO_BUREAU === "1";

const nextConfig: NextConfig = {
  ...(BUREAU ? { output: "standalone" as const, images: { unoptimized: true } } : {}),
  // xlsx (SheetJS) is a CommonJS lib used only in server actions — keep it out
  // of the bundler so it loads at runtime on the server.
  serverExternalPackages: ["xlsx", "pdfkit", "pdfjs-dist"],

  // Dossiers techniques (ZIP Lectra, PDF illustrés) : jusqu'à 40 Mo. Le proxy
  // tronque par défaut les corps au-delà de 10 Mo.
  experimental: { proxyClientMaxBodySize: "45mb" },

  /* Espace salarié (ex-PilotRH) : /moi est une page autonome, la même que celle
   * que les ouvrières connaissent, servie depuis public/rh-pub. */
  async rewrites() {
    return [
      { source: "/moi", destination: "/rh-pub/moi.html" },
      // application Android de l'espace salarié : mêmes chemins qu'avec PilotRH
      { source: "/api/me", destination: "/rh/api/me" },
      { source: "/api/me/:chemin*", destination: "/rh/api/me/:chemin*" },
    ];
  },

  async headers() {
    return [
      // le service worker de l'espace salarié est déposé sous /rh-pub/ mais
      // contrôle /moi : il faut l'y autoriser explicitement
      { source: "/rh-pub/sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/moi" }, { key: "Cache-Control", value: "no-cache" }] },
      { source: "/rh-pub/moi.html", headers: [{ key: "Cache-Control", value: "no-store" }] },
      { source: "/rh-app/:fichier*", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },

  /* Adresses d'écrans supprimés depuis longtemps, encore citées par d'anciens
   * liens : elles mènent à l'écran qui fait désormais le travail. (Les écrans
   * retirés récemment ont leur propre page de redirection, comme /br.) */
  async redirects() {
    return [
      { source: "/tissus", destination: "/magtissu", permanent: false },
      { source: "/fournitures", destination: "/magfour", permanent: false },
      { source: "/be", destination: "/dt", permanent: false },
    ];
  },
};

export default nextConfig;
