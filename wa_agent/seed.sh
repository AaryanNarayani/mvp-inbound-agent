#!/usr/bin/env bash
# Prepare a fresh clone for local development: data dir, .env, dependencies, fake data.
# Usage: ./seed.sh            (idempotent)
#        ./seed.sh --reset    (wipe the database and seed again)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v node >/dev/null 2>&1; then
  echo "node is not installed. Install Node 24 or newer: https://nodejs.org" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Node 24 or newer is required (found $(node --version))." >&2
  exit 1
fi

mkdir -p data

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example. Fill in your keys before running the server."
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi

node --disable-warning=ExperimentalWarning scripts/seed.ts "$@"

cat <<'MSG'

Next steps:
  1. Edit .env  (ANTHROPIC_API_KEY, then the WhatsApp values from the Meta dashboard)
  2. npm test            run the test suite
  3. npm run chat        talk to the receptionist in your terminal
  4. npm run dev         start the webhook server on http://localhost:3000
MSG
