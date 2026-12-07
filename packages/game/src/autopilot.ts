// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { GameSettings } from "@speed-r/formats";
import type { Vehicle, VehicleControls } from "./vehicle.ts";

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

/** The original AI's settings for a stuck car (`ai_settings_*.xml`, loaded by `0x003f7c80`). */
export interface StuckSettings {
  /** Below this speed the stuck timer runs (`stuck_speed`). */
  speed: number;
  /** Seconds slow before a recovery starts, and the longest a recovery lasts (`stuck_time`). */
  time: number;
  /** Degrees between the nose and the track direction still counted as "along it" (`stuck_cone`). */
  cone: number;
}

/** The stuck settings from an AI settings file, or undefined if a key is missing. */
export function stuckSettings(s: GameSettings): StuckSettings | undefined {
  const [speed, time, cone] = ["stuck_speed", "stuck_time", "stuck_cone"].map((k) => s[k]);
  if (typeof speed !== "number" || typeof time !== "number" || typeof cone !== "number") {
    return undefined;
  }
  return { speed, time, cone };
}

const forward = new THREE.Vector3();
const trackForward = new THREE.Vector3();
const trackUp = new THREE.Vector3();

/** Signed angle (rad) from the car's nose to the track direction, about the track's up; + is right. */
function headingError(vehicle: Vehicle): number {
  const { state, guide } = vehicle;
  const sample = guide.samples[state.guide.index]!;
  trackUp.set(...sample.up);
  trackForward.set(...sample.forward);
  forward.set(0, 0, -1).applyQuaternion(state.quaternion);
  forward.addScaledVector(trackUp, -forward.dot(trackUp));
  if (forward.lengthSq() < 1e-9) return Math.PI;
  forward.normalize();
  const angle = Math.acos(Math.max(-1, Math.min(1, forward.dot(trackForward))));
  // Right of the nose is nose × up.
  return forward.cross(trackUp).dot(trackForward) >= 0 ? angle : -angle;
}

/**
 * `autopilotSteer` with the original AI's stuck recovery (`0x003f80a0`): while the car is slower
 * than `stuck_speed` a timer runs; past `stuck_time`, a car whose nose is outside `stuck_cone` of
 * the track direction steers fully and drives fully, held for up to `stuck_time` while it still
 * points away. There is no teleport. Which way it steers, and whether it reverses, the original
 * takes from its side of the road and where its nose points (the mapping isn't read yet); ours:
 * reverse when facing more than 90° away, and steer towards the track direction.
 */
export class Autopilot {
  private slowTime = 0;
  private recoveryTime = 0;
  private recovery: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

  constructor(
    readonly vehicle: Vehicle,
    readonly stuck?: StuckSettings,
  ) {}

  /** This step's controls. */
  controls(dt: number): VehicleControls {
    const drive = { throttle: 1, brake: 0, steer: autopilotSteer(this.vehicle), boost: false };
    const { stuck, vehicle } = this;
    if (!stuck || vehicle.state.wrecked) {
      this.slowTime = 0;
      this.recoveryTime = 0;
      return drive;
    }
    const error = headingError(vehicle);
    const away = Math.abs(error) > (stuck.cone * Math.PI) / 180;
    if (this.recoveryTime > 0) {
      this.recoveryTime -= dt;
      if (away) return this.recovery;
      this.recoveryTime = 0;
    }
    this.slowTime = Math.abs(vehicle.state.speed) < stuck.speed ? this.slowTime + dt : 0;
    if (this.slowTime > stuck.time && away) {
      this.slowTime = 0;
      this.recoveryTime = stuck.time;
      const reverse = Math.abs(error) > Math.PI / 2;
      this.recovery = {
        throttle: reverse ? 0 : 1,
        brake: reverse ? 1 : 0,
        steer: error >= 0 ? 1 : -1,
        boost: false,
      };
      return this.recovery;
    }
    return drive;
  }
}
