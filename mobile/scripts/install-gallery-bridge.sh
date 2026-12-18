#!/usr/bin/env bash
set -euo pipefail

MAIN="$(find android/app/src/main/java -name MainActivity.java -print -quit)"
if [[ -z "$MAIN" ]]; then
  echo "MainActivity.java not found"
  exit 1
fi

# Extract the Java package declaration using extended regex to avoid
# shell/sed escaping differences across runner environments.
PKG="$(grep -m1 -E '^package[[:space:]]+' "$MAIN" | sed -E 's/^package[[:space:]]+([^;]+);/\1/')"
if [[ -z "$PKG" || "$PKG" == "$(grep -m1 -E '^package[[:space:]]+' "$MAIN")" ]]; then
  echo "Could not parse Android package declaration in $MAIN"
  exit 1
fi

PKG_DIR="android/app/src/main/java/${PKG//.//}"
mkdir -p "$PKG_DIR"
sed "s/^package com.wisam.share;/package $PKG;/" android-plugin/GalleryBridge.java > "$PKG_DIR/GalleryBridge.java"

python3 - "$MAIN" "$PKG" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
pkg = sys.argv[2]
s = p.read_text()
imp = f"import {pkg}.GalleryBridge;\n"
if imp.strip() not in s:
    pos = s.find(";")
    s = s[:pos + 1] + "\n" + imp + s[pos + 1:]
if "new GalleryBridge(this)" not in s:
    marker = "public class MainActivity extends BridgeActivity {"
    if marker not in s:
        raise SystemExit("Unexpected MainActivity.java structure")
    s = s.replace(
        marker,
        marker + """
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getBridge().getWebView().addJavascriptInterface(new GalleryBridge(this), "AndroidGallery");
    }""",
        1,
    )
p.write_text(s)
PY
