// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { HandlingSettings } from "./settings.ts";

/** Principal moments of inertia of the car's box, as the original's handling code keeps them. */
export interface Inertia {
  /** About the car's Z (front to back). */
  roll: number;
  /** About the car's Y (up). */
  yaw: number;
  /** About the car's X (side to side). */
  pitch: number;
}

export function boxInertia(s: HandlingSettings): Inertia {
  const { width, height, length } = s.box;
  return {
    roll: (s.mass * (width * width + height * height)) / 12,
    yaw: (s.mass * (width * width + length * length)) / 12,
    pitch: (s.mass * (height * height + length * length)) / 12,
  };
}

/**
 * The car's rigid body as the handling code sees it. The original works on an ODE body: at the
 * start of a tick it copies the body's pose and velocities (`0x004dc500`), then it adds forces
 * and torques to the body and, in two places, overwrites a velocity; the physics step integrates
 * afterwards. This class is that view, independent of the physics engine: `read` takes the
 * snapshot, the `add*` methods accumulate, and the caller applies the result.
 */
export class HandlingBody {
  readonly position = new THREE.Vector3();
  /** The car's axes in the world: up is local +Y, left is local −X, forward is local −Z. */
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly left = new THREE.Vector3(-1, 0, 0);
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly velocity = new THREE.Vector3();
  readonly angularVelocity = new THREE.Vector3();
  /** Unit direction of motion. At rest it is (1, 0, 0), as ODE's safe normalisation gives. */
  readonly direction = new THREE.Vector3(1, 0, 0);
  speed = 0;

  /** Force and torque accumulated this tick, in the world. */
  readonly force = new THREE.Vector3();
  readonly torque = new THREE.Vector3();
  /** Velocities the handling set directly this tick, to apply before the forces; else null. */
  newVelocity: THREE.Vector3 | null = null;
  newAngularVelocity: THREE.Vector3 | null = null;
  /** An orientation the handling set directly this tick (a guided jump), else null. */
  newRotation: THREE.Quaternion | null = null;
  /** A position the handling set directly this tick (the edge catch, `dBodySetPosition`), else null. */
  newPosition: THREE.Vector3 | null = null;

  /** The body's orientation in the tick's snapshot. */
  readonly rotation = new THREE.Quaternion();

  /** Takes the tick's snapshot and clears the accumulators. */
  read(
    position: THREE.Vector3Like,
    rotation: THREE.QuaternionLike,
    velocity: THREE.Vector3Like,
    angularVelocity: THREE.Vector3Like,
  ): void {
    this.position.copy(position);
    this.rotation.copy(rotation);
    this.velocity.copy(velocity);
    this.angularVelocity.copy(angularVelocity);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.left.set(-1, 0, 0).applyQuaternion(this.rotation);
    this.forward.set(0, 0, -1).applyQuaternion(this.rotation);
    this.speed = this.velocity.length();
    if (this.speed > 0) this.direction.copy(this.velocity).divideScalar(this.speed);
    else this.direction.set(1, 0, 0);
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
    this.newVelocity = null;
    this.newAngularVelocity = null;
    this.newRotation = null;
    this.newPosition = null;
  }

  /**
   * Sets the orientation, as `dBodySetRotation` does: the axes follow at once, and so does what
   * reads them later in the tick.
   */
  setRotation(rotation: THREE.Quaternion): void {
    this.rotation.copy(rotation);
    this.newRotation = rotation.clone();
    this.up.set(0, 1, 0).applyQuaternion(rotation);
    this.left.set(-1, 0, 0).applyQuaternion(rotation);
    this.forward.set(0, 0, -1).applyQuaternion(rotation);
  }

  /** Sets the angular velocity (`dBodySetAngularVel`); later reads in the tick see it. */
  setAngularVelocity(omega: THREE.Vector3): void {
    this.angularVelocity.copy(omega);
    this.newAngularVelocity = omega.clone();
  }

  /** The body's inertia (a box's, principal in the car's axes) applied to `v`, in the world. */
  applyInertia(inertia: Inertia, v: THREE.Vector3): THREE.Vector3 {
    const inverse = this.rotation.clone().invert();
    const local = v.clone().applyQuaternion(inverse);
    local.set(local.x * inertia.pitch, local.y * inertia.yaw, local.z * inertia.roll);
    return local.applyQuaternion(this.rotation);
  }

  /** A vector given in the car's axes (x right, y up, z back), turned into the world. */
  toWorld(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z).applyQuaternion(this.rotation);
  }

  /** World velocity of a point of the body given in the car's axes. */
  pointVelocity(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3()
      .crossVectors(this.angularVelocity, this.toWorld(x, y, z))
      .add(this.velocity);
  }

  /** Adds a force of `magnitude` along `direction` (world) at the centre of mass. */
  addForce(direction: THREE.Vector3, magnitude: number): void {
    this.force.addScaledVector(direction, magnitude);
  }

  /** Adds a force along `direction` (world) at a point given in the car's axes. */
  addForceAt(direction: THREE.Vector3, magnitude: number, x: number, y: number, z: number): void {
    const f = direction.clone().multiplyScalar(magnitude);
    this.force.add(f);
    this.torque.add(this.toWorld(x, y, z).cross(f));
  }

  /** Adds a torque given in the car's axes. */
  addLocalTorque(x: number, y: number, z: number): void {
    this.torque.add(this.toWorld(x, y, z));
  }

  /** The accumulated force and torque must be finite; the original clears both if they aren't. */
  clearIfNotFinite(): void {
    const finite = (v: THREE.Vector3) =>
      Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
    if (!finite(this.force) || !finite(this.torque)) {
      this.force.set(0, 0, 0);
      this.torque.set(0, 0, 0);
    }
  }
}
