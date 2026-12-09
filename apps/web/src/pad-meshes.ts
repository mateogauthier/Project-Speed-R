// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Draws the track's speed-up pads as the original's `SRTrackAttachedObjectVisualSpeedup` does
 * (builder `0x0045e1f0`, shared set-up `0x0045f370`, placement `0x0045ed80`): each pad is a 5 × 5
 * vertex grid with the track's pad texture (`level_speedup`, `tNNtspd1_colr`) once across it,
 * alpha-tested, and a camera-facing billboard (`level_speedup_billboard`, `t99tspdb1_colr`) 5 m
 * wide and 2.5 m tall, 1 m above the pad, 2.5 m along it. A layout's SPEEDUP item holds the
 * grid's 25 points already placed on the road (5 rows of 5, each row along the track), so the
 * grid is drawn from them; the texture's V runs along the rows, mirrored when a row runs against
 * the driving direction (as the original mirrors it on reversed pieces, `0x0045ec50`).
 * Ours: the lift over the road, which way "along" the billboard sits (forward), and the glowing
 * chevrons used when the extraction has no pad texture. Only the pads along the layout being
 * raced are drawn: a pad with any point far from the driving line belongs to another layout.
 */

import type { TrackLayout, Vec3 } from "@speed-r/formats";
import type { TrackGuide } from "@speed-r/game";
import * as THREE from "three";

/** The pad grid's size (`0x0045e1f0`: N = 5). */
const GRID = 5;
/** Ours: a pad farther than this (m) from the driving line belongs to another layout. */
const ON_LAYOUT = 18;
/** Ours: the pad floats this high over the road, so it never sinks into it. */
const LIFT = 0.06;
/** The billboard (`0x0045f370`): width, height, bottom over the pad, and offset along it (m). */
const BILLBOARD_WIDTH = 5;
const BILLBOARD_HEIGHT = 2.5;
const BILLBOARD_BOTTOM = 1;
const BILLBOARD_ALONG = 2.5;

function chevronTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(40, 200, 255, 0.6)";
  g.fillRect(0, 0, 64, 128);
  g.strokeStyle = "rgba(220, 250, 255, 0.95)";
  g.lineWidth = 10;
  for (const y of [30, 70, 110]) {
    g.beginPath();
    g.moveTo(10, y);
    g.lineTo(32, y - 24);
    g.lineTo(54, y);
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

/** The nearest driving-line sample to a point, through a 20 m grid of the samples. */
function sampleFinder(guide: TrackGuide) {
  const cells = new Map<string, number[]>();
  guide.samples.forEach((s, i) => {
    const k = `${Math.floor(s.position[0] / 20)},${Math.floor(s.position[2] / 20)}`;
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(i);
  });
  return (p: Vec3) => {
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
}

/**
 * The pads of `layout` along `guide`: with `texture` (the track's `level_speedup`) and
 * `billboard` (`level_speedup_billboard`) when the extraction has them.
 */
export function padMeshes(
  layout: TrackLayout,
  guide: TrackGuide,
  texture?: THREE.Texture,
  billboard?: THREE.Texture,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "speedup-pads";
  const nearest = sampleFinder(guide);
  const map = texture ?? chevronTexture();
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({
    map,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  if (billboard) billboard.colorSpace = THREE.SRGBColorSpace;
  const signMaterial =
    billboard && new THREE.SpriteMaterial({ map: billboard, alphaTest: 0.5, depthWrite: true });

  for (const pad of layout.scenery) {
    if (pad.type !== "SPEEDUP" || pad.path.length !== GRID * GRID) continue;
    const near = pad.path.map((p) => nearest(p));
    if (near.some((n) => !n.sample || n.distance > ON_LAYOUT)) continue;
    // The rows run along the track: their direction against the driving one decides V's sense.
    const first = pad.path[0]!;
    const rowEnd = pad.path[GRID - 1]!;
    const along = new THREE.Vector3(
      rowEnd[0] - first[0],
      rowEnd[1] - first[1],
      rowEnd[2] - first[2],
    );
    const centre = pad.path[Math.floor((GRID * GRID) / 2)]!;
    const at = near[Math.floor((GRID * GRID) / 2)]!.sample!;
    const forward = new THREE.Vector3(...at.forward);
    const mirrored = along.dot(forward) < 0;

    const positions: number[] = [];
    const uvs: number[] = [];
    pad.path.forEach((p, i) => {
      const row = Math.floor(i / GRID);
      const column = i % GRID;
      const up = near[i]!.sample!.up;
      positions.push(p[0] + up[0] * LIFT, p[1] + up[1] * LIFT, p[2] + up[2] * LIFT);
      const v = column / (GRID - 1);
      uvs.push(row / (GRID - 1), mirrored ? 1 - v : v);
    });
    const index: number[] = [];
    for (let r = 0; r < GRID - 1; r++) {
      for (let c = 0; c < GRID - 1; c++) {
        const k = r * GRID + c;
        index.push(k, k + GRID, k + 1, k + 1, k + GRID, k + GRID + 1);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    group.add(new THREE.Mesh(geometry, material));

    if (signMaterial) {
      const sign = new THREE.Sprite(signMaterial);
      sign.scale.set(BILLBOARD_WIDTH, BILLBOARD_HEIGHT, 1);
      const up = new THREE.Vector3(...at.up);
      sign.position
        .set(...centre)
        .addScaledVector(up, BILLBOARD_BOTTOM + BILLBOARD_HEIGHT / 2)
        .addScaledVector(forward, BILLBOARD_ALONG);
      group.add(sign);
    }
  }
  return group;
}
