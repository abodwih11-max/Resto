#!/usr/bin/env bash
# End-to-end tests on a machine WITHOUT Docker (like the cloud sessions this project is built in):
#   * a throwaway PostgreSQL with every migration and the seed (same emulation as test-db.sh)
#   * tests/support/fake-supabase.ts in place of Supabase Auth + REST (real SQL, RLS and RPCs)
#   * a production build of the app
# CI runs the same Playwright tests against the real Supabase stack instead.
#
#   scripts/e2e-local.sh                     # all journeys, phone and desktop
#   scripts/e2e-local.sh --project=desktop   # extra arguments go to Playwright
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PGDATA_DIR="${E2E_PGDATA:-/tmp/resto-e2e-pgdata}"
PGPORT="${E2E_PGPORT:-54339}"
FAKE_PORT="${FAKE_SUPABASE_PORT:-54321}"
APP_PORT="${E2E_PORT:-3100}"
DB_NAME="resto_e2e"
DB_URL="postgresql://postgres@localhost:$PGPORT/$DB_NAME?host=/tmp"
DB_TCP_URL="postgresql://postgres@127.0.0.1:$PGPORT/$DB_NAME"
FAKE_PID=""

LOG_DIR="$ROOT/.e2e"
mkdir -p "$LOG_DIR"

cleanup() {
  if [[ -n "$FAKE_PID" ]]; then
    pkill -P "$FAKE_PID" 2>/dev/null || true
    kill "$FAKE_PID" 2>/dev/null || true
  fi
  runuser -u postgres -- "$PGBIN/pg_ctl" -D "$PGDATA_DIR" -m immediate stop >/dev/null 2>&1 || true
}
trap cleanup EXIT

for port in "$APP_PORT" "$FAKE_PORT"; do
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then
    echo "Port $port is already in use (an old app or fake server still running?). Stop it first." >&2
    exit 1
  fi
done

echo "== database"
rm -rf "$PGDATA_DIR" && mkdir -p "$PGDATA_DIR" && chown postgres:postgres "$PGDATA_DIR"
runuser -u postgres -- "$PGBIN/initdb" -D "$PGDATA_DIR" -U postgres --auth=trust -E UTF8 >/dev/null
runuser -u postgres -- "$PGBIN/pg_ctl" -D "$PGDATA_DIR" -o "-p $PGPORT -k /tmp" -l "$PGDATA_DIR/server.log" -w start >/dev/null
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
"${PSQL[@]}" "postgresql://postgres@localhost:$PGPORT/postgres?host=/tmp" -c "create database $DB_NAME"
"${PSQL[@]}" "$DB_URL" -f scripts/sql/supabase-emulation.sql
for f in supabase/migrations/*.sql; do "${PSQL[@]}" "$DB_URL" -f "$f"; done
"${PSQL[@]}" "$DB_URL" -f supabase/seed.sql

echo "== fake supabase on :$FAKE_PORT"
DATABASE_URL="$DB_TCP_URL" FAKE_SUPABASE_PORT="$FAKE_PORT" SITE_URL="http://127.0.0.1:$APP_PORT" \
  node_modules/.bin/tsx tests/support/fake-supabase.ts >"$LOG_DIR/fake-supabase.log" 2>&1 &
FAKE_PID=$!
for _ in $(seq 1 50); do
  curl -sf "http://127.0.0.1:$FAKE_PORT/__fake/health" >/dev/null && break
  sleep 0.2
done

export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:$FAKE_PORT"
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_local_fake_key"
export SUPABASE_SECRET_KEY="sb_secret_local_fake_key"
export NEXT_PUBLIC_SITE_URL="http://127.0.0.1:$APP_PORT"
export IP_HASH_SECRET="e2e-only"
export NEXT_TELEMETRY_DISABLED=1
export E2E_PORT="$APP_PORT"
export E2E_MAILBOX="fake"
# billing emails go to the server log; the cron route answers this secret
export MAIL_TRANSPORT="log"
export CRON_SECRET="e2e-cron-secret"

echo "== build"
npx next build >"$LOG_DIR/build.log" 2>&1 || { tail -40 "$LOG_DIR/build.log"; exit 1; }

echo "== playwright"
npx playwright test "$@"
