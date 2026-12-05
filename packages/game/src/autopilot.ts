// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { Vehicle } from "./vehicle.ts";

const inverse = new THREE.Quaternion();
const target = new THREE.Vector3();

/**
 * A minimal driver for demos and tests: steers towards the driving line 20 m + 0.4 s ahead,
 * which corrects heading and sideways offset together. Not the game's AI (that comes from
 * `ai_settings_*.xml` in a later phase).
 */
export function autopilotSteer(vehicle: Vehicle): number {
  const { state, guide } = vehicle;
  const lookahead = 20 + Math.abs(state.speed) * 0.4;
  const n = guide.samples.length;
  let i = (state.guide.index + 1) % n;
  for (let k = 0; k < n; k++) {
    const ahead = (guide.samples[i]!.distance - state.guide.distance + guide.length) % guide.length;
    if (ahead >= lookahead) break;
    i = (i + 1) % n;
  }
  target
    .set(...guide.samples[i]!.position)
    .sub(state.position)
    .applyQuaternion(inverse.copy(state.quaternion).invert());
  return Math.max(-1, Math.min(1, Math.atan2(target.x, -target.z) * 3));
}
