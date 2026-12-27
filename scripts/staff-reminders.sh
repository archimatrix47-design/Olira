#!/bin/sh
# WO-12: start the staff reminder emails (scripts/staff-reminders.mjs) from cPanel > Cron Jobs, every
# quarter of an hour:
#
#   */15 * * * *  /bin/sh /home/oliraagr/olira/scripts/staff-reminders.sh >> /home/oliraagr/olira-backups/reminders.log
#
# It runs the app's own Node with the app's data folder, as nightly-build.sh does. The live app only:
# the staging copy sends no reminders (the script checks SITE_ENV as well).
#
#   sh scripts/staff-reminders.sh [app]     app defaults to ~/olira
set -eu

HOME_DIR="${REMINDERS_HOME:-$HOME}"
APP="${1:-$HOME_DIR/olira}"
NODEVER="${NODEVER:-20}"
now() { date '+%Y-%m-%d %H:%M:%S'; }
fail() { echo "$(now) reminders: ERROR: $1" >&2; exit 1; }

[ -f "$APP/server.js" ] && [ -f "$APP/package.json" ] || fail "$APP is not the Olira app."
APP="$(cd "$APP" && pwd)"
case "$(basename "$APP")" in
  olira)         DATA="$HOME_DIR/olira-data";         SITE_ENV=production ;;
  olira-staging) DATA="$HOME_DIR/olira-staging-data"; SITE_ENV=staging ;;
  *) fail "$APP is neither ~/olira nor ~/olira-staging." ;;
esac
[ -d "$DATA" ] || fail "the data folder $DATA does not exist."

ACTIVATE="$HOME_DIR/nodevenv/$(basename "$APP")/$NODEVER/bin/activate"
if [ -f "$ACTIVATE" ]; then
  set +u; . "$ACTIVATE"; set -u # CloudLinux's activate reads variables that are not set
fi
command -v node >/dev/null 2>&1 || fail "no Node: set up the app in Setup Node.js App (version $NODEVER)."

cd "$APP"
DATA_DIR="$DATA" SITE_ENV="$SITE_ENV" NODE_ENV=production node scripts/staff-reminders.mjs
