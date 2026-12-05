// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nif } from "../src/index.ts";
import { Bytes, hasPs2Data, PS2_DATA } from "./helpers.ts";

const pad128 = (b: Bytes) => {
  while ((b.length - 18) % 128 !== 0) b.u8(0); // arrays start 18 bytes into the block here
  return b;
};

/** One streamer entry with 4 vertices (one strip, 2 triangles), UVs, normals and colours. */
function buildStreamer(): Uint8Array {
  const b = new Bytes().u32(1).i32(7).u8(0x7).u16(4).u8(0, 0, 1, 0, 2, 0, 0);
  const verts = [
    [0, 0, 0, 0x8000],
    [1, 0, 0, 0x8000],
    [0, 1, 0, 0],
    [1, 1, 0, 0],
  ];
  for (const [x, y, z, w] of verts) b.f32(x!).f32(y!).f32(z!).u32(w!);
  pad128(b);
  for (let i = 0; i < 4; i++) b.u16(i * 4096).u16(0x8000); // u = i, v = -8
  pad128(b);
  for (let i = 0; i < 4; i++) b.u8(0, 0, 127, 0x40); // normal +Z
  pad128(b);
  for (let i = 0; i < 4; i++) b.u8(255, 0, 0, 255);
  return pad128(b).build();
}

describe("NiPS2GeometryStreamer", () => {
  it("decodes a synthetic entry", () => {
    const raw = buildStreamer();
    const r = new nif.NifReader(raw, true, [], "ps2");
    const block = nif.readPs2GeometryStreamer(r);
    expect(r.pos).toBe(raw.length);
    const [e] = block.entries;
    expect(e!.data).toBe(7);
    expect([...e!.positions.subarray(9, 12)]).toEqual([1, 1, 0]);
    expect([...e!.uvSets[0]!.subarray(2, 4)]).toEqual([1, -8]);
    expect([...e!.normals!.subarray(0, 3)]).toEqual([0, 0, 1]);
    expect([...e!.colors!.subarray(0, 4)]).toEqual([1, 0, 0, 1]);
    expect([...e!.triangles]).toEqual([0, 1, 2, 2, 1, 3]);
  });

  it("restarts strips at two consecutive non-drawing vertices", () => {
    const tris = nif.stripTriangles(Uint8Array.from([0, 0, 1, 1, 0, 0, 1]));
    expect([...tris]).toEqual([0, 1, 2, 2, 1, 3, 4, 5, 6]);
  });
});

function* nifFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* nifFiles(path);
    else if (/\.(nif|trk)$/i.test(name)) yield path;
  }
}

describe.skipIf(!hasPs2Data)("NiPS2GeometryStreamer (PS2 game data)", () => {
  it("matches the triangle counts of every referenced strips block", () => {
    let entries = 0;
    const mismatches: string[] = [];
    for (const path of nifFiles(PS2_DATA)) {
      const file = nif.parseNif(readFileSync(path), { platform: "ps2" });
      for (const block of file.blocks) {
        if (block.type !== "NiPS2GeometryStreamer" || nif.isUnknown(block)) continue;
        for (const entry of (block as nif.NiPS2GeometryStreamer).entries) {
          entries++;
          const data = file.blocks[entry.data];
          if (data?.type === "NiTriStripsData") {
            const expected = (data as nif.NiTriStripsData).numTriangles;
            if (entry.triangles.length / 3 !== expected) mismatches.push(`${path} #${entry.data}`);
          } else if (data?.type !== "NiTriShapeData") {
            mismatches.push(`${path} #${entry.data}: refers to ${data?.type}`);
          }
        }
      }
    }
    expect(entries).toBeGreaterThan(16000);
    expect(mismatches).toEqual([]);
  });
});

describe.skipIf(!hasPs2Data)("track segments (PS2 game data)", () => {
  it("has one .trk segment record per segment node in every track layout", () => {
    const tracks = ["t01", "t02", "t03", "t04", "t05", "t06"];
    let layouts = 0;
    const surfaces = new Set<number>();
    const vScales = new Set<string>();
    for (const t of tracks) {
      const dir = join(PS2_DATA, "tracks", t, "geo");
      for (const name of readdirSync(dir).filter((n) => n.endsWith(".trk"))) {
        layouts++;
        const trk = nif.parseNif(readFileSync(join(dir, name)), { strict: true });
        const geo = nif.parseNif(readFileSync(join(dir, name.replace(/\.trk$/, ".nif"))));
        const segments = trk.blocks.filter(
          (b): b is nif.SRTrackGeometrySaveExtraData => b.type === "SRTrackGeometrySaveExtraData",
        );
        const nodes = geo.blocks.filter((b) => b.type === "NiLODNode");
        expect(segments.length, name).toBe(nodes.length);
        for (const s of segments) {
          surfaces.add(s.surface);
          vScales.add(`${s.surface}:${s.vScale.toFixed(3)}`);
        }
      }
    }
    expect(layouts).toBe(36);
    expect([...surfaces].sort()).toEqual([1, 2, 3]);
    expect([...vScales].sort()).toEqual(["1:1.667", "2:13.333", "3:13.333"]);
  });
});
