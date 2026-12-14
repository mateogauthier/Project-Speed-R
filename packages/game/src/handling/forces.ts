// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The forces of the original's handling update, one function per section of
 * docs/executable/vehicle-handling.md (each cites the original function it follows). They read
 * the tick's snapshot of the body and add to its force and torque; `Handling.update` calls them
 * in the original's order, which matters: the side friction and the align force work on the
 * force accumulated before them.
 */

import * as THREE from "three";
import { engineOutput } from "./engine.ts";
import type { Handling } from "./handling.ts";
import type { HandlingSettings } from "./settings.ts";

const WORLD_UP = new THREE.Vector3(0, 1, 0);

const clamp01 = (x: number) => (x > 0 ? Math.min(x, 1) : 0);

/** Start of wheel `i`'s ray, in the car's axes (x right, y up, z back). */
export function wheelAnchor(s: HandlingSettings, i: number): [number, number, number] {
  return [
    i % 2 === 0 ? -s.wheelOffsetWidth : s.wheelOffsetWidth,
    -s.wheelOffsetHeight - s.suspensionOffset,
    i < 2 ? -s.wheelOffsetLength : s.wheelOffsetLength,
  ];
}

/** Where wheel `i`'s downforce is applied, in the car's axes. */
export function wheelPosition(s: HandlingSettings, i: number): [number, number, number] {
  const [x, , z] = wheelAnchor(s, i);
  return [x, -s.wheelOffsetHeight, z];
}

/** Car below the track surface by more than this: gravity points straight down. */
const GRAVITY_BELOW_TRACK = -2;

/** Gravity along a blend of the world's down and the track's down (`0x004e0a70`). */
export function gravity(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const fromTrack = body.position.clone().sub(st.trackPoint);
  if (fromTrack.length() > s.downforceGravityMaxDistance || st.jumpRefused) st.gravityBlend = 0;
  if (st.grounded) {
    if (st.trackUp.dot(fromTrack) < GRAVITY_BELOW_TRACK) st.gravityBlend = 0;
    else {
      const max = s.downforceGravityMaxSpeed;
      st.gravityBlend = clamp01((body.speed - max) / (max - s.downforceGravityMinSpeed));
    }
  }
  // Not normalised, as in the original; kept for the edge catch (`+0x46c`).
  const up = st.gravityUp.copy(WORLD_UP).lerp(st.trackUp, st.gravityBlend);
  body.addForce(up, -s.standardGravity * s.mass);
  const wheelsDown = st.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0);
  if (!st.bodyContact && wheelsDown < 2 && !st.edgeLock) body.addForce(up, -s.fakeGravity * s.mass);
}

/** No spring force when the road is steeper than this to the wheel's axis (cos of the angle). */
const SUSPENSION_MAX_COS = -0.5;

/** One spring and damper per wheel ray, quadratic in the compression (`0x004debc0`). */
export function suspension(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const length = s.suspensionLength;
  for (let i = 0; i < 4; i++) {
    const wheel = st.wheels[i]!;
    if (!(wheel.distance < length)) continue;
    const compression = (length - wheel.distance) / length;
    const cos = -wheel.normal.dot(body.up);
    if (cos > SUSPENSION_MAX_COS) continue;
    const inverse = -1 / cos;
    const [x, y, z] = wheelAnchor(s, i);
    // The original adds the world-space down vector to the local anchor: exact for an upright car.
    const velocity = body.pointVelocity(
      x - compression * body.up.x,
      y - compression * body.up.y,
      z - compression * body.up.z,
    );
    const closing = wheel.normal.dot(velocity) * inverse;
    const damping = closing < 0 ? s.suspensionDampingCompression : s.suspensionDampingRelaxation;
    const acceleration =
      inverse * s.suspensionStiffness * compression * compression - damping * closing;
    body.addForceAt(body.up, acceleration * s.mass, x, y, z);
  }
}

const DOWNFORCE_MIN_SPEED = 0.1;

/**
 * Speed-dependent push onto the road at each wheel (`0x004df890`): on the ground, or with a body
 * contact in the grind strip and none on the roof; never while locked to the edge.
 */
export function downforce(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!(st.stripByBody && !st.roofContact) && !st.grounded) return;
  if (st.edgeLock || !(body.speed > DOWNFORCE_MIN_SPEED)) return;
  let force = Math.min(s.downforceRate * body.speed, s.downforceMax) * s.mass;
  for (let i = 0; i < 4; i++) {
    // The factor stays for the wheels after an airborne one, as in the original.
    if (!st.wheels[i]!.grounded) force *= s.downforceWheelOffGround;
    body.addForceAt(body.up, -force, ...wheelPosition(s, i));
  }
}

