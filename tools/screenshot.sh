#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Project Speed-R contributors
#
# Screenshot the asset viewer (or, with PORT=5174, the game) with headless Chromium (software
# WebGL), for checking rendering changes without a display. The app must be running
# (`pnpm viewer` / `pnpm web`).
#
#   tools/screenshot.sh <out.png> '<hash>' [width height]
#   tools/screenshot.sh /tmp/mach6.png 'm=game/models/v01_mach6/v01gsrp.glb&view=side'
#   PORT=5174 BUDGET=60000 tools/screenshot.sh /tmp/drive.png 't=t01&l=short&car=mach_6&go&demo'
#
# BUDGET is the virtual time in ms the page gets before the shot (default 25000). The game
# (port 5174) is served over HTTPS with a development certificate, which is accepted here.
set -euo pipefail

out=${1:?usage: screenshot.sh <out.png> '<hash>' [width height]}
hash=${2:?missing viewer hash, e.g. 'm=game/models/v01_mach6/v01gsrp.glb&view=iso'}
width=${3:-1400}
height=${4:-850}
browser=$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)
[[ -n $browser ]] || { echo "Chromium or Chrome not found" >&2; exit 1; }
port=${PORT:-5173}
scheme=http
[[ $port == 5174 ]] && scheme=https
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT

"$browser" --headless=new --mute-audio --no-first-run --user-data-dir="$profile" \
  --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-certificate-errors \
  --window-size="$width,$height" --virtual-time-budget="${BUDGET:-25000}" \
  --screenshot="$out" "$scheme://localhost:$port/#$hash" 2>/dev/null
echo "$out"
