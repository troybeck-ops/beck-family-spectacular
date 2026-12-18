#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v node >/dev/null 2>&1; then echo "Install Node.js 18 or later first."; exit 1; fi
node -e "const v=Number(process.versions.node.split('.')[0]);if(v<18)process.exit(1)" || { echo "Node.js 18 or later is required."; exit 1; }
mkdir -p data
if [ ! -f .env ]; then
  PIN="$(openssl rand -hex 4)"
  SECRET="$(openssl rand -hex 32)"
  cat > .env <<EOF
ADMIN_PIN=$PIN
SESSION_SECRET=$SECRET
PORT=8788
TIME_ZONE=America/Chicago
PLAYBACK_MODE=simulate
TEST_REQUESTS_ALWAYS_OPEN=true
TEST_BYPASS_GEOFENCE=true
REQUESTS_ALWAYS_OPEN=false
MAX_QUEUE=10
REQUESTS_PER_DEVICE_PER_NIGHT=5
PLAYBACK_BUFFER_SECONDS=2
ILLUMIBOT_HOST=127.0.0.1
ILLUMIBOT_PORT=1
EOF
  chmod 600 .env
  echo "Created isolated test .env. Owner PIN: $PIN"
else
  if ! grep -qx 'PLAYBACK_MODE=simulate' .env || ! grep -qx 'PORT=8788' .env || ! grep -qx 'TEST_BYPASS_GEOFENCE=true' .env || ! grep -qx 'ILLUMIBOT_HOST=127.0.0.1' .env; then
    echo "Refusing to continue: the existing .env is not verified as an isolated simulation setup."
    echo "Do not use production credentials here. Back up and remove this .env, then rerun this script."
    exit 1
  fi
  echo "Verified existing isolated simulation configuration."
fi
echo "Simulation mode is enabled; IllumiBot network calls are disabled. Start with: npm start"
