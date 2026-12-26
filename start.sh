#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${1:-8765}"
URL="http://127.0.0.1:${PORT}/"

echo "Starting AMAT Mozart / Radiance RTP Chamber CFD Simulator at ${URL}"
echo "Press Ctrl+C to stop."

(sleep 1 && open "${URL}" 2>/dev/null || true) &
exec python3 -m http.server "${PORT}" --directory "${DIR}" --bind 127.0.0.1
