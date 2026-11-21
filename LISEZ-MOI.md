# PilotPro — STE TWIN TEX
Version préparée le 19/11/2026, mise à jour le 21/11/2026, pour **STE TWIN TEX** — Av Hedi Chaker, Somaa —
MF 1736577 K/A/M/000.

C'est le projet PilotPro complet (GPAO / ERP confection), avec toutes les
fonctions à jour (module RH-pointage intégré, import des dossiers techniques…),
au nom de Twin Tex.

## Mise à jour du 21/11 — reprise des évolutions PilotPro des 20 et 21/11
- Fiches du modèle (direction technique → atelier) : dépôt des fiches
  techniques sur la commande, consultables par l'atelier sur son portail.
  Ménage des fichiers à l'archivage — les dossiers techniques importés
  (Fiches modèles) ne sont jamais effacés : ils appartiennent au modèle.
- Réception magasin sur l'arrivé.
- Accès par module sur TOUTES les pages, exports et actions (la matrice
  Paramètres → Rôles ne décide plus seulement du menu), y compris RH et
  Fiches modèles. Inscription libre fermée ; essais de mot de passe limités ;
  en-têtes de sécurité.
- Rôle « Ressources humaines » : par défaut, uniquement RH, Personnel,
  Messagerie et Alertes — un module ajouté plus tard lui reste fermé tant que
  l'administrateur ne l'a pas coché.
- Données de démonstration : jamais au démarrage ; à la main seulement, sur
  une base de développement (`npm run db:seed:demo`).

## Ce qui est au nom de Twin Tex
- Documents imprimés (bons de livraison, factures, PV de coupe, bons de
  réception, bons de sortie tissu, rapports QC, étiquettes, inventaires…) :
  en-tête TWIN TEX, adresse et matricule fiscal sur les factures et relances.
- Applications mobiles, portails clients / ateliers / direction, espace salarié
  (/moi), module RH, manifeste d'application (nom sur l'écran d'accueil du téléphone).
- Logo et icônes : logo typographique provisoire « TWIN TEX » (public/societe-logo.png,
  public/icon-*.png, app/favicon.ico). Remplacez ces fichiers par votre logo
  officiel en gardant les mêmes noms.
- Les fournitures « achetées par l'atelier » s'affichent « Acheté Twin Tex ».
  Une commande dont le façonnier est « TWINTEX », « Twin Tex » ou « interne »
  est comptée comme production interne.
- Identité centralisée dans lib/societe.ts (nom, adresse, MF).

## Base de données de départ : VIERGE
Au premier démarrage, seuls les rôles, les droits et trois comptes sont créés :
- admin@twintex.local / admin123 (administrateur)
- resp@twintex.local / resp123
- chef@twintex.local / chef123
Changez ces mots de passe dès la première connexion (Paramètres → Utilisateurs).
Aucune donnée d'une autre société n'est chargée (ni clients, ni commandes, ni
factures, ni personnel). Clients, façonniers, personnel, chaînes : à créer dans
l'application.

## Déploiement
Identique à PilotPro (voir DEPLOY.md) : `npm start` applique les migrations
(0 → 0056) puis crée les comptes de départ. Une base déjà installée avec la
version du 19/11 reçoit seulement la migration 0056 (fiches du modèle). Il faut une base PostgreSQL neuve,
propre à Twin Tex. Stockage des fichiers joints : variables AWS_* (voir DEPLOY.md).

## Vérifié
`tsc` OK · `eslint` OK · `npm test` 466/466 · `next build` OK · migrations
vérifiées sur base neuve, sur base « 19/11 » et sur base PilotPro 20/11 (même
schéma à l'arrivée) · connexion et droits par rôle (admin, RH, chef) testés.
