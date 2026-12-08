// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's circuit geometry for the race rules (`SRTrackCircuit`, see
 * docs/executable/race-rules.md#the-circuit-srtrackcircuit): where the start/finish line is, the
 * lap length, the lap distance and the lap fraction, on a `TrackGuide`.
 *
 * Our guide's pieces come from `layoutPath`, which starts at the piece after the layout's first
 * entry; every layout's entries chain in listed order (the append rule, `0x00462f10`, checked on
 * the data). So guide piece k is entry k's piece-after, entry k's piece-before is our piece
 * k − 1 (mod n), and the original's **start piece** (entry 0's piece-before, `0x00462ed0`) is our
 * **last** piece. Only forward racing is supported: the original's reversed circuits mirror these
 * values, and how the medium layouts with backward entries (t03, t04, t05) toggle the join
 * directions isn't read, so there these are our reading (docs/gameplay/race-flow.md).
 */

import type { TrackGuide } from "./track-guide.ts";

/**
 * The line's driving fraction on the start piece: 0.9, the lap counter's crossing parameter
 * (`0x005ec0b0`, loaded by `0x004d0600`) and, from a second 0.9 in the gp pool (`0x005ebf94`),
 * the lap distance's seed (`0x00462410`) and the lap fraction's offset (`0x004621c0`).
 */
export const LINE_T = 0.9;

/** The original's start piece (entry 0's piece-before, `0x00462ed0`): our last piece. */
export function startPiece(guide: TrackGuide): number {
  return guide.pieces.length - 1;
}

/**
 * One lap's length (`0x004623f0`), measured from the line. Ours: the guide's length. The original
 * adds up each piece's longest enabled lane; our guide has one spline per piece (the layout's
 * branch), the same value when that branch is the longest.
 */
export function lapLength(guide: TrackGuide): number {
  return guide.length;
}

/**
 * The lap distance (`0x00462410`) at guide distance `distance`: 0 at the line (t = `LINE_T` of the
 * start piece), up to the lap length just behind it. On our one-lane pieces that's the guide
 * distance plus (1 − `LINE_T`) of the start piece's length, wrapped to the lap.
 */
export function lapDistance(guide: TrackGuide, distance: number): number {
  const L = lapLength(guide);
  const seed = (1 - LINE_T) * guide.pieces[startPiece(guide)]!.length;
  return (((distance + seed) % L) + L) % L;
}

/**
 * The lap fraction (`0x004621c0`) on guide piece `piece` at driving fraction `t`:
 * (i + t − `LINE_T`) / n, wrapped into [0, 1), with i the entry whose piece-before is the car's
 * piece. Every piece counts 1/n of the lap whatever its length; 0 at the line, just under 1
 * behind it.
 */
export function lapFraction(guide: TrackGuide, piece: number, t: number): number {
  const n = guide.pieces.length;
  const entry = (piece + 1) % n;
  const f = (entry + t - LINE_T) / n;
  return f < 0 ? f + 1 : f;
}
