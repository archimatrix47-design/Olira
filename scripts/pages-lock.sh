# One at a time: a deploy and the nightly refresh both replace the website's pages, and two at once
# cleared each other's half-built folder and left pages without their styles (white-hat SEC-26).
# Read with "." by deploy.sh and nightly-build.sh. The lock is a folder in the app's tmp/, which a
# deploy leaves alone; one older than half an hour is from a run that was cut off and is cleared
# (a deploy or a refresh takes a minute or two).
#
#   pages_lock <app> [seconds]   takes it, waiting up to that long; fails when another run keeps it
#   pages_unlock                 gives it back; does nothing when this run never had it
PAGES_LOCK=""
pages_lock() {
  mkdir -p "$1/tmp"
  _lock="$1/tmp/pages-build.lock" _left="${2:-0}"
  while :; do
    if [ -n "$(find "$_lock" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then
      if rmdir "$_lock" 2>/dev/null; then echo "$(date '+%Y-%m-%d %H:%M:%S') pages: cleared a lock left by a run that was cut off."; fi
    fi
    if mkdir "$_lock" 2>/dev/null; then PAGES_LOCK="$_lock"; return 0; fi
    if [ "$_left" -le 0 ]; then return 1; fi
    sleep "${PAGES_LOCK_STEP:-5}"
    _left=$((_left - ${PAGES_LOCK_STEP:-5}))
  done
}
pages_unlock() {
  if [ -n "$PAGES_LOCK" ]; then rmdir "$PAGES_LOCK" 2>/dev/null || true; fi
  PAGES_LOCK=""
}