/** Acceleration of the push a boost starts with. */
const BOOST_KICK = 20;
/** The thrust fades from full, at this much below level 1's speed limit, to nothing at the current limit. */
const BOOST_FADE_START = 10;

/** The boost's opening push and its thrust (`0x004e23f0`, `0x004df2f0`). */
export function boostThrust(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (st.boostKick > 0) {
    st.boostKick -= h.dt;
    body.addForce(st.thrust, BOOST_KICK * s.mass);
  }
  // The speed-up's second timer runs down every tick (0x004d8fe0).
  st.speedupFlash -= h.dt;
  const pad = st.speedupTime > 0;
  if (pad) st.speedupTime = Math.max(0, st.speedupTime - h.dt);
  if ((st.boostLevel === 0 && !pad) || !(body.speed < st.speedLimit)) return;
  const from = s.boostMaxSpeed[0] - BOOST_FADE_START;
  const fade = clamp01(1 - (body.speed - from) / (st.speedLimit - from));
  if (st.boostLevel > 0) {
    body.addForce(st.thrust, st.boostLevel * s.mass * fade * s.boostAccelerationForce);
  }
  // A speed-up pad adds m · speedup_square_acceleration · f the same way (0x004e23f0).
  if (pad) body.addForce(st.thrust, s.mass * fade * s.speedupSquareAcceleration);
}

const BRAKE_THROTTLE = 0.5;
const BRAKE_DECELERATION = 20;
/** The brake reaches full strength at 1 / this speed. */
const BRAKE_SPEED_FACTOR = 0.05;
const BRAKE_SLIDE_SPEED = 150;

/** Throttle against the motion brakes (`0x004def70`). */
export function brake(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!st.grounded) return;
  const opposing = st.reversing ? h.throttle > BRAKE_THROTTLE : h.throttle < -BRAKE_THROTTLE;
  if (!opposing) return;
  if (body.speed > BRAKE_SLIDE_SPEED) st.sliding = true;
  const strength = Math.min(BRAKE_SPEED_FACTOR * body.speed, 1);
  body.addForce(body.direction, -BRAKE_DECELERATION * s.mass * strength);
}

/** Below this speed, with no throttle, the car is stopped dead. */
const STOP_SPEED = 0.2;

/**
 * Constant drag along the motion (`0x004de030`). The slipstream factor isn't modelled yet. Ours:
 * with the clutch out (on the grid) the car also stops dead with the throttle open, standing in
 * for the original's body, which is disabled there.
 */
export function linearFriction(h: Handling): void {
  const { settings: s, body } = h;
  if (body.speed < STOP_SPEED && (h.throttle <= 0 || !h.engine.engaged)) {
    body.newVelocity = new THREE.Vector3();
    return;
  }
  const deceleration = Math.min((s.mass * body.speed) / h.dt, Math.max(s.frictionLinear, 0));
  body.addForce(body.direction, -deceleration * s.mass);
}

/** The steering reaches full effect at this speed. */
const STEERING_FULL_SPEED = 5;
const STEERING_GRIND_STRIP_BONUS = 0.25;
const STEERING_AIR_FACTOR = 0.25;
/** At a standstill the steering opens the throttle by this share of itself, so the car can turn. */
const STEERING_THROTTLE = 0.5;

/** Steering sets the yaw rate directly; it isn't a torque (`0x004dff60`). */
export function steering(h: Handling): void {
  const { settings: s, state: st, body } = h;
  let effect = body.speed / STEERING_FULL_SPEED;
  if (st.inStrip) effect += STEERING_GRIND_STRIP_BONUS;
  if (body.speed < STEERING_FULL_SPEED && h.throttle === 0) {
    h.throttle = Math.abs(h.input.steering) * STEERING_THROTTLE;
  }
  let turn = st.steeringAuthority * clamp01(effect) * h.input.steering;
  if (st.reversing) turn = -turn;
  let yawRate = turn * s.steeringTurningCircle;
  if (!st.grounded) yawRate *= STEERING_AIR_FACTOR;
  const spin = body.angularVelocity;
  body.newAngularVelocity = spin.clone().addScaledVector(body.up, yawRate - spin.dot(body.up));
  if (!st.grounded) return;
  body.addForce(body.direction, s.mass * s.steeringSlowdownFactor * Math.abs(turn));
  body.addLocalTorque(0, 0, -s.steeringRollAmount * turn * h.inertia.roll);
  body.addForce(st.trackRight, -s.mass * s.steeringStrafeAmount * turn);
}

/** Above this speed, throttle against the motion doesn't push backwards. */
const REVERSE_THRUST_MAX_SPEED = 20;

