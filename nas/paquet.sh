#!/bin/sh
# Assemble le paquet serveur. Usage : sh nas/paquet.sh <fichier.zip>, après « npm run build ».
set -e
OUT=$(realpath -m "$1")
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
mkdir -p "$TMP/cruxplan/web" "$(dirname "$OUT")"
cp server/dist/main.js "$TMP/cruxplan/main.mjs"
cp -r apps/client/dist "$TMP/cruxplan/web/client"
cp -r apps/coach/dist "$TMP/cruxplan/web/coach"
cp nas/cruxplan.sh nas/cruxplan.conf.exemple "$TMP/cruxplan/"
rm -f "$OUT"
(cd "$TMP" && zip -qr "$OUT" cruxplan)
rm -rf "$TMP"
