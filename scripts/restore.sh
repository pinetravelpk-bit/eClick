#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh into the database named by RESTORE_DATABASE_URL.
#
#   RESTORE_DATABASE_URL=postgres://…/workforce_restored npm run restore -- backups/workforce-….dump
#
# The target is given separately from DATABASE_URL on purpose, so that a restore never lands on the
# live database by accident. The target database must already exist and should be empty: create one,
# restore into it, check it, then point the app at it.
set -euo pipefail

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Usage: RESTORE_DATABASE_URL=postgres://… npm run restore -- <backup file>" >&2
  exit 1
fi
if [ -z "${RESTORE_DATABASE_URL:-}" ]; then
  echo "RESTORE_DATABASE_URL is not set. It names the database to restore INTO." >&2
  exit 1
fi
command -v pg_restore >/dev/null || { echo "pg_restore was not found. Install the PostgreSQL client tools." >&2; exit 1; }

tables="$(psql "$RESTORE_DATABASE_URL" -At -c "select count(*) from information_schema.tables where table_schema = 'public'")"
if [ "$tables" != "0" ] && [ "${RESTORE_INTO_NON_EMPTY:-}" != "yes" ]; then
  echo "The target database already has $tables tables. Restore into an empty database, or set RESTORE_INTO_NON_EMPTY=yes to replace them." >&2
  exit 1
fi

# The database extensions the backup relies on (pgvector, btree_gist) must exist before its tables.
# Adding an extension usually needs a database superuser, so the backup's own "create extension"
# entries are left out below and each one is checked, and added if this user may, here.
missing=""
for extension in $(pg_restore --list "$file" | sed -n 's/^.* EXTENSION - \([a-z_0-9]*\) *$/\1/p'); do
  [ "$extension" = "plpgsql" ] && continue
  if [ "$(psql "$RESTORE_DATABASE_URL" -At -c "select count(*) from pg_extension where extname = '$extension'")" = "0" ]; then
    psql "$RESTORE_DATABASE_URL" -q -c "create extension \"$extension\"" >/dev/null 2>&1 || missing="$missing $extension"
  fi
done
if [ -n "$missing" ]; then
  echo "The target database lacks these extensions and this user may not add them:$missing" >&2
  for extension in $missing; do echo "  As a database superuser, run in that database:  CREATE EXTENSION \"$extension\";" >&2; done
  echo "Then run the restore again." >&2
  exit 1
fi

list="$(mktemp)"
trap 'rm -f "$list"' EXIT
pg_restore --list "$file" | grep -v ' EXTENSION ' > "$list"
pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error --use-list="$list" --dbname="$RESTORE_DATABASE_URL" "$file"
echo "Restored $file"
psql "$RESTORE_DATABASE_URL" -At -c "select 'organizations: ' || count(*) from organizations"