/** The engine's force along the car's forward (`0x004dee40`). */
export function traction(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!st.grounded) return;
  const output = engineOutput(h.engine, s.engine, h.throttle);
  // The original divides by the wheel radius as written in the settings (before scaling).
  const force = (output * s.scale) / (s.wheelRadius / s.scale);
  if (h.throttle < 0) {
    if ((st.reversing || body.speed < REVERSE_THRUST_MAX_SPEED) && output < 0) {
      body.addForce(body.forward, force);
    }
  } else if (output > 0) body.addForce(body.forward, force);
}

/** No nose alignment with more steering than this. */
const ALIGN_MAX_STEERING = 0.95;

/** A yaw torque that turns the nose towards the track ahead (inside `0x004e23f0`). */
export function noseAlignment(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!st.wheels[0].grounded || !st.wheels[1].grounded) return;
  if (!(body.speed > 2 * s.slideMinSpeed) || Math.abs(h.input.steering) > ALIGN_MAX_STEERING) {
    return;
  }
  const zone = st.boostLevel === 4;
  const force = zone ? s.zoneTrackalignAlignForce : s.trackalignAlignmentForce;
  const damping = zone ? s.zoneTrackalignDampingFactor : s.trackalignDampeningFactor;
  const error = body.left.dot(st.targetForward) * body.speed;
  const yaw = body.angularVelocity.dot(body.up);
  body.addLocalTorque(0, (error * force - damping * yaw) * h.inertia.yaw, 0);
}

/** Rates below this aren't damped. */
const ANGULAR_DAMPING_MIN_RATE = 0.2;
/** Divisors of `friction_angular_dampening` per axis (constants at `0x005ebfc4`…). */
const ANGULAR_DAMPING_PITCH = 318.75;
const ANGULAR_DAMPING_YAW = 340.3333;
const ANGULAR_DAMPING_ROLL = 59.0831;

/** Damping torque about each of the car's axes (`0x004ddee0`). */
export function angularDamping(h: Handling): void {
  const { settings: s, body, inertia } = h;
  const spin = body.angularVelocity;
  const k = s.frictionAngularDampening;
  // Rates about the car's X, Y and Z (right, up, back).
  const x = -spin.dot(body.left);
  const y = spin.dot(body.up);
  const z = -spin.dot(body.forward);
  if (Math.abs(x) > ANGULAR_DAMPING_MIN_RATE) {
    body.addLocalTorque((-inertia.pitch * x * k) / ANGULAR_DAMPING_PITCH, 0, 0);
  }
  if (Math.abs(y) > ANGULAR_DAMPING_MIN_RATE) {
    body.addLocalTorque(0, (-inertia.yaw * y * k) / ANGULAR_DAMPING_YAW, 0);
  }
  if (Math.abs(z) > ANGULAR_DAMPING_MIN_RATE) {
    body.addLocalTorque(0, 0, (-inertia.roll * z * k) / ANGULAR_DAMPING_ROLL);
  }
}

/**
 * The tyres' sideways grip: the force that would cancel the sideways velocity in one tick, up to
 * `friction_side` (`0x004de120`). Returns whether it reached that limit.
 */
export function sideFriction(h: Handling): boolean {
  const { settings: s, state: st, body } = h;
  if (!st.grounded || !st.wasGrounded) return false;
  const sideways = new THREE.Vector3().crossVectors(st.groundNormal, body.forward).normalize();
  let force = sideways.dot(body.force) + (s.mass * sideways.dot(body.velocity)) / h.dt;
  const saturated = Math.abs(force) >= s.frictionSide;
  if (saturated) force = s.frictionSide * Math.sign(force);
  body.addForce(body.left, -force);
  return saturated;
}

/** A drift: runs on the ticks where the side friction is at its limit (`0x004e0e90`). */
export function drift(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const lateral = body.velocity.dot(body.left);
  const slip = body.speed > 0 ? Math.abs(lateral / body.speed) : 0;
  // Per tick, with no time step: as in the original.
  st.driftAmount += Math.abs(lateral * slip) / s.driftToSlideRate;
  if (slip < s.driftMinAngle) st.driftAmount = 0;
  st.driftAmount = Math.min(st.driftAmount, slip * s.driftAmountAngleLimit);
  if (
    slip > s.driftMaxAngle ||
    (slip > s.driftIntoSlideAngle && st.driftAmount > s.driftIntoSlideTime)
  ) {
    st.sliding = true;
  }
  alignForce(h, clamp01(st.driftAmount), false);
  body.addLocalTorque(0, 0, s.driftRollAmount * lateral * h.inertia.roll);
}

/** The align force has no limit at boost level 4 (the zone). */
const ZONE_ALIGN_FORCE = 1e6;

/**
 * Cancels the car's speed across the track (`0x004e0660`). While drifting (`always` false) it
 * only acts on motion away from the side the track turns to.
 */
