// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Ours: hides the scenery meshes that the layout being raced drives through at a car's height. A
 * track's scenery holds pieces for all its layouts (start gates and their buildings among them),
 * and on some layouts one sits across the road (on t05 medium, a start-gate building at 615 m
 * filled the road). The original's rule for these isn't read; nothing that belongs on the road
 * stands in it between half a metre and three metres up (bridges, arches and signs pass above),
 * so a short ray up from the driving line finds them.
 */

import type { TrackGuide } from "@speed-r/game";
import * as THREE from "three";

/** The ray's start above the road and its length (m), and the spacing of its starts (samples). */
const RAY_FROM = 0.5;
const RAY_LENGTH = 2.5;
const SAMPLE_STEP = 3;

/** Hides the meshes of `scenery` the driving line passes through; returns their names. */
export function hideRoadBlockers(scenery: THREE.Object3D, guide: TrackGuide): string[] {
  scenery.updateMatrixWorld(true);
  const meshes: THREE.Object3D[] = [];
  scenery.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.visible) meshes.push(o);
  });
  const ray = new THREE.Raycaster();
  ray.far = RAY_LENGTH;
  const up = new THREE.Vector3();
  const from = new THREE.Vector3();
  const hidden = new Set<THREE.Object3D>();
  guide.samples.forEach((sample, k) => {
    if (k % SAMPLE_STEP) return;
    up.set(...sample.up);
    from.set(...sample.position).addScaledVector(up, RAY_FROM);
    ray.set(from, up);
    for (const hit of ray.intersectObjects(meshes, false)) hidden.add(hit.object);
  });
  for (const mesh of hidden) mesh.visible = false;
  return [...hidden].map((m) => {
    const names: string[] = [];
    for (let n: THREE.Object3D | null = m; n && n !== scenery; n = n.parent) {
      if (n.name) names.push(n.name);
    }
    return names.slice(0, 3).join(" < ");
  });
}
