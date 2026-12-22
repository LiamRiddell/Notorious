#!/usr/bin/env bash
# Encodes the website's film (site/media/film/trailer.mp4) from the full quality master.
#
# usage: tools/launchMedia/encodeFilm.sh <master.mp4> <output.mp4> [target megabytes, default 8]
#
# Why this exists: the film is the heaviest file on the site, and a browser that is asked to play it
# downloads all of it within about twenty seconds. GitHub Pages serves 100 GB a month softly, so the
# film is cut to a size a launch day can afford (docs/architecture/launch-media.md, "The website film").
#
# What it does: two pass H.264 at the bitrate that makes the file the target size, with the audio copied
# as it is. The result is High profile, yuv420p, 1080p at the master's frame rate, tagged limited range
# BT.709 (matrix, primaries and transfer), with the index at the front (faststart) so it plays while it
# loads. Peak rate is capped at twice the average so a seeking or slow connection is not starved.
# The light gradients and the glass are the hard parts for an encoder, so it uses adaptive
# quantization mode 3 (which spends bits on flat, bright areas), a weaker deblocking filter and the
# slowest preset. Look at the result frame by frame before it goes live (see the document).
set -euo pipefail

master="${1:?usage: encodeFilm.sh <master.mp4> <output.mp4> [target megabytes]}"
output="${2:?usage: encodeFilm.sh <master.mp4> <output.mp4> [target megabytes]}"
megabytes="${3:-8}"
ffmpeg_command="${NOTORIOUS_FFMPEG:-ffmpeg}"
ffprobe_command="${NOTORIOUS_FFPROBE:-ffprobe}"

seconds="$("$ffprobe_command" -v error -show_entries format=duration -of default=nw=1:nk=1 "$master")"
audio_rate="$("$ffprobe_command" -v error -select_streams a:0 -show_entries stream=bit_rate -of default=nw=1:nk=1 "$master")"

# Video rate in kilobits a second: the target bytes over the length, less the audio and one percent for the container.
video_kilobits="$(awk -v mb="$megabytes" -v s="$seconds" -v a="$audio_rate" \
  'BEGIN { printf "%d", ((mb * 1000000 * 8 / s) - a) * 0.99 / 1000 }')"
peak_kilobits=$((video_kilobits * 2))
buffer_kilobits=$((peak_kilobits * 2))
echo "target ${megabytes} MB over ${seconds} s: video ${video_kilobits} kbit/s, peak ${peak_kilobits} kbit/s"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
common=(-i "$master" -map 0:v:0 -c:v libx264 -preset veryslow -profile:v high -level 4.2 -pix_fmt yuv420p
  -b:v "${video_kilobits}k" -maxrate "${peak_kilobits}k" -bufsize "${buffer_kilobits}k"
  -x264-params "aq-mode=3:aq-strength=1.0:deblock=-1,-1:psy-rd=1.0,0.1:keyint=240:min-keyint=24"
  -vf "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv"
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv)

"$ffmpeg_command" -y -v error "${common[@]}" -pass 1 -passlogfile "$work/pass" -an -f null -
"$ffmpeg_command" -y -v error "${common[@]}" -pass 2 -passlogfile "$work/pass" \
  -map 0:a:0 -c:a copy -movflags +faststart "$output"

echo "wrote $output: $(wc -c < "$output") bytes"
