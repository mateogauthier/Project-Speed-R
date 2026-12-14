// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's guided jumps (docs/executable/jumps-and-respawn.md). A jump piece spans a gap;
 * a car that reaches it fast enough and pointing along the track is carried along the piece's
 * own spline: its velocity is set every tick, no other force of the handling applies, and it
 * turns with the path's up. A car that is too slow, or slows down too much on the way, falls.
 */

import * as THREE from "three";
import type { Handling } from "./handling.ts";
import { createJumpState, type TrackFrame } from "./state.ts";

/** A jump starts only when the car moves this close to the track direction (cos, `0x005ebe04`). */
const JUMP_MIN_ALIGNMENT = 0.6;
/** The slowest take-off speed is this share of the path's length (`0x005ebf18`)… */
const JUMP_MIN_SPEED_PER_LENGTH = 0.4;
/** …but never more than this (m/s). */
const JUMP_MIN_SPEED_CAP = 60;
/** The car is brought to ride this far above the path, along the path's up. */
const JUMP_RIDE_HEIGHT = 5;
/** The height is corrected only while more than this much time is left (s, `0x005ebe90`). */
const JUMP_HEIGHT_MIN_TIME = 0.2;
/** Spin is controlled only while at least this much time is left (s, `0x005ebea8`). */
const JUMP_SPIN_MIN_TIME = 0.01;
/** A spin this fast (rad/s), with at least `JUMP_TURN_MIN_TIME` left, is finished to a whole turn. */
const JUMP_TURN_MIN_SPIN = 0.5;
const JUMP_TURN_MIN_TIME = 0.1;

/** A jump's roll or pitch beyond this counts as a whole turn, for a speed-up (rad, `0x005ebf9c`). */
const WHOLE_TURN = (3 * Math.PI) / 2;

const TWO_PI = 2 * Math.PI;
const tmp = new THREE.Vector3();

/**
 * Each tick, before the state update (`0x004db5e0`): moves a jump in progress along its path. A
 * refused jump is forgotten once the car is off jump pieces.
 */
export function jumpProgress(h: Handling, track: TrackFrame): void {
  const { state: st } = h;
  if (!track.jump) st.jumpRefused = false;
  if (st.jump.active) advance(h, track);
}

/**
 * In the state update (`0x004d98f0`): starts a jump when the car reaches a jump piece, and ends
 * it when the car has left the piece.
 */
export function jumpStartOrEnd(h: Handling, track: TrackFrame): void {
  const { settings: s, state: st, body } = h;
  const j = st.jump;
  const path = track.jump;
  if (j.active && (!path || path.piece !== j.piece || st.jumpRefused)) {
    // A whole turn (more than 270°) of roll or pitch earns a speed-up (`0x004d8710`).
    if (Math.abs(j.roll) > WHOLE_TURN || Math.abs(j.pitch) > WHOLE_TURN) h.speedup();
    j.active = false;
    j.roll = 0;
    j.pitch = 0;
  }
  if (path && !j.active && !st.jumpRefused) start();
  if (st.bodyContact || st.wheels.some((w) => w.grounded)) st.jumpRefused = false;

  function start(): void {
    if (!path) return;
    if (body.direction.dot(st.trackForward) < JUMP_MIN_ALIGNMENT) {
      st.jumpRefused = true;
      return;
    }
    const v0 = body.speed;
    const L = path.length;
    const minSpeed = Math.min(JUMP_MIN_SPEED_PER_LENGTH * L, JUMP_MIN_SPEED_CAP);
    // The original also scales the time before and after the apex for a slow car, and then
    // refuses that car: a jump that starts always takes the plain duration.
    if (!(v0 > minSpeed)) {
      st.jumpRefused = true;
      return;
    }
    const k = s.frictionLinear;
    // Time to cover L while slowing down at k. The original has no guard for v0² < 2kL; ours
    // takes the square root of zero there.
    const T = L / ((v0 + Math.sqrt(Math.max(0, v0 * v0 - 2 * k * L))) / 2);
    const roll = j.roll;
    const pitch = j.pitch;
    Object.assign(j, createJumpState(), {
      active: true,
      piece: path.piece,
      takeOffSpeed: v0,
      minSpeed,
      length: L,
      duration: T,
      roll,
      pitch,
    });
    j.previousUp.copy(st.trackUp);
    advance(h, track);
  }
}

