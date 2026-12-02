#!/usr/bin/env bash
# Builds a fresh database from supabase/migrations and runs every SQL test file.
#
#   scripts/test-db.sh                 # throwaway local PostgreSQL cluster
#   DATABASE_URL=postgres://... scripts/test-db.sh   # an existing empty server (CI)
#
# Each test file runs in its own transaction that is rolled back, so files are independent.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIGRATIONS="$ROOT/supabase/migrations"
TESTS="$ROOT/supabase/tests"
DB_NAME="resto_test"
STARTED_CLUSTER=""

cleanup() {
  if [[ -n "$STARTED_CLUSTER" ]]; then
    runuser -u postgres -- "$PGBIN/pg_ctl" -D "$PGDATA_DIR" -m immediate stop >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if [[ -z "${DATABASE_URL:-}" ]]; then
  PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  PGDATA_DIR="${PGDATA_DIR:-/tmp/resto-pgdata}"
  PGPORT="${PGPORT:-54329}"
  rm -rf "$PGDATA_DIR" && mkdir -p "$PGDATA_DIR" && chown postgres:postgres "$PGDATA_DIR"
  runuser -u postgres -- "$PGBIN/initdb" -D "$PGDATA_DIR" -U postgres --auth=trust -E UTF8 >/dev/null
  runuser -u postgres -- "$PGBIN/pg_ctl" -D "$PGDATA_DIR" -o "-p $PGPORT -k /tmp" -l "$PGDATA_DIR/server.log" -w start >/dev/null
  STARTED_CLUSTER=1
  ADMIN_URL="postgresql://postgres@localhost:$PGPORT/postgres?host=/tmp"
  TARGET_URL="postgresql://postgres@localhost:$PGPORT/$DB_NAME?host=/tmp"
else
  ADMIN_URL="$DATABASE_URL"
  TARGET_URL="${DATABASE_URL%/*}/$DB_NAME"
fi

PSQL=(psql -X -q -v ON_ERROR_STOP=1)

"${PSQL[@]}" "$ADMIN_URL" -c "drop database if exists $DB_NAME" -c "create database $DB_NAME"
"${PSQL[@]}" "$TARGET_URL" -f "$ROOT/scripts/sql/supabase-emulation.sql"

echo "== migrations"
for f in "$MIGRATIONS"/*.sql; do
  echo "   $(basename "$f")"
  "${PSQL[@]}" "$TARGET_URL" -f "$f"
done
"${PSQL[@]}" "$TARGET_URL" -f "$ROOT/supabase/seed.sql"
"${PSQL[@]}" "$TARGET_URL" -f "$ROOT/scripts/sql/test-helpers.sql"

echo "== tests"
total=0
failed=0
for f in "$TESTS"/*.test.sql; do
  name="$(basename "$f")"
  if out=$( { echo "begin;"; cat "$TESTS/fixtures.sql" "$f"; echo "rollback;"; } \
            | "${PSQL[@]}" "$TARGET_URL" 2>&1 ); then
    n=$(grep -c "ok - " <<<"$out" || true)
    total=$((total + n))
    printf '   %-34s %3d passed\n' "$name" "$n"
  else
    failed=$((failed + 1))
    n=$(grep -c "NOTICE:  ok - " <<<"$out" || true)
    total=$((total + n))
    printf '   %-34s FAILED after %d passed\n' "$name" "$n"
    grep -E "not ok|ERROR" <<<"$out" | head -5 | sed 's/^/      /'
  fi
done

echo "== $total assertions passed, $failed file(s) failed"
[[ $failed -eq 0 ]]
