// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { VehicleCameraConfig } from "@speed-r/formats";

/*
 * The original game's chase camera, implemented from docs/executable/camera.md (read from
 * SLUS_218.12). Step numbers in the comments refer to that page.
 */

export interface ChaseTarget {
  position: THREE.Vector3;
  /** The car's orientation: mode 1 places the eye with it. */
  quaternion: THREE.Quaternion;
  /**
   * The track's direction at the car (`+0x1dc`): mode 0 places the eye behind the car along it,
   * whatever the car's own heading. Without it, the car's forward is used.
   */
  trackForward?: THREE.Vector3;
  /**
   * What the vector smoother follows in mode 0 (`0x004c47f0`): the ground normal while a wheel or
   * the body touches the road, else the track's up. Without it, the ground plane's normal or the
   * car's up.
   */
  upSource?: THREE.Vector3;
  /** 0..1, how much boost is active (`B` in the field-of-view formula). */
  boost: number;
  /** World velocity; its length widens the field of view. */
  velocity?: THREE.Vector3;
  /** Plane the eye is kept `camera_size` above (a point on it and its unit normal). */
  ground?: { point: THREE.Vector3; normal: THREE.Vector3 };
}

// Constants read from the executable.
/** Rate of the vector smoother, per second (0x005eca10). */
export const SMOOTHER_RATE = 20;
/** Upper limit of the field of view, degrees (0x004c48a0). */
export const MAX_FOV_DEGREES = 120;
/** Largest push the ground clearance applies in one frame (0x004c2740). */
export const MAX_CLEARANCE_PUSH = 10;

// Choices of ours (see "Our implementation" on the page).
/** Frame step the field-of-view blend is evaluated at; the original's frame rate is unconfirmed. */
export const FOV_REFERENCE_STEP = 1 / 60;
/** Below this length a vector counts as zero (the original uses about 3e-38). */
const TINY = 1e-12;

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const prevOffset = new THREE.Vector3();
const idealOffset = new THREE.Vector3();
const forward = new THREE.Vector3();
const side = new THREE.Vector3();
const viewUp = new THREE.Vector3();
const idealEye = new THREE.Vector3();
const carUp = new THREE.Vector3();
const trackAhead = new THREE.Vector3();
const trackBack = new THREE.Vector3();
const trackSide = new THREE.Vector3();
const trackUp = new THREE.Vector3();

/** Normalises in place, or zeroes a vector too short to have a direction. */
function normalizeOrZero(v: THREE.Vector3): THREE.Vector3 {
  const len = v.length();
  return len > TINY ? v.divideScalar(len) : v.set(0, 0, 0);
}

/** `min(baseFov + boostMod·boost + max(0, speed·slope + offset), 120)`. */
export function targetFov(config: VehicleCameraConfig, speed: number, boost: number): number {
  const widen = Math.max(0, speed * config.fovSlope + config.fovOffset);
  return Math.min(config.fovDegrees + config.fovBoost * boost + widen, MAX_FOV_DEGREES);
}

/**
 * Fraction of the remaining field-of-view change covered in `dt`. The original applies
 * `min(fov_base ^ (step · fov_exp), 1)` once per frame; here that per-frame blend is taken at
 * FOV_REFERENCE_STEP and compounded over `dt`, so the response doesn't depend on the frame rate.
 */
export function fovBlend(config: VehicleCameraConfig, dt: number): number {
  const perStep = Math.min(Math.pow(config.fovBase, FOV_REFERENCE_STEP * config.fovExp), 1);
  return 1 - Math.pow(1 - perStep, dt / FOV_REFERENCE_STEP);
}