/** One step of progress along the path (`0x004db5e0`). */
function advance(h: Handling, track: TrackFrame): void {
  const { state: st, body, dt } = h;
  const j = st.jump;
  if (!track.jump) return;
  j.time += dt;
  j.progress = Math.max(0, Math.min(1, j.progress + (body.speed * dt) / j.length));
  const at = track.jump.at(j.progress);
  j.point.copy(at.position);
  j.tangent.copy(at.forward);
  j.up.copy(at.up);
  j.roll += dt * body.angularVelocity.dot(body.forward);
  j.pitch += dt * body.angularVelocity.dot(body.left);
}

/**
 * In place of the handling's forces during a jump (`0x004e0450`, `0x004e0230`, `0x004dfa80`).
 * Returns false if the car was too slow to go on, and now falls.
 */
export function jumpForces(h: Handling): boolean {
  const { settings: s, state: st, body } = h;
  const j = st.jump;

  // The speed falls as the linear friction would slow the car, along the path's tangent.
  const v = j.takeOffSpeed - s.frictionLinear * j.time;
  if (v < j.minSpeed * (1 - j.progress)) {
    st.jumpRefused = true;
    j.active = false;
    return false;
  }
  const velocity = j.tangent.clone().multiplyScalar(v);
  const left = j.duration - s.jumpsTimePad - j.time;
  if (left > JUMP_HEIGHT_MIN_TIME) {
    const height = tmp.copy(body.position).sub(j.point).dot(j.up);
    velocity.addScaledVector(j.up, (JUMP_RIDE_HEIGHT - height) / left);
  }
  body.newVelocity = velocity;

  followPathUp(h);
  controlSpin(h, left);
  return true;
}

/** Turns the car, and its spin, with the path's up (`0x004e0230`). */
function followPathUp(h: Handling): void {
  const { body } = h;
  const j = h.state.jump;
  const axis = new THREE.Vector3().crossVectors(j.previousUp, j.up);
  const angle = Math.acos(Math.max(-1, Math.min(1, j.previousUp.dot(j.up))));
  if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0);
  else axis.normalize();
  const turn = new THREE.Quaternion().setFromAxisAngle(axis, angle);
  body.setRotation(turn.clone().multiply(body.rotation));
  body.setAngularVelocity(body.angularVelocity.clone().applyQuaternion(turn));
  j.previousUp.copy(j.up);
}

/**
 * Brings the car down upright (`0x004dfa80`): about the path's tangent (roll) and its side
 * (pitch), a spinning car is given the steady acceleration that ends its spin on the nearest
 * whole turn exactly when the time runs out; a car that hardly spins has its spin stopped.
 */
function controlSpin(h: Handling, left: number): void {
  const { body } = h;
  const j = h.state.jump;
  if (!(left >= JUMP_SPIN_MIN_TIME)) return;
  const side = new THREE.Vector3().crossVectors(j.tangent, j.up);
  const acceleration = new THREE.Vector3();
  for (const axis of [j.tangent, side]) {
    const spin = body.angularVelocity.dot(axis);
    // The car's up, turned from the path's up about this axis, 0 to 2π.
    let angle = Math.acos(Math.max(-1, Math.min(1, body.up.dot(j.up))));
    if (body.up.dot(tmp.crossVectors(j.up, axis)) > 0) angle = TWO_PI - angle;
    let alpha = -spin / left;
    if (Math.abs(spin) >= JUMP_TURN_MIN_SPIN && left >= JUMP_TURN_MIN_TIME) {
      const resting = angle + (spin * left) / 2;
      const target = Math.round(resting / TWO_PI) * TWO_PI;
      alpha = (2 * (target - angle - spin * left)) / (left * left);
    }
    acceleration.addScaledVector(axis, alpha);
  }
  body.torque.add(body.applyInertia(h.inertia, acceleration));
}
