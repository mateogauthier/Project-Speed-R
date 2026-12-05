// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { VehicleCameraConfig } from "@speed-r/formats";

export interface ChaseTarget {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** 0..1, how much boost is active (widens the field of view). */
  boost: number;
}

const tmp = new THREE.Vector3();
const local = new THREE.Vector3();
const inverse = new THREE.Quaternion();

/**
 * Follow camera driven by a `cameras.xml` entry. The eye and focus offsets are in the car's
 * frame (the car faces −Z). The eye lags behind its target separately along each local axis at
 * the config's `lag` rates, and the camera's up vector follows the car's, so loops and banked
 * turns stay readable.
 *
 * Only the offsets, lag rates and base/boost field of view are used. The meaning of the other
 * fields (`fov_slope`, `fov_exp`, …) isn't established yet.
 */
export class ChaseCamera {
  config: VehicleCameraConfig;
  private readonly eye = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private boost = 0;
  private initialized = false;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    config: VehicleCameraConfig,
  ) {
    this.config = config;
  }

  /** Jumps straight to the target position on the next update (after a respawn, say). */
  snap(): void {
    this.initialized = false;
  }

  update(dt: number, target: ChaseTarget): void {
    const { config } = this;
    const desired = tmp
      .set(...config.eyeOffset)
      .applyQuaternion(target.quaternion)
      .add(target.position);
    if (!this.initialized) {
      this.eye.copy(desired);
      this.up.set(0, 1, 0).applyQuaternion(target.quaternion);
      this.initialized = true;
    } else {
      // Lag per local axis: express the error in the car frame and close each component at its rate.
      inverse.copy(target.quaternion).invert();
      local.copy(desired).sub(this.eye).applyQuaternion(inverse);
      const k = (rate: number) => 1 - Math.exp(-Math.max(rate, 0.01) * dt);
      local.set(local.x * k(config.lag[0]), local.y * k(config.lag[1]), local.z * k(config.lag[2]));
      this.eye.add(local.applyQuaternion(target.quaternion));
      const carUp = tmp.set(0, 1, 0).applyQuaternion(target.quaternion);
      this.up.lerp(carUp, k(4)).normalize();
    }
    this.boost += (target.boost - this.boost) * (1 - Math.exp(-3 * dt));

    const cam = this.camera;
    cam.position.copy(this.eye);
    cam.up.copy(this.up);
    cam.lookAt(
      tmp
        .set(...config.focusOffset)
        .applyQuaternion(target.quaternion)
        .add(target.position),
    );
    const fov = config.fovDegrees + config.fovBoost * this.boost;
    if (cam.fov !== fov || cam.near !== config.near || cam.far !== config.far) {
      cam.fov = fov;
      cam.near = config.near;
      cam.far = config.far;
      cam.updateProjectionMatrix();
    }
  }
}
