# PilotPro — LASSANIS TUNISIE
Version préparée le 09/12/2026 pour **Lassanis Tunisie**.

C'est le projet PilotPro complet (GPAO / ERP confection, module RH intégré,
import des dossiers techniques, lettres recommandées d'absence, version
installable sur ordinateur), au nom de Lassanis Tunisie, avec une base VIERGE.

## Création de l'entreprise (à faire au premier lancement)
Connectez-vous avec le compte administrateur : un bandeau jaune demande de
« Compléter la fiche société ». Dans Paramètres › Société, saisissez :
- la raison sociale (pré-remplie : STE LASSANIS TUNISIE, modifiable),
- l'adresse et le matricule fiscal (obligatoires),
- le téléphone et l'e-mail (facultatifs).
Ces informations sont reprises sur les factures, les rapports de facturation,
les relances, la liste des commandes et l'en-tête de tous les documents
imprimés (BL, PV de coupe, bons, rapports QC, inventaires…). On peut les
modifier à tout moment. L'en-tête en arabe des lettres disciplinaires se saisit
dans RH › Discipline › En-tête et modèles.

## Comptes de départ
- admin@lassanis.local / admin123 (administrateur)
- resp@lassanis.local / resp123
- chef@lassanis.local / chef123
Changez ces mots de passe dès la première connexion (Paramètres › Utilisateurs).
Une commande dont le façonnier est « Lassanis », « Lassanis Tunisie » ou
« interne » compte comme production interne. Logo provisoire « LASSANIS
TUNISIE » (public/societe-logo.png, public/icon-*.png) : remplacez ces
fichiers par le logo officiel en gardant les mêmes noms.

## Installateur Windows
desktop/construire.sh lassanis "PilotPro Lassanis Tunisie" 'C:\PilotPro-Lassanis' <sortie>

═══════════════════════════════════════════════════════════════
NOUVEAU (20/11) — VERSION INSTALLABLE SUR ORDINATEUR (WINDOWS)
═══════════════════════════════════════════════════════════════
Installateur : « Installer-<nom>-AAAA.MM.JJ.exe » (≈ 50 Mo, Windows 10/11 64 bits,
sans Internet ni logiciel à installer avant : Node.js, PostgreSQL 16 et le
runtime Visual C++ sont embarqués). Un seul PC, accès par le navigateur
(http://localhost:3000, réservé à ce PC).
Dossiers : systeme\ (programme, remplacé à chaque mise à jour), Donnees\
(base, fichiers joints, journaux), Sauvegardes\ (une sauvegarde complète par
dossier daté). Donnees et Sauvegardes ne sont jamais effacés, ni par une mise
à jour ni par la désinstallation.
Sauvegardes automatiques : au démarrage (si la dernière a plus de 20 h), une
fois par jour, à chaque « Arrêter ». On garde les 30 dernières + 1 par mois
sur 12 mois. Raccourcis : Sauvegarder maintenant, Restaurer une sauvegarde
(l'état actuel est sauvegardé avant), Arrêter, dossiers Données / Sauvegardes.
Fabrication de l'installateur : desktop/construire.sh (voir l'en-tête du
script) ; le lanceur est desktop/lanceur.ts. Les fichiers joints vont dans un
dossier local (variable PILOTPRO_FICHIERS) au lieu du stockage S3.

═══════════════════════════════════════════════════════════════
NOUVEAU (20/11) — ABSENCE NON JUSTIFIÉE > 48 H → LETTRE RECOMMANDÉE (ARABE)
═══════════════════════════════════════════════════════════════
Aucune migration. Règle : absent(e) au moins 2 jours ouvrés de suite, absence
toujours en cours, 48 h écoulées depuis le 1er jour, et aucun justificatif
« justifiée » enregistré (RH › Absences).
  · Ce qui ne compte pas : la journée en cours, les fériés et jours de repos,
    les congés et missions, et les jours où presque tout le monde est
    « absent » (pointeuse qui n'a rien remonté).
  · Détection automatique : à chaque remontée de la pointeuse (agent ou
    import .mdb), à l'ouverture du module RH et de la page Alertes.
  · Alerte : module RH › Alertes (« Absence non justifiée > 48 h », un clic
    ouvre la lettre) et page Alertes de PilotPro.
  · Lettre préparée AUTOMATIQUEMENT en brouillon (une par série d'absence)
    dans RH › Discipline, nouveau type « Lettre recommandée » (réf. LR-AAAA-NNN) :
    mention « رسالة مضمونة الوصول مع الإعلام بالبلوغ », dates d'absence,
    délai de 48 h pour reprendre ou justifier, adresse du salarié, n° de la
    recommandée. Le RH relit, imprime, envoie, puis passe la pièce en « Remis ».
    Rien ne part tout seul. Texte modifiable (Discipline › En-tête et modèles) ;
    à faire valider par votre conseil juridique.

## Facturation — modèle Lassanis (09/12/2026)

Menu Factures › onglet « Nouvelle facture » : saisie à gauche, facture A4 en direct à droite.

- Facture : N° (série annuelle proposée automatiquement, contrôle des doublons), date, type (facture / avoir / proforma), incoterm, devise (TND, EUR, USD, GBP).
- Client : choix dans le répertoire, ou « + Nouveau client » / « Modifier » / « Supprimer » directement depuis la facture (raison sociale, adresse, matricule fiscal, devise par défaut, adresse de livraison). Un client qui a déjà des commandes ou des factures ne peut pas être supprimé.
- Lignes : modèle, désignation, référence, couleur, quantité, prix unitaire.
- Taxes : FODEC (1 % par défaut), TVA 0 / 7 / 13 / 19 %, FODEC inclus ou non dans la base TVA, droit de timbre, mention d'exonération. Les totaux s'affichent en direct.
- Expédition : poids, colis, valeur matière première, mode de paiement.
- Somme en lettres dans la devise (dinars/millimes avec 3 décimales, euros/centimes…).
- L'émetteur est la fiche société (Paramètres › Société).
- Boutons : Imprimer / PDF, Enregistrer, Nouvelle facture ; la liste « Factures enregistrées » permet de rouvrir une facture.

Le registre et les marges travaillent sur le montant HT. Les tableaux de bord additionnent les HT sans conversion de devise.
Migration : `drizzle/0056_facture_taxes.sql` (appliquée automatiquement au démarrage).

## Base de données de départ : VIERGE
Au premier démarrage, seuls les rôles, les droits et trois comptes sont créés :
- admin@lassanis.local / admin123 (administrateur)
- resp@lassanis.local / resp123
- chef@lassanis.local / chef123
Changez ces mots de passe dès la première connexion (Paramètres → Utilisateurs).
Aucune donnée d'une autre société n'est chargée (ni clients, ni commandes, ni
factures, ni personnel). Clients, façonniers, personnel, chaînes : à créer dans
l'application.

## Déploiement
Identique à PilotPro (voir DEPLOY.md) : `npm start` applique les migrations
(0 → 0055) puis crée les comptes de départ. Il faut une base PostgreSQL neuve,
propre à Lassanis Tunisie. Stockage des fichiers joints : variables AWS_* (voir DEPLOY.md).

## Vérifié
`tsc` OK · `eslint` OK · `npm test` 453/453 · `next build` OK · base neuve
créée et connexion admin@lassanis.local testée dans le navigateur.
