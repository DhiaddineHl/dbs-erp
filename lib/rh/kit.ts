import "server-only";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { horodatage } from "./outils";

/* Kit de l'agent d'usine : le petit programme qui, sur un PC de l'atelier,
 * lit la pointeuse et envoie les badgeages à PilotPro. Le ZIP contient un
 * config.ini DÉJÀ rempli (adresse du module RH de PilotPro + clé) : rien à
 * éditer à la main sur le PC. */

export async function kitAgent(urlRh: string, cle: string): Promise<Buffer> {
  const dossier = path.join(process.cwd(), "rh-agent");
  const h = horodatage();
  const cfg = [
    "; PilotPro RH - configuration de l'agent de la pointeuse",
    `; Fichier genere par PilotPro le ${h.slice(8, 10)}/${h.slice(5, 7)}/${h.slice(0, 4)}. Ne le diffusez pas : il contient la cle`,
    "; qui autorise l'envoi de pointages vers votre application.",
    "",
    "[pilotrh]",
    `url = ${urlRh}`,
    `cle = ${cle}`,
    "",
    "[pointeuse]",
    "; methode = pointeuse : lecture directe par le reseau (recommande)",
    "; methode = fichier   : envoi du fichier attBackup.mdb du logiciel ZKTeco",
    "methode = pointeuse",
    "; Laissez ces lignes vides : l'adresse de la pointeuse se regle dans PilotPro",
    "; (RH -> Securite & acces -> Pointeuse). Ne les remplissez que pour forcer une valeur.",
    "ip =",
    "port =",
    "motdepasse =",
    "intervalle_min =",
    "fichier_mdb = C:\\ZKTeco\\attBackup.mdb",
    "",
  ].join("\r\n");
  const zip = new JSZip();
  for (const nom of readdirSync(dossier).sort()) {
    const chemin = path.join(dossier, nom);
    if (!statSync(chemin).isFile()) continue;
    if (nom === "config.ini" || nom === "config.exemple.ini" || nom.endsWith(".pyc") || nom.endsWith(".json") || nom.startsWith("journal") || nom.startsWith("diagnostic")) continue;
    zip.file(`PilotRH_Agent/${nom}`, readFileSync(chemin));
  }
  zip.file("PilotRH_Agent/config.ini", Buffer.from(cfg.replace(/[^\x00-\x7f]/g, "?"), "ascii"));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
