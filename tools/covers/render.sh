#!/bin/sh
# Render the cover plates to images/work/ with headless Chrome.
# Needs the dev server running (fonts load over http): python3 -m http.server 4173
set -e
cd "$(dirname "$0")/../.."
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
BASE="${BASE:-http://localhost:4173/tools/covers}"
TMP="$(mktemp -d)"
for id in blends-website traffic-ai meteor-madness blends-app; do
  for spec in "card:1080,1320:" "wide:1600,1000:-wide"; do
    size="$(echo "$spec" | cut -d: -f2)"; suffix="$(echo "$spec" | cut -d: -f3)"
    "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
      --user-data-dir="$TMP/profile" --window-size="$size" --virtual-time-budget=10000 \
      --screenshot="$TMP/$id$suffix.png" "$BASE/$id.html" >/dev/null 2>&1
    sips -s format jpeg -s formatOptions 84 "$TMP/$id$suffix.png" --out "images/work/$id$suffix.jpg" >/dev/null
    echo "images/work/$id$suffix.jpg"
  done
done
rm -rf "$TMP"
