#!/bin/sh
# WO-33 (the nightly refresh WO-15 needs): rebuild the pages once a night from what the
# teams saved that day, so search engines and AI assistants read the catalogue as it is
# now, not as it was at the last deploy. Install as a daily cron job (cPanel > Cron Jobs):
#
#   0 4 * * *  /bin/sh /home/oliraagr/olira/scripts/nightly-build.sh >> /home/oliraagr/olira-backups/nightly.log
#
# (successes go to the log; errors still reach cron's mail.) The backup runs at 03:15, so
# the two never share the night's memory.
#
#   One at a time   a second run while one is going stops at once (a lock folder in the
#                   app's tmp/, which a deploy leaves alone); a lock older than three hours
#                   is from a run that was cut off and is cleared.
#   Only if needed  it builds when the data the pages are made from has changed since the
#                   last good build (DATA_FILES below, the files src/lib/site-data.ts reads),
#                   when a certificate has ended since (WO-15: its name leaves the pages the
#                   night after), or when that build is a week old.
#   Keeps the old   it builds into dist-next; only a complete build replaces dist, so a build
#   pages on fail   that fails or is cut off leaves the site as it was, and cron mails why.
#   Then            IndexNow, for the live site only (scripts/indexnow.mjs).
#   Says it ran     every good run, a night without news too, notes the moment in the data
#                   folder's nightly-status.json: the teams' product screens then say
#                   "Search engines see this from tomorrow" (lib/health.js).
#
#   sh scripts/nightly-build.sh [app]     app defaults to ~/olira; ~/olira-staging builds staging
#   NIGHTLY_FORCE=1 sh scripts/nightly-build.sh      build even when nothing changed
#   NIGHTLY_TODAY=2026-12-27                         another day, for the tests
#
# NODEVER must match the version chosen for the app in Setup Node.js App (as in deploy.sh).
set -eu

HOME_DIR="${NIGHTLY_HOME:-$HOME}"
APP="${1:-$HOME_DIR/olira}"
NODEVER="${NODEVER:-20}"
# the data files the pages are built from: keep in step with src/lib/site-data.ts (test/nightly-build.test.js checks)
DATA_FILES="products.json packaging-products.json packaging-3d.json certifications.json partners.json contact-details.json social-links.json work-week.json"

now() { date '+%Y-%m-%d %H:%M:%S'; }
fail() {
  echo "$(now) nightly: ERROR: $1 The pages were not changed." >&2
  exit 1
}

[ -f "$APP/server.js" ] && [ -f "$APP/package.json" ] || fail "$APP is not the Olira app."
APP="$(cd "$APP" && pwd)"
case "$(basename "$APP")" in
  olira)         DATA="$HOME_DIR/olira-data";         SITE_ENV=production ;;
  olira-staging) DATA="$HOME_DIR/olira-staging-data"; SITE_ENV=staging ;;
  *) fail "$APP is neither ~/olira nor ~/olira-staging." ;;
esac
[ -d "$DATA" ] || fail "the data folder $DATA does not exist."

DIST="$APP/dist" NEXT="$APP/dist-next" OLD="$APP/dist-old"
mkdir -p "$APP/tmp"
LOCK="$APP/tmp/nightly-build.lock" STAMP="$APP/tmp/nightly-build.stamp"

# --- one at a time ---
if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +180 2>/dev/null)" ]; then
  rmdir "$LOCK" 2>/dev/null || true
  echo "$(now) nightly: cleared a lock left by a run that was cut off."
fi
mkdir "$LOCK" 2>/dev/null || fail "another nightly build is still running; this one stops."
trap 'rm -rf "$NEXT" "$OLD"; rmdir "$LOCK" 2>/dev/null || true' EXIT
trap 'exit 1' HUP INT TERM

