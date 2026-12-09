// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Draws the track's speed-up pads (the layout's SPEEDUP strips, speedup-pads.ts) lying on the road,
 * with the track's pad texture when the extraction has it, else as glowing chevrons (ours). The
 * original (`SRTrackAttachedObjectVisualSpeedup`) draws an 8 × 8 m alpha-tested square per pad and
 * a camera-facing billboard (`level_speedup_billboard`); ours keeps the strip and has no
 * billboard (see docs/gameplay/vehicle-physics.md). Only the pads along the layout being raced
 * are drawn: each strip point takes the up of the nearest driving-line sample, and a strip with
 * any point far from the line belongs to another layout of the network.
 */

import type { TrackLayout, Vec3 } from "@speed-r/formats";
import { PAD_RADIUS, type TrackGuide } from "@speed-r/game";
import * as THREE from "three";

/** Ours: a strip farther than this (m) from the driving line belongs to another layout. */
const ON_LAYOUT = 18;
/** Ours: the strip floats this high over the road, so it never sinks into it. */
const LIFT = 0.06;
/** Ours: one chevron every this many metres along the strip. */
const CHEVRON_EVERY = 3;

function chevronTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(40, 200, 255, 0.35)";
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "rgba(220, 250, 255, 0.95)";
  g.lineWidth = 10;
  g.beginPath();
  g.moveTo(10, 50);
  g.lineTo(32, 16);
  g.lineTo(54, 50);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * With the track's own pad texture (`level_speedup`, `tNNtspd1_colr`, 1 wide × 2 long): ours, it
 * repeats every this many metres along a strip as wide as the pad's trigger, keeping its shape.
 * The original draws it once on an 8 × 8 m square per pad (`0x0045e1f0`), alpha-tested.
 */
const TEXTURE_WIDTH = 2 * PAD_RADIUS;
const TEXTURE_TILE = 2 * TEXTURE_WIDTH;

/**
 * The pads of `layout` along `guide`, as one group of strips: with `texture` (the track's
 * `level_speedup`) cut out by its alpha as the original's, else our glowing chevrons.
 */
export function padMeshes(
  layout: TrackLayout,
  guide: TrackGuide,
  texture?: THREE.Texture,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "speedup-pads";
  // The driving line's samples, indexed by 20 m cells for the nearest-sample lookups.
  const cells = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
  guide.samples.forEach((s, i) => {
    const k = key(s.position[0], s.position[2]);
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(i);
  });
  const nearest = (p: Vec3) => {
    let best = -1;
    let bestD = Infinity;
    const cx = Math.floor(p[0] / 20);
    const cz = Math.floor(p[2] / 20);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const i of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          const q = guide.samples[i]!.position;
          const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
          if (d < bestD) [best, bestD] = [i, d];
        }
      }
    }
    return { sample: best >= 0 ? guide.samples[best]! : null, distance: bestD };
  };
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
  }
  const material = texture
    ? new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide })
    : new THREE.MeshBasicMaterial({
        map: chevronTexture(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
  const halfWidth = texture ? TEXTURE_WIDTH / 2 : PAD_RADIUS * 0.6;
  const tile = texture ? TEXTURE_TILE : CHEVRON_EVERY;
  for (const pad of layout.scenery) {
    if (pad.type !== "SPEEDUP" || pad.path.length < 2) continue;
    const ups = pad.path.map((p) => nearest(p));
    if (ups.some((u) => !u.sample || u.distance > ON_LAYOUT)) continue;
    const positions: number[] = [];
    const uvs: number[] = [];
    let along = 0;
    pad.path.forEach((p, i) => {
      const a = pad.path[Math.max(0, i - 1)]!;
      const b = pad.path[Math.min(pad.path.length - 1, i + 1)]!;
      const forward = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const up = new THREE.Vector3(...ups[i]!.sample!.up);
      const side = new THREE.Vector3()
        .crossVectors(up, forward)
        .normalize()
        .multiplyScalar(halfWidth);
      const base = new THREE.Vector3(...p).addScaledVector(up, LIFT);
      if (i > 0) {
        const q = pad.path[i - 1]!;
        along += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }
      positions.push(...base.clone().add(side).toArray(), ...base.clone().sub(side).toArray());
      uvs.push(0, along / tile, 1, along / tile);
    });
    const index: number[] = [];
    for (let i = 0; i < pad.path.length - 1; i++) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    group.add(new THREE.Mesh(geometry, material));
  }
  return group;
}
