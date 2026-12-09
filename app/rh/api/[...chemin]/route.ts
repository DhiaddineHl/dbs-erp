import { traiter } from "@/lib/rh/api";

/* API du module RH (ex-PilotRH) : /rh/api/…
 *
 * Hors du proxy d'authentification (voir proxy.ts) parce que deux de ses
 * clients n'ont pas de session PilotPro : l'espace salarié (jeton de la carte
 * QR + code) et l'agent d'usine (clé du kit). Chaque requête est contrôlée
 * dans lib/rh/api.ts — la session PilotPro pour tout le reste. */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

type P = { params: Promise<{ chemin: string[] }> };

export async function GET(req: Request, { params }: P) {
  return traiter(req, (await params).chemin);
}

export async function POST(req: Request, { params }: P) {
  return traiter(req, (await params).chemin);
}
