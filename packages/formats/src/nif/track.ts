// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Custom blocks in the game's `.trk` files (NIF containers that sit next to each track layout's
 * baked road mesh in `tracks/tNN/geo/`). See docs/formats/trk.md.
 */

import type { NifReader } from "./blocks.ts";

/** Road surface type of a track segment, selecting one of the track's road textures. */
export const TrackSurface = {
  ROAD: 1,
  START_GRID: 2,
  TUNNEL: 3,
} as const;

/** One per track piece. */
export interface SRTrackPieceSaveData {
  type: "SRTrackPieceSaveData";
  /** Meaning not established yet. */
  values: [number, number];
}

/**
 * One per road segment, in the same order as the segment nodes (`NiLODNode`) in the matching
 * geo `.nif`.
 */
export interface SRTrackGeometrySaveExtraData {
  type: "SRTrackGeometrySaveExtraData";
  /** Segment length in world units. */
  length: number;
  /** Texture V range of the segment × 100 (V is distance along the track / 100). */
  vStart: number;
  vEnd: number;
  /**
   * Texture V repeat factor, applied to the stored V at render time: 1.667 on road segments,
   * 13.333 on start-grid and tunnel segments (×8, matching their 512×64 textures against the
   * 512×512 road texture).
   */
  vScale: number;
  /** Distance offset within the piece (not established yet). */
  offset: number;
  surface: number;
}

export function readTrackPiece(r: NifReader): SRTrackPieceSaveData {
  return { type: "SRTrackPieceSaveData", values: [r.f32(), r.f32()] };
}

export function readTrackGeometry(r: NifReader): SRTrackGeometrySaveExtraData {
  return {
    type: "SRTrackGeometrySaveExtraData",
    length: r.f32(),
    vStart: r.f32(),
    vEnd: r.f32(),
    vScale: r.f32(),
    offset: r.f32(),
    surface: r.u8(),
  };
}
