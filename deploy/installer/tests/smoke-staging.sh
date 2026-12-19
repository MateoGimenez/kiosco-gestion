#!/usr/bin/env bash
# Prueba rápida de la app TAL COMO SE EMPAQUETA (build/instalador/staging/app), antes de gastar una corrida en Windows:
# la API compilada con los node_modules de producción tiene que arrancar con KIOSCO_ENV_FILE y responder health y
# setup/status. Detecta módulos faltantes o versiones equivocadas en el armado. Uso: smoke-staging.sh <DATABASE_URL vacía>
set -euo pipefail
URL="${1:?Falta la URL de una base vacía}"
RAIZ="$(cd "$(dirname "$0")/../../.." && pwd)"
APP="$RAIZ/build/instalador/staging/app"
TMP="$(mktemp -d)"
trap 'kill "${PID:-0}" 2>/dev/null || true; rm -rf "$TMP"' EXIT
(cd "$RAIZ/apps/api" && DATABASE_URL="$URL" npx prisma migrate deploy >/dev/null)
mkdir -p "$TMP/uploads"
cat > "$TMP/kiosco.env" <<ENV
NODE_ENV=production
DATABASE_URL=$URL
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
LOCAL_BIND=127.0.0.1
LOCAL_PORT=3790
NETWORK_ACCESS_MODE=settings
UPLOADS_DIR=$TMP/uploads
TZ=America/Argentina/Buenos_Aires
ENV
(cd "$APP" && KIOSCO_ENV_FILE="$TMP/kiosco.env" node apps/api/dist/server.mjs > "$TMP/server.log" 2>&1) &
PID=$!
for _ in $(seq 1 30); do
  if curl -fs http://127.0.0.1:3790/api/health >/dev/null; then break; fi
  sleep 1
done
if ! curl -fs http://127.0.0.1:3790/api/setup/status | grep -q '"needsSetup":true'; then
  echo "La app empaquetada no arrancó. Registro:"; tail -40 "$TMP/server.log"; exit 1
fi
echo "OK: la app empaquetada arranca y ofrece el asistente de primer uso."
