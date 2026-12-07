// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's road edge: where the car is across the road, the grind strip, the edge catch,
 * the edge impact and the edge lock ("grind lock") with its exit, rebuilt from
 * docs/executable/road-edges.md. One function per original function (each cites it);
 * `Handling.update` calls them in the original's order (`releaseAhead` inside the look-ahead,
 * before the wheels). Read statically, not confirmed in PCSX2.
 *
 * The road's profiles aren't decoded, so the handling gets stand-ins from the caller: `u` from the
 * road mesh's texture coordinates (road-u.ts) and the edges measured on the road mesh
 * (road-edges.ts `crossSection`). What else is ours is named below.
 */

import * as THREE from "three";
import type { Handling } from "./handling.ts";
import type { RoadContact, WheelHit } from "./state.ts";

/** A wheel or contact this close to the road's edge (folded `u`) raises the off-road flag. */
export const OFF_ROAD_U = 0.15;
/** A contact this far above the capsules' axis, in capsule radii, is on the roof (`0x004db200`). */
export const ROOF_CONTACT_RADII = 0.8;
/** The edge catch works only once gravity's up is this close to the track's (`0x004df420`). */
const CATCH_MIN_GRAVITY_TURN = 0.7;
/** Margin added and taken off the catch's limits along the frame's x (`0x005ebf34`). */
const CATCH_MARGIN = 0.35;
/** A catch that moves the car further than this wrecks it (`0x004df420`). */
const CATCH_WRECK_DISTANCE = 10;
/** Below this speed there is no edge impact (`0x004dd830`). */
const IMPACT_MIN_SPEED = 2;
/** The impact pushes back this many times the sideways speed (a bounce of half its size). */
const IMPACT_BOUNCE = 1.5;
/** Above this speed, the strip bleeds `SPEED_BLEED` of the excess per tick (`0x004e23f0`). */
const SPEED_BLEED_FROM = 60;
const SPEED_BLEED = 0.025;
/** The lock holds the car's centre this far beyond the edge vertex, along the frame's x. */
const LOCK_OFFSET = 0.7;
/** The lock ends when the car is further than this from its target. */
const LOCK_MAX_DISTANCE = 10;
/** Stiffness of the lock's spring (not scaled by the mass, as read) and of its levelling. */
const LOCK_STIFFNESS = 20000;
const LOCK_LEVEL_STIFFNESS = 5000;
/** Health lost per second while locked (`0x004e23f0`, through `0x004e4df0`). */
const LOCK_HEALTH_LOSS = 0.02;
/** The lock ends after this long out of the strip (`0x004d9cd0`). */
const LOCK_OUT_OF_STRIP_SECONDS = 0.3;
/** …or with the car's up this far from the track's (cos, about 53°). */
const LOCK_MIN_UPRIGHT = 0.6;
/** The cooldown after a lock lasts at most this long, or ends with this many wheels down out of the strip. */
const COOLDOWN_SECONDS = 1;
const COOLDOWN_WHEELS = 3;
/** The side kick acts with the average unfolded u outside this range (`0x005ebfd0`, `0x005ebfd4`). */
const KICK_U_MIN = 0.47;
const KICK_U_MAX = 1.53;
/** …and a sideways speed above this (`0x004ddab0`). */
const KICK_MIN_SPEED = 30;
/** Share of the sideways speed the kick takes off in one tick. */
const KICK_SHARE = 0.25;
/** Seconds of the hit state for the player's car and for the others (`0x004d8930`). */
const HIT_SECONDS_PLAYER = 1;
const HIT_SECONDS_OTHER = 3;
/**
 * Ours: the stand-in for the key-frame flag `+0xc` (an enclosed section ahead ends a lock,
 * `0x004dbbf0`) is on. It reads `TrackSample.enclosed`, which the caller fills from the measured
 * edges (`enclosedAt`).
 */
export const ENCLOSED_AHEAD = true;

const fold = (u: number) => (u > 1 ? 2 - u : u);
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));

