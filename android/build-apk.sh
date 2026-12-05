#!/bin/zsh
set -euo pipefail

APP_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
WEB_PROJECT="${WEB_PROJECT:-$(cd "$APP_DIR/../web" && pwd)}"
export PATH="$WEB_PROJECT/.runtime/node/node-v24.14.0-darwin-arm64/bin:$WEB_PROJECT/node_modules/.bin:$PATH"
export JAVA_HOME="${JAVA_HOME:-/Library/Java/JavaVirtualMachines/jdk-17.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"
ANDROID_JAR="$ANDROID_HOME/platforms/android-34/android.jar"

AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

OUT_DIR="${1:-$APP_DIR/../release}"
mkdir -p "$OUT_DIR"
FINAL_APK="$OUT_DIR/Luoyue-MCDevManager-Android-v2.0.4.apk"

echo "[0/6] Building 100% real MCDevManager React UI + API routes for Android..."
(cd "$WEB_PROJECT" && vite build --config android-spa/vite.android.config.ts)

echo "      Copying public static assets (fonts, cookie guides, cube3d materials)..."
WWW_DIR="$APP_DIR/assets/www"
cp "$WEB_PROJECT/public/favicon.svg" "$WWW_DIR/favicon.svg"
cp -R "$WEB_PROJECT/public/cookie-guides" "$WWW_DIR/cookie-guides"
mkdir -p "$WWW_DIR/fonts" "$WWW_DIR/cube3d/font"
cp "$WEB_PROJECT/public/fonts/minecraft-bold.otf" "$WEB_PROJECT/public/fonts/minecraft-regular.otf" "$WEB_PROJECT/public/fonts/minecraft-yen.ttf" "$WEB_PROJECT/public/fonts/minecraft-yen-bold.ttf" "$WWW_DIR/fonts/"
cp -R "$WEB_PROJECT/public/cube3d/materials" "$WWW_DIR/cube3d/materials"
cp -R "$WEB_PROJECT/public/cube3d/overlay-preview" "$WWW_DIR/cube3d/overlay-preview"
cp "$WEB_PROJECT/public/cube3d/font/Minecraft_Ten_Regular.json" "$WEB_PROJECT/public/cube3d/font/Unifont_ASCII_Regular.json" "$WEB_PROJECT/public/cube3d/font/REEJI-TaikoMagicGB-Flash_Regular.json" "$WEB_PROJECT/public/cube3d/font/HYLiLiangHeiJ_Regular.json" "$WWW_DIR/cube3d/font/"

WORK="$APP_DIR/build"
rm -rf "$WORK"
mkdir -p "$WORK/res_compiled" "$WORK/gen" "$WORK/classes" "$WORK/dex"

echo "[1/6] Compiling Android resources (aapt2 compile)..."
"$AAPT2" compile --dir "$APP_DIR/res" -o "$WORK/res_compiled/resources.zip"

echo "[2/6] Linking resources, manifest, and full React SPA assets (aapt2 link)..."
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -A "$APP_DIR/assets" \
  --java "$WORK/gen" \
  --auto-add-overlay \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code 6 \
  --version-name "2.0.4" \
  -o "$WORK/unaligned.apk" \
  "$WORK/res_compiled/resources.zip"

echo "[3/6] Compiling Java sources (javac -> Android bytecode)..."
"$JAVA_HOME/bin/javac" \
  -source 11 -target 11 \
  -encoding UTF-8 \
  -classpath "$ANDROID_JAR" \
  -d "$WORK/classes" \
  $(find "$APP_DIR/src" "$WORK/gen" -name "*.java")

echo "[4/6] Dexing bytecode (d8 --min-api 24)..."
"$D8" \
  --release \
  --min-api 24 \
  --lib "$ANDROID_JAR" \
  --output "$WORK/dex" \
  $(find "$WORK/classes" -name "*.class")

echo "[5/6] Packaging classes.dex & aligning APK (zipalign)..."
cp "$WORK/unaligned.apk" "$WORK/with_dex.apk"
(cd "$WORK/dex" && /usr/bin/zip -q -u "$WORK/with_dex.apk" classes.dex)
"$ZIPALIGN" -f -p 4 "$WORK/with_dex.apk" "$WORK/aligned.apk"

echo "[6/6] Signing APK (v2 + v3)..."
KEYSTORE="$APP_DIR/mcdevmanager-release.keystore"
if [ ! -f "$KEYSTORE" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "${KEYSTORE_PASS:-changeit}" \
    -keypass "${KEYSTORE_PASS:-changeit}" \
    -alias "mcdevmanager" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 9125 \
    -dname "CN=MCDevManager, OU=OpenSource, O=Luoyue, L=Shanghai, S=Shanghai, C=CN" >/dev/null 2>&1
fi

"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "mcdevmanager" \
  --ks-pass "pass:${KEYSTORE_PASS:-changeit}" \
  --key-pass "pass:${KEYSTORE_PASS:-changeit}" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$FINAL_APK" \
  "$WORK/aligned.apk"

rm -f "${FINAL_APK}.idsig"

echo "=== Verifying signed APK ==="
"$APKSIGNER" verify --verbose "$FINAL_APK"
"$AAPT2" dump badging "$FINAL_APK" | head -n 12
ls -lh "$FINAL_APK"
shasum -a 256 "$FINAL_APK"