# --- only when needed ---
# the certificates that have ended by now, by their last day (over at midnight UTC, as lib/certificates.js counts)
ended() {
  [ -f "$DATA/certifications.json" ] || return 0
  tr ',{}' '\n\n\n' < "$DATA/certifications.json" | sed -n 's/.*"validUntil"[^"]*"\([0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]\)".*/\1/p' | awk -v today="${NIGHTLY_TODAY:-$(date -u '+%Y-%m-%d')}" '$0 < today' | sort
}
fingerprint() {
  ended
  for f in $DATA_FILES; do
    if [ -f "$DATA/$f" ]; then printf '%s ' "$f"; cksum < "$DATA/$f"; else echo "$f none"; fi
  done
}
# this run went well: the staff screens read it (a note that cannot be written changes nothing else)
ran() {
  note="$DATA/.nightly-status-$$"
  if printf '{\n  "at": "%s"\n}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" 2>/dev/null > "$note" && mv "$note" "$DATA/nightly-status.json"; then :; else
    rm -f "$note"
    echo "$(now) nightly: $DATA/nightly-status.json could not be written, so the product screens cannot say the pages follow overnight." >&2
  fi
}
print="$(fingerprint | cksum)"
week_old="$(find "$STAMP" -maxdepth 0 -mtime +6 2>/dev/null || true)"
if [ -z "${NIGHTLY_FORCE:-}" ] && [ -f "$DIST/index.html" ] && [ -f "$STAMP" ] && [ -z "$week_old" ] && [ "$(cat "$STAMP")" = "$print" ]; then
  echo "$(now) nightly: nothing changed since the last build."
  ran
  exit 0
fi

# --- Node, as the deploy loads it ---
ACTIVATE="$HOME_DIR/nodevenv/$(basename "$APP")/$NODEVER/bin/activate"
if [ -f "$ACTIVATE" ]; then
  set +u; . "$ACTIVATE"; set -u # CloudLinux's activate reads variables that are not set
fi
command -v node >/dev/null 2>&1 || fail "no Node: set up the app in Setup Node.js App (version $NODEVER)."
# cron jobs have the same cap on address space as the deploy: see wasm_fit in deploy.sh
ulimit -v "$(ulimit -H -v)" 2>/dev/null || true
if node --disable-wasm-trap-handler -e 0 2>/dev/null; then
  NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--disable-wasm-trap-handler"; export NODE_OPTIONS
fi

# --- build beside the live pages, then swap ---
cd "$APP"
rm -rf "$NEXT" "$OLD"
log="$APP/tmp/nightly-build.log"
if ! DATA_DIR="$DATA" UPLOADS_DIR="$APP-uploads" SITE_ENV="$SITE_ENV" ASTRO_OUT_DIR="$NEXT" nice -n 10 node node_modules/astro/astro.js build > "$log" 2>&1; then
  tail -n 20 "$log" >&2
  fail "the build failed (the last lines are above, all of it in $log)."
fi
node scripts/precompress.mjs "$NEXT" >> "$log" 2>&1 || fail "the pages were built but could not be compressed (see $log)."
[ -f "$NEXT/index.html" ] && [ -f "$NEXT/sitemap.xml" ] && [ -f "$NEXT/404.html" ] || fail "the build is not complete (no home page, sitemap or 404 page)."
if [ -d "$DIST" ]; then mv "$DIST" "$OLD" || fail "the old pages could not be moved aside."; fi
if ! mv "$NEXT" "$DIST"; then
  [ -d "$OLD" ] && mv "$OLD" "$DIST"
  fail "the new pages could not be put in place; the old ones are back."
fi
rm -rf "$OLD"
echo "$print" > "$STAMP"
echo "$(now) nightly: rebuilt the pages from $DATA ($SITE_ENV)."
ran

# search engines hear about the live site only, and a failed ping changes nothing
if [ "$SITE_ENV" = production ]; then node scripts/indexnow.mjs || echo "$(now) nightly: IndexNow did not answer; the pages are rebuilt all the same." >&2; fi
exit 0
