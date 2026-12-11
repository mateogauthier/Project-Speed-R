// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nif } from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

const { CycleType, KeyType } = nif;
const timing = (cycle: number, start = 1, stop = 3): nif.AnimationTiming => ({
  cycle,
  frequency: 1,
  phase: 0,
  start,
  stop,
});

/** Turns `v` by a quaternion (x, y, z, w). */
function turn(q: nif.Quat, v: [number, number, number]): [number, number, number] {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  // t = 2 q × v; v' = v + w t + q × t
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx),
  ];
}

describe("NIF animation evaluation", () => {
  it("loops, bounces and clamps the controller's time", () => {
    expect(nif.controllerTime(timing(CycleType.LOOP), 3.5)).toBeCloseTo(1.5);
    expect(nif.controllerTime(timing(CycleType.LOOP), 0.5)).toBeCloseTo(2.5);
    expect(nif.controllerTime(timing(CycleType.REVERSE), 3.5)).toBeCloseTo(2.5);
    expect(nif.controllerTime(timing(CycleType.REVERSE), 5.5)).toBeCloseTo(1.5);
    expect(nif.controllerTime(timing(CycleType.CLAMP), 9)).toBe(3);
    expect(nif.controllerTime(timing(CycleType.CLAMP), 0)).toBe(1);
    // A zero span (the constant visibility controllers) holds the start.
    expect(nif.controllerTime(timing(CycleType.LOOP, 0, 0), 7)).toBe(0);
    // Frequency and phase scale and shift the scene's time first.
    expect(
      nif.controllerTime({ ...timing(CycleType.CLAMP, 0, 10), frequency: 2, phase: 1 }, 2),
    ).toBe(5);
  });

  it("samples linear, constant and quadratic keys", () => {
    const keys = [
      { time: 0, value: 0, inTangent: 0, outTangent: 2 },
      { time: 1, value: 1, inTangent: 0, outTangent: 0 },
    ];
    expect(nif.sampleFloat({ interpolation: KeyType.LINEAR, keys }, 0.25)).toBeCloseTo(0.25);
    expect(nif.sampleFloat({ interpolation: KeyType.CONST, keys }, 0.75)).toBe(0);
    // Hermite: h00·0 + h01·1 + h10·2 at u = 0.5 → 0.5 + 0.25.
    expect(nif.sampleFloat({ interpolation: KeyType.QUADRATIC, keys }, 0.5)).toBeCloseTo(0.75);
    // Outside the keys: the end values.
    expect(nif.sampleFloat({ interpolation: KeyType.LINEAR, keys }, 5)).toBe(1);
    expect(
      nif.sampleBool(
        {
          interpolation: KeyType.CONST,
          keys: [
            { time: 0, value: false },
            { time: 1, value: true },
          ],
        },
        0.99,
      ),
    ).toBe(false);
  });

  it("applies Euler angles X, then Y, then Z", () => {
    // A quarter turn about X takes +Y to +Z; then a quarter turn about Z takes +Z to +Z.
    const q = nif.eulerQuat(Math.PI / 2, 0, Math.PI / 2);
    const v = turn(q, [0, 1, 0]);
    expect(v[0]).toBeCloseTo(0);
    expect(v[1]).toBeCloseTo(0);
    expect(v[2]).toBeCloseTo(1);
    // And +X: unchanged by X, then to +Y by Z.
    const w = turn(q, [1, 0, 0]);
    expect(w[1]).toBeCloseTo(1);
  });

  it("composes texture transforms about the centre", () => {
    const rest: nif.TextureTransform = {
      slot: 0,
      translation: [0, 0],
      scale: [1, 1],
      rotation: 0,
      center: [0.5, 0.5],
    };
    const scroll: nif.UvTrack = {
      kind: "uv",
      timing: timing(CycleType.LOOP, 0, 1),
      slot: 0,
      operation: nif.TextureTransformMember.TRANSLATE_V,
      keys: {
        interpolation: KeyType.LINEAR,
        keys: [
          { time: 0, value: 0 },
          { time: 1, value: 1 },
        ],
      },
    };
    const moved = nif.sampleTextureTransform(rest, [scroll], 0.25);
    expect(moved.translation).toEqual([0, 0.25]);
    expect(nif.textureMatrix(moved)).toEqual([1, -0, 0, 0, 1, 0.25]);
    // A turn keeps the centre in place.
    const [a, b, c, d, e, f] = nif.textureMatrix({ ...rest, rotation: 1.2 });
    expect(a * 0.5 + b * 0.5 + c).toBeCloseTo(0.5);
    expect(d * 0.5 + e * 0.5 + f).toBeCloseTo(0.5);
  });
});

function nifFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return nifFiles(path);
    return name.endsWith(".nif") ? [path] : [];
  });
}

const ANIMATED = ["NiTransformController", "NiVisController", "NiTextureTransformController"];

describe.skipIf(!hasPs2Data)("NIF animation (PS2 data)", () => {
  const files = hasPs2Data
    ? nifFiles(PS2_DATA).filter((p) => {
        const text = readFileSync(p).toString("latin1");
        return ANIMATED.some((t) => text.includes(t));
      })
    : [];

  it("parses every animated file's controllers, interpolators and keys exactly", () => {
    expect(files.length).toBeGreaterThanOrEqual(30);
    const unparsed = new Set<string>();
    for (const path of files) {
      const file = nif.parseNif(readFileSync(path), { platform: "ps2" });
      expect(file.warnings, path).toEqual([]);
      for (const b of file.blocks) if (nif.isUnknown(b)) unparsed.add(b.type);
    }
    // Morphs (two blocks) are the only animation left unparsed.
    expect([...unparsed].filter((t) => t.includes("Controller"))).toEqual([
      "NiGeomMorpherController",
    ]);
  });

  it("starts the rotation keys at the nodes' rest rotations (the key conventions)", () => {
    let euler = 0;
    let eulerMatch = 0;
    let quat = 0;
    let quatMatch = 0;
    const probe: [number, number, number] = [0.3, 0.5, 0.8];
    for (const path of files) {
      const file = nif.parseNif(readFileSync(path), { platform: "ps2" });
      for (const b of file.blocks) {
        if (!("translation" in b) || nif.isUnknown(b)) continue;
        const av = b as nif.NiAVObject;
        // The file's rotation turns a point by its columns 0, 3, 6 / 1, 4, 7 / 2, 5, 8.
        const r = av.rotation;
        const rest = [0, 1, 2].map(
          (i) => r[i * 3]! * probe[0] + r[i * 3 + 1]! * probe[1] + r[i * 3 + 2]! * probe[2],
        );
        for (const track of nif.objectTracks(file.blocks, av)) {
          if (track.kind !== "transform" || !track.rotation || "fixed" in track.rotation) continue;
          const pose = nif.sampleTransform(track, 0);
          const v = turn(pose.rotation!, probe);
          const ok = Math.hypot(v[0] - rest[0]!, v[1] - rest[1]!, v[2] - rest[2]!) < 0.02;
          if ("euler" in track.rotation) {
            euler++;
            if (ok) eulerMatch++;
          } else {
            quat++;
            if (ok) quatMatch++;
          }
        }
      }
    }
    expect(euler).toBeGreaterThan(400);
    expect(eulerMatch / euler).toBeGreaterThan(0.9);
    expect(quat).toBeGreaterThan(0);
    expect(quatMatch / quat).toBeGreaterThan(0.9);
  });

  it("finds the obstacle's three looping glow planes", () => {
    const file = nif.parseNif(readFileSync(join(PS2_DATA, "tracks/generic/models/t99gobs1.nif")), {
      platform: "ps2",
    });
    const planes = file.blocks.filter(
      (b) => "translation" in b && /^pPlane\d$/.test((b as nif.NiAVObject).name ?? ""),
    ) as nif.NiAVObject[];
    expect(planes).toHaveLength(3);
    for (const plane of planes) {
      const tracks = nif.objectTracks(file.blocks, plane);
      const move = tracks.find((t) => t.kind === "transform")!;
      expect(move.timing.cycle).toBe(CycleType.LOOP);
      expect(move.timing.stop).toBeCloseTo(1);
      expect(tracks.find((t) => t.kind === "visibility")).toMatchObject({ keys: true });
    }
  });
});