/** The wheel rays' results (`0x004db7e0`). */
export function readWheels(h: Handling, hits: readonly WheelHit[]): void {
  const { settings: s, state: st } = h;
  const normals = new THREE.Vector3();
  const points = new THREE.Vector3();
  let sumU = 0;
  st.inStrip = false;
  st.offRoad = false;
  for (let i = 0; i < 4; i++) {
    const wheel = st.wheels[i]!;
    const hit = hits[i]!;
    wheel.wasGrounded = wheel.grounded;
    wheel.distance = hit.distance;
    wheel.normal.copy(hit.normal);
    wheel.inStrip = false;
    wheel.grounded = hit.distance > 0 && hit.distance < s.suspensionLength;
    if (!wheel.grounded) {
      wheel.u = Number.MAX_VALUE;
      continue;
    }
    normals.add(wheel.normal);
    wheel.u = fold(hit.u);
    wheel.inStrip = wheel.u > s.grindUMin && wheel.u < s.grindUMax;
    if (wheel.u < OFF_ROAD_U) st.offRoad = true;
    sumU += hit.u;
    if (hit.point) points.add(hit.point);
    // A wheel on the very edge doesn't count as on the ground, though it stays in the sums.
    if (wheel.u < s.grindUMin) wheel.grounded = false;
    st.inStrip ||= wheel.inStrip;
  }
  // The new normals are added to the previous average: it is smoothed, and kept in the air.
  st.groundNormal.add(normals).normalize();
  // Divided by the wheels still on the ground, though the sums include the dropped ones: as read.
  const n = st.wheels.reduce((k, w) => k + (w.grounded ? 1 : 0), 0);
  if (n > 0) {
    st.averageU = sumU / n;
    st.contactPoint.copy(points).divideScalar(n);
  }
}

/** The road contacts of the car's shapes (`0x004db200`), after the wheels. */
export function readContacts(h: Handling, contacts: readonly RoadContact[]): void {
  const { settings: s, state: st, body } = h;
  st.stripByBody = false;
  st.roofContact = false;
  const onWheels = st.wheels.some((w) => w.grounded);
  const n = st.wheels.reduce((k, w) => k + (w.grounded ? 1 : 0), 0);
  const m = Math.min(contacts.length, 8);
  if (!onWheels && m > 0) st.contactPoint.set(0, 0, 0);
  const inverse = body.rotation.clone().invert();
  const roof = s.capsuleY + ROOF_CONTACT_RADII * s.capsuleRadius;
  let sumU = 0;
  for (let k = 0; k < m; k++) {
    const contact = contacts[k]!;
    sumU += contact.u;
    // Only "above the capsules" of the original's classes is used.
    const local = contact.point.clone().sub(body.position).applyQuaternion(inverse);
    if (local.y > roof) st.roofContact = true;
    if (!onWheels) {
      st.groundNormal.add(contact.normal);
      st.contactPoint.add(contact.point);
    }
    const u = fold(contact.u);
    if (u > s.grindUMin && u < s.grindUMax) {
      st.inStrip = true;
      st.stripByBody = true;
    }
    if (u < OFF_ROAD_U) st.offRoad = true;
  }
  if (m > 0) {
    if (!onWheels) {
      st.averageU = sumU / m;
      st.groundNormal.normalize();
      st.contactPoint.divideScalar(m);
    } else st.averageU = (st.averageU * n + sumU) / (n + m);
  }
  st.bodyContact = m > 0;
}

/**
 * The side flag and the edge points (`0x004dc7d0` step 4, `0x004dac50`): the edges come from the
 * caller's cross-section (`TrackFrame.section`).
 */
export function readEdges(h: Handling, backwards: boolean): void {
  const st = h.state;
  st.edgeSide = st.averageU > 1 !== backwards;
  st.edge1 = st.section?.edge1 ?? null;
  st.edge7 = st.section?.edge7 ?? null;
}

/**
 * Starts the hit state (`0x004d8930`): no boost, and a car in the strip or locked is unlocked and
 * its edges disarmed; while the hit state lasts, the strip forces a lock. Its callers in the
 * original (race events, `0x003e6660`…) aren't identified, so nothing calls it yet.
 */
export function startHitState(h: Handling, player: boolean): void {
  const st = h.state;
  st.hitState = true;
  st.hitTime = player ? HIT_SECONDS_PLAYER : HIT_SECONDS_OTHER;
  st.boostLevel = 0;
  if (st.inStrip || st.edgeLock) {
    st.edgeLock = false;
    st.edgesArmed = false;
  }
}

/**
 * The hit state's forced lock, its timer and the re-arming of the edges (inside `0x004da120`, just
 * before `0x004d9cd0`). `player`: the hit state of the player's car ends once it is locked.
 */
export function hitStateAndArming(h: Handling, player: boolean): void {
  const { state: st, dt } = h;
  if (st.hitState && st.inStrip) {
    st.edgeLock = true;
    if (player) st.hitState = false;
  }
  if (st.hitState) {
    st.hitTime -= dt;
    if (st.hitTime < 0) st.hitState = false;
  }
  if (!st.edgesArmed && h.isGrounded() && !st.inStrip) st.edgesArmed = true;
}

