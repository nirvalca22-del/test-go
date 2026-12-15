#!/usr/bin/env bash
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
destination="${1:-$project/TEST-GO_Android.apk}"
if [[ "$destination" != /* ]]; then destination="$PWD/$destination"; fi
tools="${ANDROID_TOOLS:?Indica la ruta de Android build-tools}"
platform="${ANDROID_JAR:?Indica el archivo android.jar}"
compiler="${ECJ_JAR:?Indica el archivo ecj.jar}"
keystore="${TESTGO_KEYSTORE:?Indica el archivo privado para firmar el APK}"
password="${TESTGO_STOREPASS_FILE:?Indica el archivo privado de contraseña de firma}"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging"/{classes,dex,javagen} "$(dirname "$destination")"
cd "$staging"
"$tools/aapt2" compile --dir "$project/android/res" -o resources.zip
"$tools/aapt2" link -I "$platform" --manifest "$project/android/AndroidManifest.xml" --java javagen -o unsigned.apk resources.zip
java -jar "$compiler" -8 -nowarn -d classes -classpath "$platform" "$project/android/MainActivity.java" javagen/pe/testgo/app/R.java
mapfile -d '' classes < <(find classes -name '*.class' -print0)
"$tools/d8" --min-api 23 --lib "$platform" --output dex "${classes[@]}"
zip -qj unsigned.apk dex/classes.dex
"$tools/zipalign" -f 4 unsigned.apk aligned.apk
"$tools/apksigner" sign --ks "$keystore" --ks-pass "file:$password" --v4-signing-enabled false --out "$destination" aligned.apk
"$tools/apksigner" verify "$destination"
