#!/usr/bin/env bash
# Builds the speech clip the noise-gate test plays through the call's microphone chain, so
# the test can show whether pauses and quiet words get muted. This runs when someone starts
# the audio cut-out test without their own recording; a real voice recording is better.
#
# Synthetic (flite, built into ffmpeg) because nobody had to record anything: two voices,
# commas, and pauses of 0.25-1.4 s, which are what a gate's hold time is judged on. Levelled
# to about -26 dBFS (a laptop mic at arm's length) with a faint room hiss, so the noise
# remover has something to remove and the gate does not see pure digital silence in pauses.
#
# Usage: bash e2e/support/make-speech-fixture.sh [out.wav]   (default e2e/.audio/speech.wav)
set -euo pipefail

OUT="${1:-$(dirname "$0")/../.audio/speech.wav}"
mkdir -p "$(dirname "$OUT")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# voice|pause-after-seconds|text
LINES=(
  "slt|0.6|Good afternoon. Thank you for joining the consultation today."
  "rms|0.4|Thanks for having me. I have a few questions about the lease agreement."
  "slt|0.9|Of course. Before we start, can you confirm the date the lease was signed?"
  "rms|0.3|It was signed in March, I think the fifteenth."
  "slt|1.2|All right. And the landlord is asking you to leave before the term ends?"
  "rms|0.5|Yes, he sent a letter last week. He says he needs the unit for his family."
  "slt|0.25|I see, so the question is whether that is allowed under the contract."
  "slt|1.4|Let me read the clause on early termination."
  "rms|0.7|Should I send you a copy of the letter as well?"
  "slt|0.5|Please do, you can upload it to the shared documents during the call."
  "rms|0.9|Okay, I am uploading it now. Can you see it?"
  "slt|0.35|Yes, I have it. Give me a moment to go through it."
  "slt|1.3|The letter gives you thirty days notice, which is shorter than the contract says."
  "rms|0.6|So I do not have to move out yet?"
  "slt|0.4|Not on this notice. We can reply in writing and ask for the proper period."
)

LIST="$WORK/list.txt"
: >"$LIST"
i=0
for line in "${LINES[@]}"; do
  IFS='|' read -r voice pause text <<<"$line"
  ffmpeg -hide_banner -loglevel error -f lavfi -i "flite=voice=${voice}:text='${text}'" \
    -ar 48000 -ac 1 "$WORK/s$i.wav"
  ffmpeg -hide_banner -loglevel error -f lavfi -i "anullsrc=r=48000:cl=mono" -t "$pause" "$WORK/p$i.wav"
  printf "file '%s'\nfile '%s'\n" "$WORK/s$i.wav" "$WORK/p$i.wav" >>"$LIST"
  i=$((i + 1))
done

ffmpeg -hide_banner -loglevel error -f concat -safe 0 -i "$LIST" -ar 48000 -ac 1 "$WORK/speech.wav"
# Speech scaled to -26 dBFS RMS, room hiss (pink) at -62 dBFS mixed under it.
ffmpeg -hide_banner -loglevel error -y -i "$WORK/speech.wav" \
  -f lavfi -i "anoisesrc=color=pink:amplitude=0.0008:sample_rate=48000" \
  -filter_complex "[0:a]loudnorm=I=-26:TP=-3:LRA=11,aresample=48000[s];[s][1:a]amix=inputs=2:duration=first:normalize=0[m]" \
  -map "[m]" -ar 48000 -ac 1 -c:a pcm_s16le "$OUT"

echo "wrote $OUT ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT") s)"
