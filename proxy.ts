import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * Optimistic auth gate (Next.js 16 `proxy`, formerly `middleware`).
 * Cheap cookie presence check only — real session verification happens in the
 * (app) layout via `requireUser()`. Redirects anonymous traffic to /login.
 */
export function proxy(request: NextRequest) {
  const sessionCookie = getSessionCookie(request);
  if (!sessionCookie) {
    const url = new URL("/login", request.url);
    // Retour à la page demandée après connexion (ex. QR de saisie du magasin).
    const { pathname, search } = request.nextUrl;
    if (pathname !== "/") url.searchParams.set("suite", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  /* Tout est protégé sauf : la page de connexion, l'API d'authentification, les
   * fichiers statiques — et `/portail`, le portail de rendement des ouvrières.
   *
   * Ce dernier est public par nécessité : on y arrive en scannant un QR depuis
   * un téléphone personnel, sans compte. Son contrôle d'accès est la clé
   * opaque de l'URL, vérifiée dans la page elle-même.
   *
   * Les portails des clients (/portail/c/…) et des sous-traitants
   * (/portail/s/…) aussi, pour la même raison (clé + PIN, voir
   * lib/services/portail-acces.ts). « portail/ » et non « portail » : la page
   * interne /portails (gestion des accès) reste, elle, derrière la connexion.
   *
   * Le manifeste aussi : le navigateur le télécharge SANS cookie, et une
   * redirection vers /login empêcherait d'installer l'application.
   *
   * Module RH (ex-PilotRH) : l'espace salarié `/moi` et ses fichiers
   * (`/rh-pub/…`) sont publics pour la même raison que le portail — l'accès
   * tient au jeton de la carte et au code personnel. L'API `/rh/api/…` contrôle
   * elle-même chaque appel (session PilotPro, carte + code, ou clé de l'agent
   * d'usine, qui n'a pas de cookie et ne doit pas être redirigé). */
  matcher: [
    "/((?!login|portail/|portail$|api/auth|api/me$|api/me/|moi$|rh-pub/|rh/api/|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)",
  ],
};
