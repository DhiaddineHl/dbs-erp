# PilotPro — STE TWIN TEX
Version préparée le 19/11/2026 pour **STE TWIN TEX** — Av Hedi Chaker, Somaa —
MF 1736577 K/A/M/000.

C'est le projet PilotPro complet (GPAO / ERP confection), avec toutes les
fonctions à jour (module RH-pointage intégré, import des dossiers techniques…),
au nom de Twin Tex.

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
(0 → 0055) puis crée les comptes de départ. Il faut une base PostgreSQL neuve,
propre à Twin Tex. Stockage des fichiers joints : variables AWS_* (voir DEPLOY.md).

## Vérifié
`tsc` OK · `eslint` OK · `npm test` 448/448 · `next build` OK · base neuve
créée et connexion admin@twintex.local testée dans le navigateur.
