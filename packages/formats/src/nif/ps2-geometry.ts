// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * NiPS2GeometryStreamer: the PS2 build stores the real vertex data of its meshes here, as
 * arrays prepared for upload to the PS2 vector unit. The NiTriStripsData/NiTriShapeData blocks
 * it refers to keep only counts (and, for some car models, generic positions and normals).
 * Layout reverse-engineered for this project; see docs/formats/nif.md.
 */

import type { NifReader, Ref } from "./blocks.ts";

/** Attribute flags in a streamer entry header. Positions are always present. */
export const Ps2Attr = {
  UV: 0x1,
  NORMAL: 0x2,
  COLOR: 0x4,
} as const;

/** Bit in a position's fourth word: the GS "ADC" flag, set when the vertex does not draw. */
const ADC = 0x8000;
/** UV fixed-point scale: 4096 = 1.0. */
const UV_SCALE = 1 / 4096;

export interface Ps2GeometryEntry {
  /** The NiTriStripsData/NiTriShapeData block this geometry belongs to. */
  data: Ref;
  flags: number;
  vertexCount: number;
  /** Header bytes not yet understood, kept for research. */
  unknown: { b3: number; b4: number; b6: number; b7: number; b8: number; b9: number };
  /** xyz per vertex. Vertices are in GS strip order (shared vertices are repeated). */
  positions: Float32Array;
  /** One array of uv pairs per UV set. */
  uvSets: Float32Array[];
  /** xyz per vertex, unit length (approximately). */
  normals: Float32Array | null;
  /** RGBA per vertex, 0..1. */
  colors: Float32Array | null;
  /** Triangle list (indices into this entry's vertices), counter-clockwise. */
  triangles: Uint32Array;
}

export interface NiPS2GeometryStreamer {
  type: "NiPS2GeometryStreamer";
  entries: Ps2GeometryEntry[];
}

const pad128 = (bytes: number) => Math.ceil(bytes / 128) * 128;

export function readPs2GeometryStreamer(r: NifReader): NiPS2GeometryStreamer {
  const count = r.u32();
  const entries: Ps2GeometryEntry[] = [];
  for (let e = 0; e < count; e++) {
    const data = r.ref();
    const flags = r.u8();
    const vertexCount = r.u16();
    const b3 = r.u8();
    const b4 = r.u8();
    const uvSetCount = r.u8();
    const b6 = r.u8();
    const b7 = r.u8();
    const b8 = r.u8();
    const b9 = r.u8();
    if (flags & ~0x7) throw new Error(`streamer entry ${e}: unknown attribute flags ${flags}`);

    // Every array is padded to a multiple of 128 bytes.
    const positions = new Float32Array(vertexCount * 3);
    const drawFlags = new Uint8Array(vertexCount);
    let start = r.pos;
    for (let i = 0; i < vertexCount; i++) {
      positions[i * 3] = r.f32();
      positions[i * 3 + 1] = r.f32();
      positions[i * 3 + 2] = r.f32();
      drawFlags[i] = r.u32() & ADC ? 0 : 1;
    }
    r.pos = start + pad128(vertexCount * 16);

    const uvSets: Float32Array[] = [];
    if (flags & Ps2Attr.UV) {
      for (let s = 0; s < uvSetCount; s++) {
        start = r.pos;
        const uv = new Float32Array(vertexCount * 2);
        for (let i = 0; i < vertexCount * 2; i++) uv[i] = r.i16() * UV_SCALE;
        uvSets.push(uv);
        r.pos = start + pad128(vertexCount * 4);
      }
    }

    let normals: Float32Array | null = null;
    if (flags & Ps2Attr.NORMAL) {
      start = r.pos;
      normals = new Float32Array(vertexCount * 3);
      for (let i = 0; i < vertexCount; i++) {
        normals[i * 3] = r.i8() / 127;
        normals[i * 3 + 1] = r.i8() / 127;
        normals[i * 3 + 2] = r.i8() / 127;
        r.u8(); // meaning unknown (takes a handful of values: 0x40, 0xe0, 0xc0, …)
      }
      r.pos = start + pad128(vertexCount * 4);
    }

    let colors: Float32Array | null = null;
    if (flags & Ps2Attr.COLOR) {
      start = r.pos;
      colors = new Float32Array(vertexCount * 4);
      for (let i = 0; i < vertexCount * 4; i++) colors[i] = r.u8() / 255;
      r.pos = start + pad128(vertexCount * 4);
    }

    if (r.pos > r.length) throw new RangeError(`streamer entry ${e} runs past the block`);
    entries.push({
      data,
      flags,
      vertexCount,
      unknown: { b3, b4, b6, b7, b8, b9 },
      positions,
      uvSets,
      normals,
      colors,
      triangles: stripTriangles(drawFlags),
    });
  }
  return { type: "NiPS2GeometryStreamer", entries };
}

/**
 * Builds a triangle list from GS strip kick flags. Every vertex kicks a triangle with the two
 * before it unless its ADC flag is set; two flagged vertices in a row start a new strip.
 * Winding alternates within a strip (verified against the stored normals).
 */
export function stripTriangles(draws: Uint8Array): Uint32Array {
  const out: number[] = [];
  let k = 0; // position within the current strip
  for (let i = 0; i < draws.length; i++) {
    if (!draws[i] && i + 1 < draws.length && !draws[i + 1]) k = 0;
    if (draws[i] && i >= 2) {
      if (k % 2 === 0) out.push(i - 2, i - 1, i);
      else out.push(i - 1, i - 2, i);
    }
    k++;
  }
  return Uint32Array.from(out);
}
