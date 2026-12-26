#!/bin/sh
set -eu

BACKUP_DIR=${BACKUP_DIR:-./backups}
KEEP=${KEEP:-14}
COMPOSE_FILE=${COMPOSE_FILE:-deploy/docker-compose.prod.yml}
ENV_FILE=${ENV_FILE:-deploy/.env.production}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$BACKUP_DIR/kfa-$STAMP.sql.gz"
TMP="$FILE.raw"
mkdir -p "$BACKUP_DIR"
umask 077

# `pg_dump` runs inside the database container and connects as that container's
# POSTGRES_USER: the host has neither the role nor the socket. The dump is
# written uncompressed first so its own exit status decides the outcome - in a
# pipeline the shell reports gzip's status, and a refused connection used to be
# gzipped into a tiny file that looked like a backup.
if ! docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  sh -c 'exec pg_dump --no-owner --no-privileges --clean --if-exists -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  > "$TMP"; then
  rm -f "$TMP"
  echo "backup failed" >&2
  exit 1
fi
if ! grep -q 'PostgreSQL database dump' "$TMP"; then
  rm -f "$TMP"
  echo "backup failed: the dump is empty" >&2
  exit 1
fi
gzip -c "$TMP" > "$FILE"
rm -f "$TMP"
chmod 600 "$FILE"
find "$BACKUP_DIR" -type f -name 'kfa-*.sql.gz' -printf '%T@ %p\n' | sort -nr | awk "NR > $KEEP {print \$2}" | xargs -r rm -f
printf '%s\n' "$FILE"
# Documents live in S3-compatible object storage and are not backed up here.