export function alignForce(h: Handling, weight: number, always: boolean): void {
  const { settings: s, state: st, body } = h;
  if (!st.grounded) return;
  const limit = st.boostLevel === 4 ? ZONE_ALIGN_FORCE : s.slidingAlignForce;
  const across = st.trackRight.dot(body.velocity) + (h.dt * st.trackRight.dot(body.force)) / s.mass;
  if (!always && across * st.turnSide > 0) return;
  const force = Math.max(-limit, Math.min(limit, (s.mass * across) / h.dt));
  body.addForce(st.trackRight, -force * weight);
}

const SLIDE_DRAG_MIN_SPEED = 38;
/** After this long in a slide the drag is `SLIDE_DRAG_LATE_FACTOR` times stronger. */
const SLIDE_DRAG_LATE_SECONDS = 6;
const SLIDE_DRAG_LATE_FACTOR = 5;
const SLIDE_DRAG_LATE_MIN_SPEED = 28.5;

/** A sliding car loses a fixed share of its speed per tick (`0x004e05b0`). */
export function slideDrag(h: Handling): void {
  const { settings: s, state: st, body } = h;
  let factor = s.slidingSlowdownFactor;
  let threshold = SLIDE_DRAG_MIN_SPEED;
  if (st.slideTime > SLIDE_DRAG_LATE_SECONDS) {
    factor *= SLIDE_DRAG_LATE_FACTOR;
    threshold = SLIDE_DRAG_LATE_MIN_SPEED;
  }
  if (body.speed > threshold)
    body.addForce(body.direction, ((s.mass * body.speed) / h.dt) * factor);
}

/** Yaw torques of a sliding car: steering, damping and realignment (inside `0x004e23f0`). */
export function slideSteering(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const yaw = h.inertia.yaw;
  const grind = st.inStrip ? 2 : 1;
  body.addLocalTorque(0, s.slideSteeringAcceleration * h.input.steering * grind * yaw, 0);
  body.addLocalTorque(0, s.slideRealignmentDamping * body.angularVelocity.dot(body.up) * yaw, 0);
  if (st.alignedTime === 0) {
    const side = Math.sign(body.left.dot(st.trackForward));
    body.addLocalTorque(0, s.slideRealignmentAcc * side * yaw, 0);
  }
}

/** Sideways shift while sliding (`0x004e0cf0`). */
export function strafe(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const input = h.input.strafe;
  if (!st.sliding || st.edgeLock || input === 0) return;
  if (Math.abs(st.trackRight.dot(body.velocity)) > s.strafeMaxSpeed) return;
  body.addForce(st.trackRight, -s.mass * s.strafeAcceleration * input);
  if (st.grounded) {
    body.addForce(body.direction, s.steeringSlowdownFactor * s.mass * Math.abs(input));
  }
}

/** Not applied further than this above the track, or deeper than this below it. */
const CURVATURE_MAX_HEIGHT = 30;
const CURVATURE_MIN_HEIGHT = -1;
/** Crests tighter than this radius pull the car down less. */
const CREST_RADIUS = 50;
const CREST_FACTOR = 1.5;
const CURVATURE_MAX_RADIUS = 100000;
/** Share of a bend's centripetal force that the car gets for free. */
const BEND_ASSIST = 0.25;
const TINY = 1e-6;

/**
 * Holds the car on the track's vertical curve, and helps it round bends (`0x004e0ff0`). Nothing
 * while the edge catch holds the car (`+0x4a9`, from the catch's last run).
 */
export function curvatureFollowing(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (st.edgeCaught) return;
  const height = st.trackUp.dot(body.position.clone().sub(st.trackPoint));
  if (height < CURVATURE_MIN_HEIGHT || height > CURVATURE_MAX_HEIGHT) return;
  const along = body.velocity.dot(st.trackForward);
  if (Math.abs(along) < TINY) return;
  if (Math.abs(st.trackPitch) >= TINY) {
    let radius = (along * h.dt) / st.trackPitch;
    if (radius < 0 && radius > -CREST_RADIUS) radius *= CREST_FACTOR;
    if (Math.abs(radius) < CURVATURE_MAX_RADIUS) {
      body.addForce(st.nextUp, (s.mass * along * along) / radius);
    }
  }
  const turn = Math.asin(Math.max(-1, Math.min(1, st.trackLeft.dot(st.nextForward))));
  if (Math.abs(turn) >= TINY) {
    const radius = (along * h.dt) / turn;
    if (Math.abs(radius) < CURVATURE_MAX_RADIUS) {
      body.addForce(st.trackLeft, (BEND_ASSIST * s.mass * along * along) / radius);
    }
  }
}
