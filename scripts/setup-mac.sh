#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

printf '\nBecks Family Spectacular — macOS setup\n'
printf '%s\n' '--------------------------------------'

if [[ "$(uname -s)" != "Darwin" ]]; then
  printf 'This guided installer is for macOS.\n' >&2
  exit 1
fi

if [[ -e .env ]]; then
  printf '\nAn .env file already exists. Nothing was changed.\n'
  printf 'If you need to update it, edit it manually after making a secure backup.\n'
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  printf '\nNode.js 18 or later is required. Install the current LTS release from https://nodejs.org/ and run this script again.\n' >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( NODE_MAJOR < 18 )); then
  printf 'Node.js 18 or later is required; detected %s.\n' "$(node --version)" >&2
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  printf 'OpenSSL is required to generate a session secret.\n' >&2
  exit 1
fi

if [[ ! -f config/shows.json || ! -f .env.example || ! -f package.json ]]; then
  printf 'Run this script from a complete project checkout.\n' >&2
  exit 1
fi

if ! node -e "const s=require('./config/shows.json'); if(!Array.isArray(s)||!s.length||s.some(x=>!x.title||!x.webhookEnv)) process.exit(1)" ; then
  printf 'config/shows.json is invalid or does not contain show webhook mappings.\n' >&2
  exit 1
fi

printf '\nThis will create a private .env file in this project folder.\n'
printf 'Your IllumiBot trigger tokens are entered without being displayed.\n'
printf 'Leave a token blank to configure it later; that show will not work until it is added.\n\n'

while true; do
  read -r -s -p 'Choose an owner dashboard PIN: ' ADMIN_PIN
  printf '\n'
  if [[ -n "$ADMIN_PIN" && "$ADMIN_PIN" != *[[:space:]]* && "$ADMIN_PIN" != *'='* ]]; then break; fi
  printf 'Use a nonblank PIN without spaces or equals signs.\n'
done

read -r -p 'IllumiBot local IP address [10.0.0.174]: ' ILLUMIBOT_HOST
ILLUMIBOT_HOST="${ILLUMIBOT_HOST:-10.0.0.174}"
if [[ "$ILLUMIBOT_HOST" == *[[:space:]]* || "$ILLUMIBOT_HOST" == *'='* ]]; then
  printf 'Enter a hostname or IP address without spaces or equals signs.\n' >&2
  exit 1
fi

read -r -p 'IllumiBot HTTPS port [8843]: ' ILLUMIBOT_PORT
ILLUMIBOT_PORT="${ILLUMIBOT_PORT:-8843}"
if [[ ! "$ILLUMIBOT_PORT" =~ ^[0-9]+$ ]] || (( ILLUMIBOT_PORT < 1 || ILLUMIBOT_PORT > 65535 )); then
  printf 'Port must be a number from 1 to 65535.\n' >&2
  exit 1
fi

read -r -p 'Time zone [America/Chicago]: ' TIME_ZONE
TIME_ZONE="${TIME_ZONE:-America/Chicago}"
if ! node -e "new Intl.DateTimeFormat('en-US',{timeZone:process.argv[1]}).format(new Date())" "$TIME_ZONE" >/dev/null 2>&1; then
  printf 'That time zone is not recognized by this Node.js installation.\n' >&2
  exit 1
fi

SESSION_SECRET="$(openssl rand -hex 32)"
TEMP_ENV="$(mktemp "${TMPDIR:-/tmp}/becks-env.XXXXXX")"
cleanup() { rm -f "$TEMP_ENV"; }
trap cleanup EXIT
umask 077

{
  printf '# Private local settings. Do not commit or share this file.\n'
  printf 'ADMIN_PIN=%s\n' "$ADMIN_PIN"
  printf 'SESSION_SECRET=%s\n' "$SESSION_SECRET"
  printf 'PORT=8787\n'
  printf 'TIME_ZONE=%s\n' "$TIME_ZONE"
  printf 'REQUESTS_ALWAYS_OPEN=false\n'
  printf 'MAX_QUEUE=10\n'
  printf 'REQUESTS_PER_DEVICE_PER_NIGHT=5\n'
  printf 'ILLUMIBOT_HOST=%s\n' "$ILLUMIBOT_HOST"
  printf 'ILLUMIBOT_PORT=%s\n' "$ILLUMIBOT_PORT"
  printf 'PLAYBACK_BUFFER_SECONDS=15\n'
} > "$TEMP_ENV"

MISSING=0
while IFS=$'\t' read -r SHOW_TITLE ENV_NAME; do
  [[ -n "$ENV_NAME" ]] || continue
  TOKEN=''
  read -r -s -p "IllumiBot token for $SHOW_TITLE (blank to add later): " TOKEN
  printf '\n'
  if [[ "$TOKEN" == *[[:space:]]* ]]; then
    printf 'Token values cannot contain whitespace; this entry was left blank. Add the token manually to .env.\n'
    TOKEN=''
  fi
  printf '%s=%s\n' "$ENV_NAME" "$TOKEN" >> "$TEMP_ENV"
  if [[ -z "$TOKEN" ]]; then
    MISSING=$((MISSING + 1))
  fi
done < <(node -e "for (const s of require('./config/shows.json')) console.log(s.title+'\\t'+s.webhookEnv)")

chmod 600 "$TEMP_ENV"
mv "$TEMP_ENV" .env
trap - EXIT

printf '\nSetup file created: %s/.env\n' "$ROOT"
printf 'Permissions set to owner-only (600). Session secret generated.\n'
if (( MISSING > 0 )); then
  printf '%s show token(s) were left blank. Add them to .env before testing those shows.\n' "$MISSING"
fi

printf '\nThe app uses Node.js built-in modules; no npm install is needed.\n'
read -r -p 'Start the local guest-request server now? [y/N] ' START_NOW
case "$START_NOW" in
  y|Y|yes|YES)
    printf '\nStarting on http://localhost:8787 — press Control+C to stop.\n\n'
    npm start
    ;;
  *)
    printf '\nWhen ready, start it from this folder with: npm start\n'
    printf 'The owner dashboard is at http://localhost:8787/owner.html\n'
    printf 'Public guest access and GPS geofencing still require your HTTPS tunnel setup.\n'
    ;;
esac
