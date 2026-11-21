import { utilisateurAvecModule, userRole } from "@/lib/auth/server";
import { getRoleModules } from "@/lib/services/permissions";
import { importer, TAILLE_MAX_DT } from "@/lib/services/dossier-technique";
import { droitsDt } from "@/lib/dossier-technique/droits";
import { journaliser } from "@/lib/services/activite";

/* Dépôt d'un dossier technique (PDF, .xlsx ou .zip). En route plutôt qu'en
 * action serveur : un dossier Lectra pèse plusieurs Mo, au-delà de la limite
 * des actions. L'analyse est faite ici ; rien n'est écrit ailleurs que dans
 * les tables de l'import tant que personne n'a validé. */
export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: Request) {
  const user = await utilisateurAvecModule("modeles");
  if (!user) return Response.json({ ok: false, error: "Accès refusé : « Fiches modèles » n'est pas ouvert à votre rôle." }, { status: 403 });
  const role = userRole(user);
  if (!droitsDt(role, await getRoleModules(role)).importer) return Response.json({ ok: false, error: "Import réservé au magasin fournitures, au contrôle qualité et à la direction technique" }, { status: 403 });
  try {
    const form = await req.formData();
    const f = form.get("fichier");
    if (!(f instanceof File)) return Response.json({ ok: false, error: "Aucun fichier" }, { status: 400 });
    if (f.size > TAILLE_MAX_DT) return Response.json({ ok: false, error: "Fichier trop volumineux (40 Mo maximum)" }, { status: 413 });
    const cle = String(form.get("cle") ?? "").trim();
    const label = String(form.get("label") ?? "").trim();
    const r = await importer(f.name, Buffer.from(await f.arrayBuffer()), { id: user.id, name: user.name, role }, cle ? { cle, label: label || cle } : undefined);
    await journaliser("creation", `Dossier technique ${r.cle}`, `Import de « ${f.name} »`);
    return Response.json({ ok: true, id: r.id, cle: r.cle });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Erreur d'analyse" }, { status: 500 });
  }
}