export class ChaseCamera {
  private current: VehicleCameraConfig;
  /** Committed look-at pose (the rendered camera's eye, focus and up). */
  readonly eye = new THREE.Vector3();
  readonly focus = new THREE.Vector3();
  readonly up = new THREE.Vector3(0, 1, 0);
  /** Smoothed target up (the vector smoother). */
  private readonly smoothedUp = new THREE.Vector3();
  /** Current field of view, degrees. */
  fov: number;
  private cut = true;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    config: VehicleCameraConfig,
  ) {
    this.current = config;
    this.fov = config.fovDegrees;
  }

  get config(): VehicleCameraConfig {
    return this.current;
  }

  /** Switches config without a cut: the camera glides to the new placement (changing camera). */
  set config(config: VehicleCameraConfig) {
    this.current = config;
  }

  /** Switches config with a cut: the next update places the camera directly (look back, respawn). */
  setConfig(config: VehicleCameraConfig, cut: boolean): void {
    this.current = config;
    if (cut) this.snap();
  }

  /** Places the camera directly on the next update (after a respawn, say). */
  snap(): void {
    this.cut = true;
  }

  update(dt: number, target: ChaseTarget): void {
    const config = this.current;
    const cut = this.cut;
    this.cut = false;

    // Vector smoother: the target up follows its source at 20 per second. In mode 1 the target up
    // is the car's own up instead (0x004c39d0).
    carUp.set(0, 1, 0).applyQuaternion(target.quaternion);
    const source = target.upSource ?? target.ground?.normal ?? carUp;
    if (cut || this.smoothedUp.lengthSq() === 0) this.smoothedUp.copy(source);
    else this.smoothedUp.lerp(source, THREE.MathUtils.clamp(dt * SMOOTHER_RATE, 0, 1));
    const targetUp = config.mode === 1 ? carUp : this.smoothedUp;

    // Step 4, live ideal pose (0x004c3a20). Mode 1: the car's pose applied to eye_offset. Mode 0:
    // eye_offset in a frame built from the track's direction and the smoothed up, so the car's
    // spins and rolls (the car-fu moves) don't turn the camera.
    const [ex, ey, ez] = config.eyeOffset;
    if (config.mode === 1) {
      idealEye.set(ex, ey, ez).applyQuaternion(target.quaternion).add(target.position);
    } else {
      if (target.trackForward) trackAhead.copy(target.trackForward);
      else trackAhead.set(0, 0, -1).applyQuaternion(target.quaternion);
      normalizeOrZero(trackSide.crossVectors(trackAhead, this.smoothedUp));
      normalizeOrZero(trackUp.crossVectors(trackSide, trackAhead));
      normalizeOrZero(trackBack.copy(trackAhead)).negate();
      idealEye
        .copy(target.position)
        .addScaledVector(trackSide, ex)
        .addScaledVector(trackUp, ey)
        .addScaledVector(trackBack, ez);
    }
    const carFocus = target.position;
    if (cut) {
      this.eye.copy(idealEye);
      this.focus.copy(carFocus);
      this.up.copy(targetUp);
      this.fov = config.fovDegrees;
    }

    // Step 5: focus offset in the view frame.
    normalizeOrZero(forward.copy(carFocus).sub(idealEye));
    if (forward.lengthSq() === 0) forward.set(0, 0, 1);
    normalizeOrZero(side.crossVectors(this.up, forward));
    normalizeOrZero(viewUp.crossVectors(forward, side));
    const [fx, fy, fz] = config.focusOffset;
    const focus = tmpA
      .copy(carFocus)
      .addScaledVector(side, fx)
      .addScaledVector(viewUp, fy)
      .addScaledVector(forward, fz);

    // Step 8: direction, up and distance lag at their own rates; mode 1 (or a cut) is rigid.
    const rigid = cut || config.mode === 1;
    const rate = (r: number) => (rigid ? 1 : Math.min(r * dt, 1));
    const [lx, ly, lz] = config.lag.map(rate) as [number, number, number];
    prevOffset.copy(this.eye).sub(this.focus);
    idealOffset.copy(idealEye).sub(focus);
    const prevLength = prevOffset.length();
    const distance = prevLength + lz * (idealOffset.length() - prevLength);
    normalizeOrZero(prevOffset);
    normalizeOrZero(idealOffset);
    const direction = normalizeOrZero(prevOffset.lerp(idealOffset, lx));
    const eye = tmpB.copy(focus).addScaledVector(direction, distance);

    // Step 9: keep the eye camera_size above the ground plane, pushing at most 10 per frame.
    if (target.ground) {
      const { point, normal } = target.ground;
      const height = normal.dot(eye) - normal.dot(point) - config.cameraSize;
      const s = THREE.MathUtils.clamp(height, -MAX_CLEARANCE_PUSH, 0);
      eye.addScaledVector(normal, -s);
    }

    // Step 10: commit (non-finite vectors become zero, as in the original).
    const finite = (v: THREE.Vector3) =>
      Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) ? v : v.set(0, 0, 0);
    this.eye.copy(finite(eye));
    this.focus.copy(finite(focus));
    normalizeOrZero(this.up.lerp(targetUp, ly));
    if (this.up.lengthSq() === 0) this.up.set(0, 1, 0);

    // Field of view: widens with speed and boost, blended towards its target.
    if (!cut) {
      const speed = target.velocity?.length() ?? 0;
      const goal = targetFov(config, speed, target.boost);
      this.fov += fovBlend(config, dt) * (goal - this.fov);
    }

    const cam = this.camera;
    cam.position.copy(this.eye);
    cam.up.copy(this.up);
    cam.lookAt(this.focus);
    // three.js takes the vertical field of view, as the original does (step 7).
    if (cam.fov !== this.fov || cam.near !== config.near || cam.far !== config.far) {
      cam.fov = this.fov;
      cam.near = config.near;
      cam.far = config.far;
      cam.updateProjectionMatrix();
    }
  }
}
