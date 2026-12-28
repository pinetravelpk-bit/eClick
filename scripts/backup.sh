#!/usr/bin/env bash
# Writes a compressed copy of the whole database to BACKUP_DIR and keeps the newest BACKUP_KEEP files.
#
#   DATABASE_URL=postgres://… npm run backup
#   BACKUP_DIR=/var/backups/workforce BACKUP_KEEP=30 npm run backup
#
# The file holds every organization's data, including customer contact details: store it somewhere
# private and encrypted, and copy it off this machine. Run it from cron for a daily backup.
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ] && [ -f .env.local ]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env.local | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set." >&2
  exit 1
fi
command -v pg_dump >/dev/null || { echo "pg_dump was not found. Install the PostgreSQL client tools (same major version as the server)." >&2; exit 1; }

dir="${BACKUP_DIR:-./backups}"
keep="${BACKUP_KEEP:-14}"
case "$keep" in ''|*[!0-9]*) echo "BACKUP_KEEP must be a whole number." >&2; exit 1 ;; esac
mkdir -p "$dir"
chmod 700 "$dir"

file="$dir/workforce-$(date -u +%Y%m%dT%H%M%SZ).dump"
umask 077
# Custom format: compressed, and pg_restore can list it or restore single tables from it.
pg_dump --format=custom --no-owner --no-privileges --file="$file.part" "$DATABASE_URL"
# A backup that cannot be read back is not a backup.
pg_restore --list "$file.part" >/dev/null
mv "$file.part" "$file"
echo "Backup written: $file ($(du -h "$file" | cut -f1))"

if [ "$keep" -gt 0 ]; then
  ls -1t "$dir"/workforce-*.dump 2>/dev/null | tail -n +"$((keep + 1))" | while IFS= read -r old; do
    rm -f -- "$old"
    echo "Removed old backup: $old"
  done
fi
