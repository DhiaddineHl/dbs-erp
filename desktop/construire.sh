#!/usr/bin/env bash
# Fabrique l'installateur Windows de PilotPro (setup .exe, NSIS).
#
#   desktop/construire.sh <id> "<Nom affiché>" <dossier d'installation> <sortie> [linux]
#   ex. desktop/construire.sh lassanis "PilotPro Lassanis Tunisie" 'C:\PilotPro-Lassanis' /tmp/sortie
#
# Prérequis (machine de fabrication Linux) : node 22, npm, makensis (paquet nsis),
# python3 + pip (pour les DLL Visual C++ redistribuables). Tout le reste vient
# des registres npm / PyPI : Node.js pour Windows (node-win-x64), PostgreSQL 16
# pour Windows (@embedded-postgres/windows-x64).
# Avec « linux » en 5e argument : même assemblage avec les binaires Linux, pour
# tester le lanceur sans Windows.
set -euo pipefail

ID="$1"; NOM="$2"; DOSSIER="$3"; SORTIE="$4"; CIBLE="${5:-windows}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
PG_VERSION="16.16.0-beta.19"
NODE_WIN="22.23.4"
CACHE="${PILOTPRO_CACHE:-$HOME/.cache/pilotpro-bureau}"
TRAVAIL="$SORTIE/$ID-$CIBLE"
SYS="$TRAVAIL/systeme"
mkdir -p "$CACHE" "$SORTIE"
rm -rf "$TRAVAIL"; mkdir -p "$SYS"

echo "▶ 1/6 Construction de l'application (serveur autonome)"
cd "$REPO"
# un node_modules en lien symbolique serait recopié… comme lien : refusé
[ -L node_modules ] && { echo "node_modules ne doit pas être un lien symbolique (npm ci)"; exit 1; }
rm -rf .next
PILOTPRO_BUREAU=1 NEXT_TELEMETRY_DISABLED=1 \
  npx next build --webpack > "$SORTIE/build-$ID.log" 2>&1 || { tail -40 "$SORTIE/build-$ID.log"; exit 1; }
cp -r .next/standalone "$SYS/app"
[ -L "$SYS/app/node_modules" ] && { echo "standalone/node_modules est un lien : arrêt"; exit 1; }
mkdir -p "$SYS/app/.next"
cp -r .next/static "$SYS/app/.next/static"
rm -rf "$SYS/app/public"; cp -r public "$SYS/app/public"
cp -r drizzle rh-agent "$SYS/app/"
# paquets chargés à l'exécution avec leurs fichiers de données (polices, worker)
for p in pdfkit pdfjs-dist xlsx; do rm -rf "$SYS/app/node_modules/$p"; cp -r "node_modules/$p" "$SYS/app/node_modules/$p"; done
rm -rf "$SYS/app/node_modules/@img" "$SYS/app/.env" "$SYS/app/.next/cache"
rm -rf .next

echo "▶ 2/6 Lanceur, migrations, comptes de départ"
ESB="node_modules/.bin/esbuild"
BAN='--banner:js=import{createRequire as __cr}from"module";const require=__cr(import.meta.url);'
$ESB desktop/lanceur.ts --bundle --platform=node --target=node22 --format=cjs --external:pg-native --outfile="$SYS/lanceur.cjs" --log-level=warning
$ESB scripts/migrate.mjs --bundle --platform=node --target=node22 --format=esm "$BAN" --external:pg-native --outfile="$SYS/migrate.mjs" --log-level=warning
$ESB scripts/seed.ts --bundle --platform=node --target=node22 --format=esm "$BAN" --external:pg-native --tsconfig=tsconfig.json --outfile="$SYS/seed.mjs" --log-level=warning
printf '{"id":"%s","nom":"%s"}\n' "$ID" "$NOM" > "$SYS/produit.json"

echo "▶ 3/6 Node.js et PostgreSQL ($CIBLE)"
cd "$CACHE"
if [ "$CIBLE" = windows ]; then
  [ -f node-win-x64-$NODE_WIN.tgz ] || npm pack node-win-x64@$NODE_WIN >/dev/null
  [ -f embedded-postgres-windows-x64-$PG_VERSION.tgz ] || npm pack @embedded-postgres/windows-x64@$PG_VERSION >/dev/null
  if [ ! -d vc ]; then
    pip download msvc-runtime --platform win_amd64 --only-binary=:all: --no-deps -d vc >/dev/null
    (cd vc && unzip -q -o ./*.whl -d x)
  fi
  rm -rf x-node x-pg; mkdir x-node x-pg
  tar xzf node-win-x64-$NODE_WIN.tgz -C x-node
  tar xzf embedded-postgres-windows-x64-$PG_VERSION.tgz -C x-pg
  mkdir -p "$SYS/node"; cp x-node/package/bin/node.exe "$SYS/node/node.exe"
  cp -r x-pg/package/native "$SYS/pgsql"
  rm -f "$SYS"/pgsql/bin/wx*.dll "$SYS/pgsql/pg-symlinks.json"
  # Visual C++ (exigé par PostgreSQL) déposé à côté des programmes
  for d in vcruntime140.dll vcruntime140_1.dll msvcp140.dll; do
    cp "vc/x/"*/data/Scripts/$d "$SYS/pgsql/bin/"
  done
else
  [ -f embedded-postgres-linux-x64-$PG_VERSION.tgz ] || npm pack @embedded-postgres/linux-x64@$PG_VERSION >/dev/null
  rm -rf x-pg; mkdir x-pg; tar xzf embedded-postgres-linux-x64-$PG_VERSION.tgz -C x-pg
  cp -r x-pg/package/native "$SYS/pgsql"
  node -e '
    const fs=require("fs"),p=require("path"),d=process.argv[1];
    for(const l of JSON.parse(fs.readFileSync(p.join(d,"pg-symlinks.json"),"utf8"))){
      const t=p.join(d,l.target.replace(/^native\//,"")); try{fs.unlinkSync(t)}catch{} fs.symlinkSync(p.basename(l.source),t);
    }' "$SYS/pgsql"
  mkdir -p "$SYS/node"; ln -s "$(command -v node)" "$SYS/node/node"
fi

echo "▶ 4/6 Raccourcis et notice"
cd "$REPO/desktop"
for f in modeles/*.bat; do
  sed "s/@@NOM@@/$NOM/g" "$f" | sed 's/$/\r/' > "$TRAVAIL/$(basename "$f")"
done
sed "s/@@NOM@@/$NOM/g" modeles/LISEZ-MOI.txt | sed 's/$/\r/' > "$TRAVAIL/LISEZ-MOI.txt"

if [ "$CIBLE" != windows ]; then echo "✓ Assemblage Linux prêt : $TRAVAIL"; exit 0; fi

echo "▶ 5/6 Icône"
python3 - "$REPO/public/icon-512.png" "$TRAVAIL/pilotpro.ico" <<'PY'
import sys
from PIL import Image
Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2], sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
PY

echo "▶ 6/6 Installateur"
VERSION="$(date +%Y.%m.%d)"
makensis -V2 -INPUTCHARSET UTF8 \
  -DID="$ID" -DNOM="$NOM" -DDOSSIER="$DOSSIER" -DSOURCE="$TRAVAIL" -DVERSION="$VERSION" \
  -DSORTIE="$SORTIE/Installer-$(echo "$NOM" | tr ' ' '-')-$VERSION.exe" "$REPO/desktop/installateur.nsi"
echo "✓ $SORTIE/Installer-$(echo "$NOM" | tr ' ' '-')-$VERSION.exe"
