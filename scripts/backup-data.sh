#!/bin/sh
# F12, WO-19: back up what exists ONLY on the server, once a night:
#
#   DATA_DIR       products, certificates, contacts, branding, settings, statistics
#   UPLOADS_DIR    photos, logos, files
#   the database   the enquiries, quotes and buyer history (MariaDB, lib/lead-store.js),
#                  exported into the same archive as olira-database/enquiries.sql
#
# The database settings are the ones the admin panel saved in DATA_DIR/database.json, a
# file only this account can read. The password goes from there into a second private file
# that the export program reads, and that file is deleted again: it is never on a command
# line (other accounts on the server can read those), never printed, never in the log.
# Without database.json the enquiries are in DATA_DIR/inquiries.json and are copied with it.
#
# Then it checks itself: the archive opens, and the number of enquiries in it is written to
# DATA_DIR/backup-status.json, which the admin's Overview shows as "Last backup". If any
# step fails it says so (cron mails it), makes no archive and deletes no older one.
#
# Install as a daily cron job (cPanel > Cron Jobs), e.g. 03:15 every day:
#   15 3 * * *  /bin/sh /home/oliraagr/olira/scripts/backup-data.sh >> /home/oliraagr/olira-backups/backup.log
# (successes go to the log; errors still reach cron's mail. Create ~/olira-backups once first.)
# How to restore, and why one copy a month must leave the server: CPANEL_DEPLOY.md, "Backups".
#
# Override the defaults with env vars if your paths differ.

set -eu
umask 077 # the archive holds buyers' names, addresses and files: this account only

DATA_DIR="${DATA_DIR:-$HOME/olira-data}"
UPLOADS_DIR="${UPLOADS_DIR:-$HOME/olira-uploads}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/olira-backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TABLE=olira_enquiries

now() { date '+%Y-%m-%d %H:%M:%S'; }
fail() {
  echo "$(now) ERROR: $1 No new backup was made; the older ones are kept." >&2
  exit 1
}

