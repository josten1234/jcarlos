#!/bin/bash
# Builds JCarlos.app on macOS. Run: bash macos/build.sh
set -euo pipefail
cd "$(dirname "$0")"

APP="build/JCarlos.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# App icon from icon-1024.png
ICONSET="build/AppIcon.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" icon-1024.png --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" icon-1024.png --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

# Compile the app (uses only the macOS Cocoa and WebKit frameworks)
swiftc -O -framework Cocoa -framework WebKit main.swift -o "$APP/Contents/MacOS/JCarlos"
cp Info.plist "$APP/Contents/Info.plist"

# Ad-hoc signature, so Apple Silicon Macs run it. It is not notarized by Apple.
codesign --force --deep --sign - "$APP"

echo "Built $APP"
