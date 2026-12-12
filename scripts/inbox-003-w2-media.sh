#!/bin/sh
# INBOX-003 W2: real, decodable synthetic media for the UI walk (the W1a walk's
# padded bytes pass the sniff but no browser can draw or play them).
#   scripts/inbox-003-w2-media.sh [dir]     # default ~/.config/inbox-003-w2/media
# 22 JPEG photos (landscape + portrait), one Ogg/Opus voice note (what WhatsApp
# records) and one MP4/AAC audio file, from ffmpeg test sources + macOS `say`.
set -eu
OUT="${1:-$HOME/.config/inbox-003-w2/media}"
mkdir -p "$OUT"
ff() { ffmpeg -hide_banner -loglevel error -y "$@"; }
i=1
while [ $i -le 20 ]; do
  n=$(printf '%02d' $i)
  ff -f lavfi -i "testsrc2=s=1280x960:d=1" -vf "hue=h=$((i * 18))" -frames:v 1 -q:v 5 "$OUT/photo-$n.jpg"
  i=$((i + 1))
done
ff -f lavfi -i "smptehdbars=s=960x1280:d=1" -frames:v 1 -q:v 5 "$OUT/photo-portrait.jpg"
ff -f lavfi -i "mandelbrot=s=1600x1200" -frames:v 1 -q:v 5 "$OUT/photo-wide.jpg"
say -o "$OUT/voice.aiff" "Hello, a table for four at seven tonight please. Thank you."
ff -i "$OUT/voice.aiff" -ac 1 -ar 48000 -c:a libopus -b:a 24k "$OUT/voice.ogg"
ff -i "$OUT/voice.aiff" -ac 1 -c:a aac -b:a 64k -movflags +faststart "$OUT/voice.m4a"
rm -f "$OUT/voice.aiff"
ls -l "$OUT" | awk 'NR>1 {print $5, $9}'
