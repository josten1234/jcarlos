#!/bin/bash
# Builds JCarlos.app on macOS. Run: bash macos/build.sh
# Optional: APP_VERSION=1.0.12 sets the version written into the app.
set -euo pipefail
cd "$(dirname "$0")"

APP="build/JCarlos.app"
VERSION="${APP_VERSION:-1.0.0}"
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

# Compile the app for both Apple Silicon and Intel Macs (Cocoa, WebKit, MediaPlayer)
swiftc -O -target arm64-apple-macos11.0 -framework Cocoa -framework WebKit -framework MediaPlayer main.swift -o build/JCarlos-arm64
swiftc -O -target x86_64-apple-macos11.0 -framework Cocoa -framework WebKit -framework MediaPlayer main.swift -o build/JCarlos-x86_64
lipo -create build/JCarlos-arm64 build/JCarlos-x86_64 -output "$APP/Contents/MacOS/JCarlos"

cp Info.plist "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"

# Ad-hoc signature, so Apple Silicon Macs run it. It is not notarized by Apple.
codesign --force --deep --sign - "$APP"

echo "Built $APP version $VERSION"
