// Ancienne adresse de PilotRH → PilotPro.
//
// À déployer À LA PLACE de PilotRH, sur le même service Railway (donc la même
// adresse) : les cartes QR déjà distribuées pointent vers <ancienne-adresse>/moi?t=…
// Elles continuent de fonctionner : la salariée arrive dans l'espace unique de
// PilotPro, avec le même code personnel.
//
// Variable obligatoire : PILOTPRO_URL (ex. https://pilotpro-production.up.railway.app)
import { createServer } from "node:http";

const CIBLE = (process.env.PILOTPRO_URL || "").replace(/\/+$/, "");
const PORT = Number(process.env.PORT || 8000);
if (!/^https?:\/\//.test(CIBLE)) {
  console.error("PILOTPRO_URL manquante ou invalide (ex. https://pilotpro.up.railway.app)");
  process.exit(1);
}

// Les téléphones qui avaient installé l'ancien espace gardent un « service
// worker » : on lui en substitue un qui se désinstalle et vide son cache, pour
// que l'ouverture suivante passe par la redirection.
const SW_ADIEU = `self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.map(c=>caches.delete(c))))
  .then(()=>self.registration.unregister()).then(()=>self.clients.matchAll()).then(cs=>cs.forEach(c=>c.navigate(c.url)))));`;

createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const p = u.pathname;
  const vers = (chemin, code = 302) => {
    res.writeHead(code, { Location: CIBLE + chemin + u.search, "Cache-Control": "no-store" });
    res.end();
  };
  if (p === "/sw.js" || p === "/assets/sw.js") {
    res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store", "Service-Worker-Allowed": "/" });
    return res.end(SW_ADIEU);
  }
  if (p === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, redirection: CIBLE }));
  }
  if (p === "/moi" || p === "/moi.html") return vers("/moi");
  // espace salarié et application Android : mêmes appels, désormais sous /rh/api
  if (p === "/api/me" || p.startsWith("/api/me/")) return vers("/rh/api" + p.slice(4), 307);
  // l'agent d'usine doit être réinstallé depuis PilotPro (nouvelle adresse et
  // nouvelle clé) : on le lui dit clairement plutôt que de perdre les pointages
  if (["/api/punches", "/api/import-mdb", "/api/agent/rapport"].includes(p)) {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "PilotRH a été fusionné dans PilotPro : téléchargez le nouveau kit de l'agent dans PilotPro → RH → Sécurité & accès → Pointeuse." }));
  }
  return vers("/rh");
}).listen(PORT, () => console.log(`Redirection de l'ancien PilotRH vers ${CIBLE} (port ${PORT})`));
