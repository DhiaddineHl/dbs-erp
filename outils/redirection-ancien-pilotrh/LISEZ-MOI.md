# Redirection de l'ancienne adresse de PilotRH

PilotRH est maintenant **dans PilotPro**. Ce petit programme remplace l'ancien
PilotRH sur son service Railway, pour que l'**ancienne adresse** continue de
servir :

| Ce qui arrive sur l'ancienne adresse | Où ça va |
|---|---|
| `/moi?t=…` (cartes QR déjà distribuées) | `PilotPro/moi?t=…` — même carte, même code |
| `/api/me/…` (application Android, espace déjà ouvert) | `PilotPro/rh/api/me/…` |
| `/sw.js` (téléphones qui avaient installé l'espace) | un service worker qui se désinstalle |
| l'agent d'usine | un message clair : réinstaller le kit depuis PilotPro |
| tout le reste | `PilotPro/rh` |

## Mise en place (5 minutes)

1. **D'abord**, faites la reprise des données dans PilotPro (RH → Sécurité & accès →
   « Reprendre les données de l'ancien PilotRH ») : elle a besoin de l'ancien PilotRH
   **encore en marche**.
2. Sur Railway, ouvrez le service de l'ancien PilotRH → *Settings* :
   - *Source* : ce dossier (`outils/redirection-ancien-pilotrh`) ;
   - *Variables* : `PILOTPRO_URL = https://<adresse-de-PilotPro>` ;
   - gardez le **même domaine** (c'est tout l'intérêt).
3. Redéployez. Test : `https://<ancienne-adresse>/api/health` répond
   `{"ok":true,"redirection":"https://…"}`.

Le volume de données de l'ancien service peut être gardé quelques semaines par
prudence, puis supprimé.
