import { lirePdf, type PagePdf } from "./extraction/pdf";
import { lireXlsx } from "./extraction/xlsx";
import { analyserCentric, estCentric } from "./analyseurs/centric";
import { analyserAmi, estAmi } from "./analyseurs/ami";
import { analyserGerardDarel, estGerardDarel } from "./analyseurs/gerard-darel";
import { analyserParIa } from "./analyseurs/ia";
import { toutesAlertes } from "./alertes";
import type { DossierExtrait } from "./modele";

/* Point d'entrée : un fichier déposé → un DossierExtrait.
 *
 * 1. nature du fichier par ses premiers octets (jamais par l'extension) :
 *    PDF, classeur Excel (zip contenant xl/), archive zip (Lectra) ;
 *  2. format par SIGNATURE (textes caractéristiques des premières pages) ;
 *  3. l'analyseur du format ; l'IA seulement si aucune signature ne répond. */

export type Nature = "pdf" | "xlsx" | "zip" | "inconnu";

export type FichierSource = { nom: string; data: Uint8Array };

const ANALYSEURS: { nom: string; reconnait: (p: PagePdf[]) => boolean; analyse: (p: PagePdf[]) => DossierExtrait }[] = [
  { nom: "centric", reconnait: estCentric, analyse: analyserCentric },
  { nom: "ami", reconnait: estAmi, analyse: analyserAmi },
  { nom: "gerard-darel", reconnait: estGerardDarel, analyse: analyserGerardDarel },
];

export async function nature(data: Uint8Array): Promise<Nature> {
  if (data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46) return "pdf";
  if (data[0] === 0x50 && data[1] === 0x4b) {
    const JSZip = (await import("jszip")).default;
    try {
      const z = await JSZip.loadAsync(data);
      return z.file("[Content_Types].xml") && Object.keys(z.files).some((n) => n.startsWith("xl/")) ? "xlsx" : "zip";
    } catch {
      return "inconnu";
    }
  }
  return "inconnu";
}

async function depuisPages(pages: PagePdf[]): Promise<DossierExtrait> {
  const a = ANALYSEURS.find((x) => x.reconnait(pages));
  return a ? a.analyse(pages) : analyserParIa(pages);
}

/** Rôle d'un fichier d'archive Lectra / dossier joint. */
export function roleFichier(nom: string): string {
  const n = nom.toLowerCase();
  if (/\.(mdl|pce|ctl|mod|rul|dxf)$/.test(n)) return "patron";
  if (/\.plx\.(pdf|jpg|png)$/.test(n) || /placement/.test(n)) return "placement";
  if (/variante/.test(n)) return "variante";
  if (/\.pdf$/.test(n)) return "document";
  if (/\.(jpg|jpeg|png)$/.test(n)) return "image";
  return "autre";
}

export type ResultatImport = {
  dossier: DossierExtrait;
  nature: Nature;
  /** Fichiers à joindre au modèle (l'original, et pour un zip chaque fichier). */
  pieces: { nom: string; role: string; data: Uint8Array }[];
};

export async function analyserFichier(f: FichierSource): Promise<ResultatImport> {
  const nat = await nature(f.data);
  let dossier: DossierExtrait;
  const pieces: ResultatImport["pieces"] = [{ nom: f.nom, role: "source", data: f.data }];
  if (nat === "pdf") dossier = await depuisPages(await lirePdf(f.data));
  else if (nat === "xlsx") dossier = await depuisPages(await lireXlsx(f.data));
  else if (nat === "zip") {
    const JSZip = (await import("jszip")).default;
    const z = await JSZip.loadAsync(f.data);
    const contenus: { nom: string; data: Uint8Array }[] = [];
    for (const e of Object.values(z.files)) {
      if (e.dir || /(^|\/)(__MACOSX|\.)/.test(e.name)) continue;
      contenus.push({ nom: e.name.split("/").pop()!, data: await e.async("uint8array") });
    }
    // le dossier technique est le PDF (ou classeur) qu'un analyseur reconnaît
    let trouve: DossierExtrait | null = null;
    const candidats = contenus.filter((c) => /\.(pdf|xlsx)$/i.test(c.nom) && roleFichier(c.nom) === "document").sort((a, b) => b.data.length - a.data.length);
    for (const c of candidats) {
      const nc = await nature(c.data);
      const pages = nc === "pdf" ? await lirePdf(c.data) : nc === "xlsx" ? await lireXlsx(c.data) : [];
      const a = ANALYSEURS.find((x) => x.reconnait(pages));
      if (a) {
        trouve = a.analyse(pages);
        trouve.alertes.push({ niveau: "info", code: "archive", onglet: "general", message: `Archive Lectra : dossier technique lu dans « ${c.nom} ».` });
        break;
      }
    }
    dossier = trouve ?? (await analyserParIa([]));
    dossier.fichiers = contenus.map((c) => ({ nom: c.nom, role: roleFichier(c.nom), taille: c.data.length }));
    pieces.push(...contenus.map((c) => ({ nom: c.nom, role: roleFichier(c.nom), data: c.data })));
  } else {
    dossier = await analyserParIa([]);
    dossier.alertes = [{ niveau: "bloquant", code: "fichier_illisible", onglet: "general", message: "Fichier non reconnu : seuls les PDF, classeurs Excel (.xlsx) et archives ZIP sont acceptés." }];
  }
  dossier.alertes = toutesAlertes(dossier);
  return { dossier, nature: nat, pieces };
}
