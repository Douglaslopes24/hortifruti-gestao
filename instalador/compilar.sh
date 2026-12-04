#!/usr/bin/env bash
# Gera o instalador do Windows (dist/HortifrutiGestao-Instalador.exe) a partir do Linux ou do macOS.
# Precisa de: makensis (NSIS 3), node/npm, curl, unzip.
set -euo pipefail
cd "$(dirname "$0")"
RAIZ=$(cd .. && pwd)
NODE_VER=${NODE_VER:-22.23.5}
B=$(mkdir -p "${BUILD:-build}" && cd "${BUILD:-build}" && pwd)
SAIDA=${SAIDA:-$RAIZ/dist/HortifrutiGestao-Instalador.exe}
rm -rf "$B/win" && mkdir -p "$B/win/app" "$B/win/node" "$(dirname "$SAIDA")"

# Node.js para Windows (conferido pelo SHA-256 oficial)
ZIP="$B/node-v$NODE_VER-win-x64.zip"
if [ ! -f "$ZIP" ]; then
  curl -fsSL -o "$ZIP" "https://nodejs.org/dist/v$NODE_VER/node-v$NODE_VER-win-x64.zip"
fi
SOMA=$(curl -fsSL "https://nodejs.org/dist/v$NODE_VER/SHASUMS256.txt" | awk -v f="node-v$NODE_VER-win-x64.zip" '$2==f{print $1}')
echo "$SOMA  $ZIP" | sha256sum -c -
unzip -qjo "$ZIP" "node-v$NODE_VER-win-x64/node.exe" "node-v$NODE_VER-win-x64/LICENSE" -d "$B/win/node"

# Arquivos do sistema + bibliotecas de produção para Windows 64 bits
cd "$RAIZ"
cp -r package.json package-lock.json servidor.js src public scripts config.exemplo.json README.md iniciar.bat "$B/win/app/"
cd "$B/win/app"
npm ci --omit=dev --os=win32 --cpu=x64 --no-audit --no-fund --ignore-scripts
find node_modules \( -name '*.map' -o -name '*.d.ts' -o -name '*.md' \) -type f -delete
rm -rf node_modules/@types
cd "$RAIZ/instalador"

makensis -V2 -DSAIDA="$B/win/HortifrutiGestao.exe" app.nsi
makensis -V2 -DORIGEM="$B/win" -DSAIDA="$SAIDA" hortifruti.nsi
echo "Instalador pronto: $SAIDA"
