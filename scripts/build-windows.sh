#!/usr/bin/env bash
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
destination="${1:-$project/Iniciar_Windows.exe}"
if [[ "$destination" != /* ]]; then destination="$PWD/$destination"; fi
golang="${GO_BIN:-go}"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cp "$project"/launcher/*.go "$project/launcher/go.mod" "$staging/"
mkdir "$staging/payload"
cp -R "$project/launcher/assets" "$staging/"
if [[ -n "${TESTGO_NODE_EXE:-}" ]]; then
  : "${TESTGO_NODE_LICENSE:?Indica el archivo LICENSE oficial de la misma versión de Node.js}"
  runtime_sha=$(sed -n 's/^const nodeSHA256 = "\([0-9a-f]*\)"$/\1/p' "$project/launcher/runtime.go")
  printf '%s  %s\n' "$runtime_sha" "$TESTGO_NODE_EXE" | sha256sum -c
  gzip -cn "$TESTGO_NODE_EXE" > "$staging/assets/node.exe.gz"
  cp "$TESTGO_NODE_LICENSE" "$staging/assets/Node-LICENSE.txt"
fi
python3 "$project/scripts/windows-icon.py" "$staging/assets/test-go.ico" "$staging/test_go_windows_amd64.syso"
cp -R "$project/public" "$project/server" "$staging/payload/"
if [[ -n "${TESTGO_MEDIA_BIN:-}" ]]; then
  : "${TESTGO_MEDIA_SOURCES:?Indica la carpeta con los archivos fuente de FFmpeg y LAME}"
  media="$staging/payload/server/media-tools"
  mkdir -p "$media"
  cp "$TESTGO_MEDIA_BIN"/{ffmpeg.exe,ffprobe.exe,FFmpeg-LGPL-2.1.txt,LAME-COPYING.txt} "$media/"
  cp "$TESTGO_MEDIA_SOURCES"/{ffmpeg-8.1.4.tar.xz,lame_3.100.orig.tar.gz} "$media/"
  cp "$project/scripts/build-media-tools.sh" "$project/server/vendor/FFmpeg.md" "$media/"
fi
if [[ -n "${TESTGO_FFMPEG_JAR:-}" ]]; then
  # FFmpeg ya compilado para Windows (LGPL 3, con LAME) del paquete org.bytedeco:ffmpeg de Maven Central.
  : "${TESTGO_FFMPEG_JAR_SHA1:?Indica la suma SHA-1 publicada en Maven Central para el .jar}"
  printf '%s  %s\n' "$TESTGO_FFMPEG_JAR_SHA1" "$TESTGO_FFMPEG_JAR" | sha1sum -c
  media="$staging/payload/server/media-tools"
  unpack=$(mktemp -d)
  unzip -qq "$TESTGO_FFMPEG_JAR" 'org/bytedeco/ffmpeg/windows-x86_64/*' -d "$unpack"
  mkdir -p "$media"
  for file in "$unpack"/org/bytedeco/ffmpeg/windows-x86_64/*; do
    case "$(basename "$file")" in jni*) ;; *) cp "$file" "$media/" ;; esac
  done
  rm -rf "$unpack"
  cp "$project/server/vendor/FFmpeg-Windows.md" "$media/"
fi
if [[ -n "${TESTGO_WHISPER_BIN:-}" ]]; then
  : "${TESTGO_WHISPER_LICENSE:?Indica la licencia de whisper.cpp}"
  media="$staging/payload/server/media-tools"
  mkdir -p "$media"
  cp "$TESTGO_WHISPER_BIN" "$media/whisper-cli.exe"
  cp "$TESTGO_WHISPER_LICENSE" "$media/whisper.cpp-LICENSE.txt"
  if [[ -n "${TESTGO_WHISPER_AVX2_BIN:-}" ]]; then
    gzip -cn9 "$TESTGO_WHISPER_AVX2_BIN" > "$media/whisper-cli-avx2.exe.gz"
  fi
fi
if [[ -n "${TESTGO_PERFILES_SEED:-}" ]]; then
  # Archivo privado con los correos reales: solo en el instalador personal, nunca en el repositorio.
  cp "$TESTGO_PERFILES_SEED" "$staging/payload/server/perfiles.seed.json"
fi
if [[ -n "${TESTGO_DRIVE_CLIENT_SEED:-}" ]]; then
  # Cliente OAuth de escritorio del creador: solo en el instalador personal, nunca en el repositorio.
  cp "$TESTGO_DRIVE_CLIENT_SEED" "$staging/payload/server/drive-client.seed.json"
fi
cp "$project/package.json" "$project/.env.example" "$staging/payload/"
mkdir -p "$(dirname "$destination")"
cd "$staging"
# Huella del contenido: cada instalador distinto usa su propia carpeta y reemplaza al anterior.
build=$( (cd "$staging" && find payload assets -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) | sha256sum | cut -c1-12)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 "$golang" build -trimpath -buildvcs=false -ldflags="-H=windowsgui -s -w -X main.build=$build" -o "$destination" .
echo "Instalador $destination (contenido $build)"
