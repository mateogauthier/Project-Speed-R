// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { VehicleCameraConfig } from "@speed-r/formats";
import {
  ChaseCamera,
  FOV_REFERENCE_STEP,
  MAX_FOV_DEGREES,
  fovBlend,
  targetFov,
  type ChaseTarget,
} from "../src/chase-camera.ts";

/** A made-up config shaped like the disc's (no game values). */
const config = (over: Partial<VehicleCameraConfig> = {}): VehicleCameraConfig => ({
  name: "Test",
  eyeOffset: [0, 2, 5],
  focusOffset: [0, 1, 1],
  lag: [4, 2, 4],
  fovDegrees: 60,
  fovBoost: 6,
  fovSlope: 0.5,
  fovOffset: -10,
  fovBase: 0.25,
  fovExp: 50,
  cameraSize: 1,
  near: 0.1,
  far: 1000,
  selectable: true,
  mode: 0,
  extra: {},
  ...over,
});

const target = (z = 0): ChaseTarget => ({
  position: new THREE.Vector3(0, 0, z),
  quaternion: new THREE.Quaternion(),
  boost: 0,
});

const rig = (c = config()) => new ChaseCamera(new THREE.PerspectiveCamera(), c);

describe("ChaseCamera (docs/executable/camera.md)", () => {
  it("places the eye at eye_offset behind the car on a cut", () => {
    const cam = rig();
    cam.update(1 / 60, target());
    expect(cam.eye.distanceTo(new THREE.Vector3(0, 2, 5))).toBeLessThan(1e-9);
    expect(cam.fov).toBe(60);
    expect(cam.up.toArray()).toEqual([0, 1, 0]);
  });

  it("applies foc_offset in the view frame", () => {
    const cam = rig();
    cam.update(1 / 60, target());
    // forward = normalize(car − eye) = (0, −2, −5)/√29; viewUp is perpendicular to it.
    const fwd = new THREE.Vector3(0, -2, -5).normalize();
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), fwd).normalize();
    const up = new THREE.Vector3().crossVectors(fwd, side).normalize();
    const expected = up.add(fwd);
    expect(cam.focus.distanceTo(expected)).toBeLessThan(1e-6);
  });

  it("stays put behind a parked car", () => {
    const cam = rig();
    for (let i = 0; i < 120; i++) cam.update(1 / 60, target());
    expect(cam.eye.distanceTo(new THREE.Vector3(0, 2, 5))).toBeLessThan(1e-6);
  });

  it("closes the distance at lagr_mul.z per second", () => {
    const cam = rig();
    cam.update(1 / 60, target());
    const before = cam.eye.distanceTo(cam.focus);
    // The car moves 10 ahead; the eye is left behind, so the ideal distance is shorter.
    const dt = 1 / 60;
    cam.update(dt, target(-10));
    const ideal = new THREE.Vector3(0, 2, -5).distanceTo(cam.focus);
    const after = cam.eye.distanceTo(cam.focus);
    expect(after).toBeCloseTo(before + 4 * dt * (ideal - before), 6);
  });

  it("is rigid when mode is 1", () => {
    const cam = rig(config({ mode: 1 }));
    cam.update(1 / 60, target());
    cam.update(1 / 60, target(-10));
    expect(cam.eye.distanceTo(new THREE.Vector3(0, 2, -5))).toBeLessThan(1e-6);
  });

  it("keeps the eye camera_size above the ground plane, at most 10 per frame", () => {
    const cam = rig(config({ cameraSize: 3 }));
    const t = target();
    t.ground = { point: new THREE.Vector3(0, 0, 0), normal: new THREE.Vector3(0, 1, 0) };
    cam.update(1 / 60, t);
    expect(cam.eye.y).toBeCloseTo(3, 6); // eye_offset.y is 2, pushed up to 3

    const deep = rig(config({ cameraSize: 30 }));
    deep.update(1 / 60, t);
    expect(deep.eye.y).toBeCloseTo(12, 6); // 2 + the largest push of 10
  });

  it("follows the track, not the car's spins and rolls, in mode 0", () => {
    const cam = rig();
    const t = target();
    t.trackForward = new THREE.Vector3(0, 0, -1);
    t.upSource = new THREE.Vector3(0, 1, 0);
    cam.update(1 / 60, t);
    // A hyperspin's yaw and a torpedo's roll: the eye stays behind along the track.
    for (let i = 1; i <= 60; i++) {
      t.quaternion.setFromEuler(new THREE.Euler(0, i * 0.3, i * 0.5));
      cam.update(1 / 60, t);
    }
    expect(cam.eye.distanceTo(new THREE.Vector3(0, 2, 5))).toBeLessThan(1e-6);
    expect(cam.up.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);

    // The track turning left a quarter turn takes the eye round with it.
    const turned = rig();
    t.trackForward = new THREE.Vector3(-1, 0, 0);
    turned.update(1 / 60, t);
    expect(turned.eye.distanceTo(new THREE.Vector3(5, 2, 0))).toBeLessThan(1e-6);
  });

  it("places the eye with the car's own pose in mode 1", () => {
    const cam = rig(config({ mode: 1 }));
    const t = target();
    t.trackForward = new THREE.Vector3(0, 0, -1);
    t.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    cam.update(1 / 60, t);
    expect(cam.eye.distanceTo(new THREE.Vector3(5, 2, 0))).toBeLessThan(1e-6);
  });

  it("widens the field of view with speed and boost, up to 120", () => {
    const c = config();
    expect(targetFov(c, 0, 0)).toBe(60); // 0·0.5 − 10 is clamped to 0
    expect(targetFov(c, 40, 0)).toBe(70); // 40·0.5 − 10 = 10
    expect(targetFov(c, 40, 1)).toBe(76);
    expect(targetFov(c, 1000, 1)).toBe(MAX_FOV_DEGREES);
  });

  it("blends the field of view as the original does at the reference step", () => {
    const c = config();
    expect(fovBlend(c, FOV_REFERENCE_STEP)).toBeCloseTo(
      Math.pow(0.25, FOV_REFERENCE_STEP * 50),
      12,
    );
    // Two half steps cover the same ground as one full step.
    const half = fovBlend(c, FOV_REFERENCE_STEP / 2);
    expect(1 - (1 - half) * (1 - half)).toBeCloseTo(fovBlend(c, FOV_REFERENCE_STEP), 12);

    const cam = rig(c);
    const t = target();
    t.velocity = new THREE.Vector3(0, 0, -40);
    cam.update(FOV_REFERENCE_STEP, t); // cut: fov = fov_deg
    cam.update(FOV_REFERENCE_STEP, t);
    expect(cam.fov).toBeCloseTo(60 + fovBlend(c, FOV_REFERENCE_STEP) * 10, 9);
    expect(cam.camera.fov).toBe(cam.fov);
  });

  it("glides to a new config, and cuts when asked", () => {
    const cam = rig();
    cam.update(1 / 60, target());
    const far = config({ eyeOffset: [0, 4, 12] });
    cam.config = far;
    cam.update(1 / 60, target());
    expect(cam.eye.z).toBeGreaterThan(5);
    expect(cam.eye.z).toBeLessThan(12);
    cam.setConfig(far, true);
    cam.update(1 / 60, target());
    expect(cam.eye.distanceTo(new THREE.Vector3(0, 4, 12))).toBeLessThan(1e-9);
  });
});
