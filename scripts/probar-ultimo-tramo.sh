#!/usr/bin/env bash
# Diagnóstico: corre Whisper sobre los últimos ~110 s de cada clase ya importada, con las mismas opciones que la
# importación y con variantes, para ver por qué ese tramo final no se transcribe. No cambia nada del repositorio.
set -u
cli=.whisper-bin/whisper-cli
model=.modelos/ggml-small-q5_1.bin
threads=$(nproc)
mkdir -p /tmp/tramos
for audio in biblioteca/Simulacros/*/clase.mp3; do
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$audio")
  start=$(python3 -c "print(max(0,int(float('$dur'))-110))")
  wav=/tmp/tramos/ultimo.wav
  ffmpeg -hide_banner -loglevel error -nostdin -ss "$start" -i "$audio" -map 0:a:0 -vn -t 120 -ac 1 -ar 16000 -c:a pcm_s16le -y "$wav"
  echo "=== $(dirname "$audio") · duración $dur s · tramo desde $start s · wav $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$wav") s"
  for variante in "importacion:-bo 1 -bs 1 -nf -ml 96 -sow" "reintento:-bo 2 -bs 2 -ml 96 -sow" "simple:-bo 1 -bs 1"; do
    nombre=${variante%%:*}; opciones=${variante#*:}
    inicio=$(date +%s)
    # shellcheck disable=SC2086
    timeout 600 "$cli" -m "$model" -f "$wav" -l es -t "$threads" -ng -np -ojf $opciones -of /tmp/tramos/salida >/tmp/tramos/out.txt 2>/tmp/tramos/err.txt
    codigo=$?
    echo "--- $nombre: salida $codigo en $(( $(date +%s)-inicio )) s; json $( [ -f /tmp/tramos/salida.json ] && wc -c </tmp/tramos/salida.json || echo no)"
    tail -c 600 /tmp/tramos/err.txt
    if [ -f /tmp/tramos/salida.json ]; then
      python3 -c "import json;d=json.load(open('/tmp/tramos/salida.json',errors='replace'));t=d.get('transcription',[]);print('segmentos:',len(t));print(' '.join(x.get('text','') for x in t[-3:])[:300])" || echo "JSON ilegible"
    fi
    rm -f /tmp/tramos/salida.json
  done
done
