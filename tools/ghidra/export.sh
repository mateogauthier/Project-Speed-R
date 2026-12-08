#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Project Speed-R contributors
#
# Headless Ghidra steps for the reverse-engineering loop. Everything is written under
# re-workspace/ (gitignored); never commit it.
#
#   tools/ghidra/export.sh import            create the project and analyse SLUS_218.12 (~2 min)
#   tools/ghidra/export.sh vtables           find the virtual-method tables, create the methods the
#                                            analysis missed, write re-workspace/export/vtables.jsonl
#                                            (changes the project; run before export)
#   tools/ghidra/export.sh export [--no-decompile]
#                                            write strings, functions and decompiled C to
#                                            re-workspace/export/
#
# Needs Ghidra 12.2 with the ghidra-emotionengine-reloaded extension, and the PS2 executable at
# extracted/ps2-raw/SLUS_218.12 (see docs/formats/disc-layout.md). Set GHIDRA_HOME if Ghidra is
# not in /opt/ghidra.
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$ROOT/re-workspace"
# Ghidra rejects project paths with a component starting with '.', so resolve symlinks (e.g. a
# re-workspace linked into a worktree under .claude/) to the real folder.
WS=$(readlink -f "$ROOT/re-workspace")
GHIDRA_HOME=${GHIDRA_HOME:-/opt/ghidra}
HEADLESS="$GHIDRA_HOME/support/analyzeHeadless"
PROJECT=SpeedRacerPS2
mkdir -p "$WS/ghidra" "$WS/logs"

case "${1:-}" in
import)
	"$HEADLESS" "$WS/ghidra" "$PROJECT" \
		-import "$ROOT/extracted/ps2-raw/SLUS_218.12" \
		-processor 'r5900:LE:32:default' \
		-log "$WS/logs/import.log"
	;;
vtables)
	"$HEADLESS" "$WS/ghidra" "$PROJECT" \
		-process SLUS_218.12 -noanalysis \
		-scriptPath "$ROOT/tools/ghidra" \
		-postScript FindVtables.java "$WS/export" \
		-log "$WS/logs/vtables.log"
	;;
export)
	shift
	"$HEADLESS" "$WS/ghidra" "$PROJECT" \
		-process SLUS_218.12 -noanalysis -readOnly \
		-scriptPath "$ROOT/tools/ghidra" \
		-postScript ExportForRE.java "$WS/export" "$@" \
		-log "$WS/logs/export.log"
	;;
*)
	sed -n '2,18p' "$0"
	exit 2
	;;
esac