/** Starting and ending the edge lock, and the cooldown after it (`0x004d9cd0`). */
export function lockState(h: Handling): void {
  const { state: st, body, dt } = h;
  // Car-fu (`+0x490`) and the torpedo (`+0x4a3`) end a lock: neither exists here yet.
  if (!st.lockCooldown && st.inStrip && !h.wasGroundedBefore()) st.edgeLock = true;
  if (st.lockCooldown) {
    st.sliding = false;
    const down = st.wheels.reduce((k, w) => k + (w.grounded ? 1 : 0), 0);
    if (down >= COOLDOWN_WHEELS && !st.inStrip) st.lockCooldown = false;
    st.cooldownTime += dt;
    if (st.cooldownTime > COOLDOWN_SECONDS) st.lockCooldown = false;
  }
  if (st.edgeLock) st.sliding = true;
  if (!st.inStrip) {
    st.outOfStripTime += dt;
    if (st.outOfStripTime > LOCK_OUT_OF_STRIP_SECONDS) st.edgeLock = false;
  } else st.outOfStripTime = 0;
  if (body.up.dot(st.trackUp) < LOCK_MIN_UPRIGHT) st.edgeLock = false;
}

/** Ends the lock with the cooldown, as the voluntary releases do. */
export function releaseLock(h: Handling): void {
  const st = h.state;
  st.edgeLock = false;
  st.lockCooldown = true;
  st.cooldownTime = 0;
}

/**
 * The release ahead (`0x004dbbf0`): a locked car whose look-ahead target lies in an enclosed
 * section is released, with the cooldown and two exit pushes at once.
 */
export function releaseAhead(h: Handling, enclosed: boolean): void {
  if (!ENCLOSED_AHEAD || !h.state.edgeLock || !enclosed) return;
  releaseLock(h);
  exitPush(h);
  exitPush(h);
}

/** During the cooldown, a push across the track, away from the car's edge (`0x004df0b0`). */
export function exitPush(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!st.lockCooldown) return;
  // The track's left (up × direction), not normalised, as read; to the right on the other side.
  const push = new THREE.Vector3().crossVectors(st.trackUp, st.trackForward);
  if (st.edgeSide) push.negate();
  body.addForce(push, s.grindlockExitGrindAcc * s.mass);
}

/**
 * The side kick at the end of the shunt function (`0x004ddab0`), on the normal path after the
 * strafe and without any car-fu input: grounded (the lock included), out of the hit state, with
 * the average unfolded u near either edge, and moving sideways faster than 30 towards the car's
 * own edge, a quarter of that sideways speed is taken off in the tick. Its shunt part isn't
 * modelled (no car-fu), nor the clearing of the lock while a shunt runs (`+0x538` > 0).
 */
export function sideKick(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  if (st.hitState || !h.isGrounded()) return;
  if (st.averageU >= KICK_U_MIN && st.averageU <= KICK_U_MAX) return;
  const side = st.trackRight;
  const sideways = side.dot(body.velocity);
  if (!(Math.abs(sideways) > KICK_MIN_SPEED) || st.edgeSide !== sideways < 0) return;
  body.addForce(side, (-KICK_SHARE * s.mass * sideways) / dt);
}

/** The road's edge block, last in the handling update (`0x004e23f0`). */
export function edgeBlock(h: Handling): void {
  const st = h.state;
  if (!st.section || !st.edgesArmed) return;
  if (!st.edgeLock) {
    edgeCatch(h);
    if (st.inStrip && !st.lockCooldown) {
      edgeImpact(h);
      speedBleed(h);
    }
  } else lockSpring(h);
}

/** A point given in the cross-section's axes, in the world. */
function sectionPoint(h: Handling, local: THREE.Vector3): THREE.Vector3 {
  const { origin, x, y, z } = h.state.section!;
  return origin
    .clone()
    .addScaledVector(x, local.x)
    .addScaledVector(y, local.y)
    .addScaledVector(z, local.z);
}

/**
 * The edge catch (`0x004df420`): a car whose centre is past an edge line is put back on it, and
 * its outward speed and force are cancelled. A correction of more than 10 wrecks the car.
 */
export function edgeCatch(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const f = st.gravityUp.dot(st.trackUp);
  if (f < CATCH_MIN_GRAVITY_TURN) return;
  // The original takes n = normalise(direction × up) from the same frame as the edges, so n is
  // the frame's x. Ours: the section's up is the measured road normal, not the spline's up the
  // rest of the handling uses, so n comes from the section, to keep the two consistent.
  const { section } = st;
  const n = section!.x;
  const across = n.dot(body.position.clone().sub(section!.origin));
  const rotated = (local: THREE.Vector3) => n.dot(sectionPoint(h, local).sub(section!.origin));
  // A side without an edge has no limit (ours).
  const hi = st.edge1
    ? rotated(st.edge1.clone().setX(st.edge1.x + CATCH_MARGIN)) - CATCH_MARGIN
    : Infinity;
  const lo = st.edge7
    ? rotated(st.edge7.clone().setX(st.edge7.x - CATCH_MARGIN)) + CATCH_MARGIN
    : -Infinity;
  st.edgeCaught = across > hi || across < lo;
  if (!st.edgeCaught) return;
  const d = (across > 0 ? hi : lo) - across;
  if (!(across * d < 0)) return;
  // Driver states 10 and 11 (not modelled) are spared.
  if (Math.abs(d) > CATCH_WRECK_DISTANCE) st.edgeWreck = true;
  const k = s.grindEdgecatchWallStrength;
  const vn = body.velocity.dot(n);
  // Only the sign of this "spring" is used.
  const gate = f * (k * d - 2 * s.grindEdgecatchDamping * vn * Math.sqrt(k / s.mass));
  const outwardForce = -f * body.force.dot(n);
  if (outwardForce * gate > 0) body.addForce(n, outwardForce);
  const outwardSpeed = (-f * s.mass * vn) / dt;
  if (outwardSpeed * gate > 0) body.addForce(n, outwardSpeed);
  body.newPosition = body.position.clone().addScaledVector(n, d);
}

