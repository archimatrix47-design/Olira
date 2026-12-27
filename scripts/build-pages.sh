#!/bin/sh
# Builds the pages for a deploy beside the live ones, and puts them in place only when they are
# complete. Until 27 December 2026 a deploy built straight into the folder the website is served
# from: a build that failed left it without its pages (white-hat SEC-17). A failed build now
# changes nothing. Called by deploy.sh, which has loaded Node and set DATA_DIR, UPLOADS_DIR and
# SITE_ENV. The nightly refresh (nightly-build.sh) does the same with folders of its own.
#
#   sh scripts/build-pages.sh ~/olira
set -eu

APP="$(cd "$1" && pwd)"
DIST="$APP/dist" NEXT="$APP/dist-build" OLD="$APP/dist-before"
fail() {
  rm -rf "$NEXT"
  echo "deploy: ERROR: $1 The website keeps the pages it had." >&2
  exit 1
}

cd "$APP"
# a deploy cut off between the two moves below: the old pages come back first
if [ ! -d "$DIST" ] && [ -d "$OLD" ]; then mv "$OLD" "$DIST"; fi
rm -rf "$NEXT" "$OLD"
ASTRO_OUT_DIR="$NEXT" npm run build || fail "the pages could not be built (the reason is above)."
[ -f "$NEXT/index.html" ] && [ -f "$NEXT/sitemap.xml" ] && [ -f "$NEXT/404.html" ] && [ -n "$(ls "$NEXT/_astro" 2>/dev/null)" ] || fail "the build is not complete (no home page, sitemap, 404 page or styles)."
if [ -d "$DIST" ]; then mv "$DIST" "$OLD" || fail "the old pages could not be moved aside."; fi
if ! mv "$NEXT" "$DIST"; then
  if [ -d "$OLD" ]; then mv "$OLD" "$DIST"; fi
  fail "the new pages could not be put in place."
fi
rm -rf "$OLD"
echo "deploy:   pages    built and put in place"