[ -d "$DATA_DIR" ] || fail "the data folder $DATA_DIR does not exist."
# the uploads folder is open to the web, and an archive must not swallow the older ones
case "$BACKUP_DIR/" in
  "$DATA_DIR"/*|"$UPLOADS_DIR"/*|*/public_html/*) fail "BACKUP_DIR ($BACKUP_DIR) must be a private folder of its own." ;;
esac

mkdir -p "$BACKUP_DIR" || fail "the folder $BACKUP_DIR could not be made."
chmod 700 "$BACKUP_DIR" || fail "the folder $BACKUP_DIR could not be made private."
# a run that was cut off left its work behind
find "$BACKUP_DIR" -maxdepth 1 -name '.work-*' -type d -mtime +0 -exec rm -rf {} +

work="$(mktemp -d "$BACKUP_DIR/.work-XXXXXX")" || fail "no room to work in $BACKUP_DIR."
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

# --- 1. the enquiries in the database ---
settings="$DATA_DIR/database.json"
options="$work/options.cnf"
dump="$work/olira-database/enquiries.sql"
rows() { grep -c "^INSERT INTO \`$TABLE\`" || true; } # one row a line (--skip-extended-insert)

if [ -f "$settings" ]; then
  store="the database"
  chmod 600 "$settings" || fail "$settings could not be made private."
  # one setting a line, as the admin panel writes it
  setting() { tr -d '\r' < "$settings" | sed -n 's/^ *"'"$1"'": "\{0,1\}\([A-Za-z0-9_.-]*\)"\{0,1\},\{0,1\}$/\1/p'; }
  database="$(setting database)"; user="$(setting user)"; host="$(setting host)"; port="$(setting port)"
  # the quoted password means the same in this file and in the option file, except \u and \f
  {
    printf '[client]\nprotocol=TCP\nhost=%s\nport=%s\nuser=%s\n' "${host:-localhost}" "${port:-3306}" "$user"
    tr -d '\r' < "$settings" | sed -n 's/^ *"password": \("..*"\),\{0,1\}$/password=\1/p'
  } > "$options"
  if [ -z "$database" ] || [ -z "$user" ] || ! grep -q '^password=' "$options" || sed 's/\\\\//g' "$options" | grep -q '\\[uf]'; then
    fail "the database settings in $settings cannot be read. Save them again in the admin, Overview, Site health."
  fi
  if command -v mariadb-dump > /dev/null 2>&1; then exporter=mariadb-dump
  elif command -v mysqldump > /dev/null 2>&1; then exporter=mysqldump
  else fail "neither mariadb-dump nor mysqldump is on this server, so the enquiries cannot be exported."; fi

  mkdir "$work/olira-database"
  "$exporter" --defaults-file="$options" --single-transaction --quick --no-tablespaces --skip-extended-insert \
    --default-character-set=utf8mb4 "$database" > "$dump" || fail "the export of the database $database failed."
  rm -f "$options"
  tail -n 3 "$dump" | grep -q '^-- Dump completed' || fail "the export of the database $database stopped half way."
  grep -q "^CREATE TABLE \`$TABLE\`" "$dump" || fail "the database $database has no table $TABLE, where the enquiries are kept."
  exported="$(rows < "$dump")"
else
  store="inquiries.json"
  # once the enquiries are in a database, the app renames the file it copied them from
  for moved in "$DATA_DIR"/inquiries.imported-*.json; do
    if [ -e "$moved" ] && [ ! -e "$DATA_DIR/inquiries.json" ]; then
      fail "the enquiries are in a database, but $settings is not there. Save the database settings in the admin, Overview, Site health."
    fi
  done
  exported=0
fi

# --- 2. one archive ---
archive="$work/backup.tar.gz"
set -- -C "$(dirname "$DATA_DIR")" "$(basename "$DATA_DIR")"
[ -d "$UPLOADS_DIR" ] && set -- "$@" -C "$(dirname "$UPLOADS_DIR")" "$(basename "$UPLOADS_DIR")"
[ -f "$dump" ] && set -- "$@" -C "$work" olira-database
# 1 means a file changed while it was copied (the site keeps running); 2 is a real failure
code=0
tar --warning=no-file-changed --warning=no-file-removed -czf "$archive" "$@" || code=$?
[ "$code" -le 1 ] || fail "the archive could not be written (is the disk full?)."

# --- 3. does it open, and what is in it ---
listed="$work/listed"
tar -tzf "$archive" > "$listed" || fail "the new archive does not open."
inside() { grep -qx "$1" "$listed"; }
data="$(basename "$DATA_DIR")"
if [ -f "$dump" ]; then
  inside olira-database/enquiries.sql || fail "the new archive has no database export in it."
  enquiries="$(tar -xzOf "$archive" olira-database/enquiries.sql | rows)"
  [ "$enquiries" -eq "$exported" ] || fail "the new archive holds $enquiries of $exported enquiries."
else
  enquiries=0
  if inside "$data/inquiries.json"; then
    enquiries="$(tar -xzOf "$archive" "$data/inquiries.json" | grep -c '^    "id":' || true)"
  fi
fi

name="olira-backup-$(date +%Y-%m-%d_%H%M%S).tar.gz"
mv "$archive" "$BACKUP_DIR/$name" || fail "the archive could not be kept as $name."
echo "$(now) OK: wrote $BACKUP_DIR/$name ($(du -h "$BACKUP_DIR/$name" | cut -f1)), $enquiries enquiries from $store"

# for the admin's Overview, written whole or not at all
status="$DATA_DIR/.backup-status-$$"
if printf '{\n  "at": "%s",\n  "enquiries": %s,\n  "archive": "%s"\n}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$enquiries" "$name" > "$status" \
  && mv "$status" "$DATA_DIR/backup-status.json"; then :; else
  rm -f "$status"
  echo "$(now) ERROR: the backup was made, but $DATA_DIR/backup-status.json could not be written, so the admin's Overview cannot show it." >&2
fi

# Prune archives older than RETENTION_DAYS.
find "$BACKUP_DIR" -name 'olira-backup-*.tar.gz' -type f -mtime "+$RETENTION_DAYS" -print -delete \
  | while read -r old; do echo "$(now) pruned $old"; done

# NOTE: this keeps backups on the SAME server. An on-server backup does not survive the loss
# of the account: download the newest archive once a month (CPANEL_DEPLOY.md, "Backups").