/**
 * The edge impact (`0x004dd830`): in the strip, a car moving towards its own edge has its
 * sideways speed turned into a bounce of half the size. Returns whether it happened.
 */
export function edgeImpact(h: Handling): boolean {
  const { settings: s, state: st, body, dt } = h;
  if (!st.edgesArmed || st.hitState || body.speed < IMPACT_MIN_SPEED) return false;
  const side = st.trackRight;
  const sideways = side.dot(body.velocity) + (dt * side.dot(body.force)) / s.mass;
  if (st.edgeSide !== sideways < 0) return false;
  body.addForce(side, (-IMPACT_BOUNCE * s.mass * sideways) / dt);
  st.impact = true;
  st.impactSpeed = Math.abs(sideways);
  if (st.impactSpeed > s.edgeImpactMinImpactVel) {
    body.addForce(body.velocity, (s.mass / dt) * s.edgeImpactDecceleration);
    // The `Game/Impact` sound for the player's car is the caller's (`VehicleState.edgeImpact`).
  }
  return true;
}

/** In the strip above 60, a share of the excess speed is lost every tick (`0x004e23f0`). */
export function speedBleed(h: Handling): void {
  const { settings: s, body, dt } = h;
  if (body.speed < SPEED_BLEED_FROM) return;
  body.addForce(body.direction, (s.mass * -SPEED_BLEED * (body.speed - SPEED_BLEED_FROM)) / dt);
}

/**
 * The edge lock's spring (`0x004e23f0`): holds the car's centre on a line just beyond its edge
 * vertex, at the capsules' rest height, and levels the car; it costs health. Too far from the line
 * or too slow, the lock ends (without the cooldown).
 */
export function lockSpring(h: Handling): void {
  const { settings: s, state: st, body, inertia } = h;
  const edge = st.edgeSide ? st.edge7 : st.edge1;
  // No measured edge on that side: no spring (ours).
  if (!edge) return;
  const local = edge.clone();
  local.x += st.edgeSide ? -LOCK_OFFSET : LOCK_OFFSET;
  local.y += s.capsuleRadius - s.capsuleY;
  const offset = sectionPoint(h, local).sub(body.position);
  const closing = body.velocity.dot(offset);
  const distance = offset.length();
  if (distance > LOCK_MAX_DISTANCE || body.speed < 2 * s.grindMinSpeed) {
    st.edgeLock = false;
    return;
  }
  offset.divideScalar(distance || 1);
  const k = LOCK_STIFFNESS;
  body.addForce(offset, k * distance - 2 * Math.sqrt(k / s.mass) * closing);
  const kl = LOCK_LEVEL_STIFFNESS;
  const roll = Math.asin(clamp1(body.left.dot(st.trackUp)));
  const pitch = -Math.asin(clamp1(body.forward.dot(st.trackUp)));
  const spin = body.angularVelocity;
  body.addLocalTorque(
    kl * pitch + 4 * Math.sqrt(kl / inertia.pitch) * spin.dot(body.left),
    0,
    kl * roll + 4 * Math.sqrt(kl / inertia.roll) * spin.dot(body.forward),
  );
  // Driver states 10 and 11 (not modelled) take no damage.
  st.health -= LOCK_HEALTH_LOSS * h.dt * s.strengthDamageMultiply;
}

/**
 * After the physics step (`0x004e1350`): each wheel on the ground in the strip takes
 * `boostbar_max_grinding_damage` from the boost bar, scaled by the speed's share of `max_speed`
 * (× `magical_scale`, `+0x590`), only while racing (driver state 2).
 */
export function grindingBoostCost(h: Handling, racing: boolean): void {
  const { settings: s, state: st, body, dt } = h;
  if (!racing) return;
  const share = Math.max(0, Math.min(1, body.speed / s.maxSpeed));
  for (const wheel of st.wheels) {
    if (wheel.grounded && wheel.inStrip) h.fillBoostBar(-dt * share * s.boostbarMaxGrindingDamage);
  }
}
