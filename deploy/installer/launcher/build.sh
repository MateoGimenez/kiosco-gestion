#!/usr/bin/env bash
# Compila Kiosco.exe con Mono (mcs). Salida: deploy/installer/launcher/bin/Kiosco.exe
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
ICONO="$AQUI/../assets/kiosco.ico"
mkdir -p "$AQUI/bin"
mcs -target:winexe -sdk:4.7.2 -platform:anycpu -optimize+ \
  -out:"$AQUI/bin/Kiosco.exe" \
  -win32icon:"$ICONO" -win32manifest:"$AQUI/app.manifest" \
  -resource:"$ICONO",kiosco.ico \
  -r:System.Windows.Forms.dll -r:System.Drawing.dll -r:System.Web.Extensions.dll \
  -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll \
  "$AQUI/Kiosco.cs"
echo "Listo: $AQUI/bin/Kiosco.exe"
