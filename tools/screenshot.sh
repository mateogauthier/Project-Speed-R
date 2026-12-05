#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Project Speed-R contributors
#
# Screenshot the asset viewer with headless Chromium (software WebGL), for checking rendering
# changes without a display. The viewer must be running (`pnpm viewer`).
#
#   tools/screenshot.sh <out.png> '<viewer hash>' [width height]
#   tools/screenshot.sh /tmp/mach6.png 'm=game/models/v01_mach6/v01gsrp.glb&view=side'
set -euo pipefail

out=${1:?usage: screenshot.sh <out.png> '<hash>' [width height]}
hash=${2:?missing viewer hash, e.g. 'm=game/models/v01_mach6/v01gsrp.glb&view=iso'}
width=${3:-1400}
height=${4:-850}
browser=$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)
[[ -n $browser ]] || { echo "Chromium or Chrome not found" >&2; exit 1; }
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT

"$browser" --headless=new --no-first-run --user-data-dir="$profile" \
  --use-angle=swiftshader --enable-unsafe-swiftshader \
  --window-size="$width,$height" --virtual-time-budget=25000 \
  --screenshot="$out" "http://localhost:5173/#$hash" 2>/dev/null
echo "$out"
