// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The car-fu moves in the handling (docs/executable/boost-and-car-fu.md): the shunt, the jack
 * jump, the 180 and 360 spins, the hyperspin and the torpedo, with the car-fu state that switches
 * the driving forces off and the self-righting roll. What happens when a move hits another car is
 * the vehicle layer's (carfu-hits.ts); the handling only reports the tail toss.
 */

import * as THREE from "three";
import { fillBoostBar, spendBoost } from "./bars.ts";
import type { Handling } from "./handling.ts";
import type { OtherCar } from "./state.ts";

/** The car-fu state switches the driving forces off for this long after a jack jump (`0x005ebe3c`). */
const CARFU_STATE_SECONDS = 0.1;
/** Landing after a jack jump adds this to the boost bar (`0x005ebe3c`). */
const LANDING_FILL = 0.1;

/** A jack jump needs more than this many seconds since the last one. */
const JACK_INTERVAL = 1;
/** A wheel can kick when it is on the ground and the road under it is within this of the car's up (cos, `0x005ebf60`). */
const JACK_WHEEL_UP = 0.8;
/** At the road's edge, every wheel can kick if the car's up is within this of the track's (cos, `0x005ebf94`). */
const JACK_EDGE_UP = 0.9;
/** Jack command values (`+0x450`). */
const JACK_FRONT = 1;
const JACK_BACK = 2;
const JACK_LEFT = 3;
const JACK_RIGHT = 4;
const JACK_ALL = 5;
/** Wheels each command kicks, as a bit mask over wheels 0–3 (front-left, front-right, rear-left, rear-right). */
const JACK_WHEELS = {
  [JACK_FRONT]: 0b0011,
  [JACK_BACK]: 0b1100,
  [JACK_LEFT]: 0b0101,
  [JACK_RIGHT]: 0b1010,
};
/** The all-wheels jump kicks each wheel with this share. */
const JACK_ALL_SHARE = 0.5;
/** The front jump while sliding backwards (velocity · forward / speed below this) kicks harder and rolls. */
const JACK_BACKSLIDE_ALIGNMENT = -0.8;
const JACK_BACKSLIDE_SHARE = 1.5;
const JACK_BACKSLIDE_SECONDS = 1;
/** The front jump onto a car touching the near sensor: a tail toss, with this share of the kick (`0x005ebe90`). */
const JACK_TAIL_TOSS_SHARE = 0.2;
/** The side jumps also push the car sideways at this acceleration. */
const JACK_SIDE_PUSH = 380;
/** The kicks act at these shares of the wheels' offsets across (x) and along (z), times `magical_scale` (`0x005ebfc0`). */
const JACK_ARM_ACROSS = 0.75;
const JACK_ARM_ALONG = 0.85;

/** A shunt needs this speed. */
const SHUNT_MIN_SPEED = 10;
/** A shunt adds this to the boost bar (`0x005ebe3c`). */
const SHUNT_FILL = 0.1;
/** The next shunt waits `carfu_shunt_duration` and this much more (s). */
const SHUNT_EXTRA_COOLDOWN = 0.5;
/** A shunt starts with a roll of this angular acceleration towards its side. */
const SHUNT_ROLL = 33;

/** The 180 and 360 spins' angles. */
const SPIN_HALF = Math.PI;
const SPIN_FULL = 2 * Math.PI;
/** A spin ends once turned through its angle after this long (`0x005ebe90`), or anyway after the second. */
const SPIN_MIN_SECONDS = 0.2;
const SPIN_MAX_SECONDS = 1;
/** Holding the spin button chains spins up to this many. */
const SPIN_CHAIN = 2;

/** A hyperspin lasts this long (s), and the boost it restarts too. */
const HYPERSPIN_SECONDS = 3;
/** The boost's opening kick, which the hyperspin restarts (s, `0x005ebe90`). */
const BOOST_KICK_SECONDS = 0.2;

/** A torpedo starts when the car rolls faster than this about its forward axis (rad/s). */
const TORPEDO_MIN_ROLL = 6;
/** The torpedo's first push (acceleration along the nose). */
const TORPEDO_START_PUSH = 10;
/** It locks on a car closer than this (`car+0x688`, set by the loader), and flies the track's way when none. */
const TORPEDO_RANGE = 50;
/** It lasts this long, spinning for the first part. */
const TORPEDO_SECONDS = 2;
const TORPEDO_SPIN_SECONDS = 1.5;
/** It ends past its target once closer than this. */
const TORPEDO_PASS = 10;
/** It holds this height above the track, with these damping and time constants (`0x005ebf18`, `0x005ebfb8`), while more than this many seconds from its aim. */
const TORPEDO_HEIGHT = 4;
const TORPEDO_HEIGHT_DAMPING = 0.4;
const TORPEDO_HEIGHT_TIME = 0.16;
const TORPEDO_HEIGHT_LEAD = 0.5;
/** Its push: this acceleration, or, faster than the boost's limit plus `TORPEDO_OVER_LIMIT`, straight to this speed. */
const TORPEDO_PUSH = 100;
const TORPEDO_OVER_LIMIT = 10;
const TORPEDO_TOP_SPEED = 120;

/** The roll spring's stiffness, and with the roll held. */
const ROLL_SPRING = 500;
const ROLL_SPRING_HELD = 1500;
/** Righting ends once the car's up is within this of the track's (cos, `0x005ebfa0`). */
const RIGHTED = 0.95;
/** Lying on the roof starts the righting after this long with the roll held; without it the timer runs this many times faster. */
const ROOF_SECONDS = 0.5;
const ROOF_FAST = 100;
/**
 * Ours: lying on the roof doesn't start the righting. Our contacts above the capsules also come
 * from walls and ceilings beside an upright car (on all four wheels near 12.3 km of t03's long
 * layout, measured), and righting switches the suspension off; with the roof righting on, cars
 * were left stuck in the two-car races (t03 long, t05 medium) that finish without it. The
 * recovery's roof rule still puts a car on its roof back on the track. Torpedoes and hits still
 * start the righting.
 */
const ROOF_RIGHTING = false;
/** Driving against the track: the nose further than this from its direction (cos, `0x005ebfb0`). */
const BACKWARDS = -0.95;

const tmp = new THREE.Vector3();

/**
 * The car-fu part of the state update (`0x004da120`), before the slide state: the landing after a
 * jack jump, the car-fu state's end, the roof timer and the righting, and the backwards flag.
 */
export function carfuStateUpdate(h: Handling): void {
  const { state: st, body, dt } = h;
  const c = st.carfu;
  if (c.airborne && !c.active && (st.grounded || c.torpedo)) {
    // Deduced: the original also ends it on any body contact (`+0x158`), which needs the car to
    // touch something; our road contacts count as grounded already.
    c.airborne = false;
    if (!c.noLandingBonus) fillBoostBar(h, LANDING_FILL);
  }
  c.time += dt;
  if (c.active) {
    c.airborne = true;
    if (c.time > CARFU_STATE_SECONDS) c.active = false;
  }
  if (ROOF_RIGHTING && !c.righting && st.roofContact) {
    c.rightingTime += h.input.carfu?.roll ? dt : ROOF_FAST * dt;
    if (c.rightingTime > ROOF_SECONDS) {
      c.rightingTime = 0;
      c.righting = true;
    }
  } else c.rightingTime = 0;
  if (c.righting && body.up.dot(rightingUp(h)) > RIGHTED) c.righting = false;
  if (st.grounded && !c.spinning && c.shuntCooldown <= 0) {
    c.backwards = body.forward.dot(st.trackForward) < BACKWARDS;
  }
  c.sinceHit += dt;
  c.sinceTaken += dt;
}

/**
 * The car-fu starts in the state update, in the original's order (`0x004da120`): the hyperspin
 * (`0x004d7f20`), the torpedo (`0x004d8000`) and the spins (`0x004d8390`). They run before the
 * boost requests, which none of them leaves room for.
 */
export function carfuStarts(h: Handling): void {
  startHyperspin(h);
  startTorpedo(h);
  startSpin(h);
}

/**
 * The hyperspin starts (`0x004d7f20`) when the driver asks for one (the AI), or the boost is
 * pressed during a spin, with `boosts_required_for_hyper_spin` boosts in hand. It spends one,
 * keeps the car sliding, and restarts the boost's kick and timer at the current level.
 */
function startHyperspin(h: Handling): void {
  const { settings: s, state: st } = h;
  const c = st.carfu;
  const asked = h.input.carfu?.hyperspin ?? 0;
  if (asked === 0 && !(c.spinning && h.input.boost)) return;
  if (st.boosts < s.boostsRequiredForHyperSpin) return;
  spendBoost(h);
  c.spinning = false;
  c.spinCount = 0;
  c.hyperspin = true;
  st.sliding = true;
  c.hyperspinTime = HYPERSPIN_SECONDS;
  c.hyperspinSide = asked !== 0 ? asked : c.spinSide;
  h.input = { ...h.input, strafe: 0 };
  // `0x004d85a0` after lowering the level by one: the level comes back to where it was, with the
  // kick even at level 4, since the zone's branch is only for a car not in a hyperspin.
  st.boostKick = BOOST_KICK_SECONDS;
  st.boostTime = HYPERSPIN_SECONDS;
}

/**
 * The torpedo starts (`0x004d8000`) on the boost press, in the air after a jack jump, while the
 * car rolls faster than `TORPEDO_MIN_ROLL` about its nose, with `boosts_required_for_torpedo`
 * boosts in hand. It spends one, locks on the car ahead if it is within range, loses its vertical
 * speed and is pushed along the nose.
 */
function startTorpedo(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const c = st.carfu;
  if (c.torpedo || !h.input.carfu?.torpedo) return;
  const roll = body.angularVelocity.dot(body.forward);
  if (st.grounded || !(Math.abs(roll) > TORPEDO_MIN_ROLL) || !c.airborne) return;
  if (st.boosts < s.boostsRequiredForTorpedo) return;
  const ahead = h.targets.ahead;
  c.torpedoTarget =
    ahead && ahead.position.distanceToSquared(body.position) < TORPEDO_RANGE ** 2 ? ahead : null;
  c.torpedoDistance = Number.MAX_VALUE;
  c.torpedoTime = 0;
  spendBoost(h);
  c.torpedo = true;
  c.torpedoRoll = Math.sign(roll);
  body.velocity.y = 0;
  body.newVelocity = body.velocity.clone();
  body.addForce(body.forward, TORPEDO_START_PUSH * s.mass);
}

/**
 * A 180 or 360 spin starts (`0x004d8390`) on the driver's request when no spin is running and the
 * car is at least at `slide_min_speed`: the car slides and turns through the angle.
 */
function startSpin(h: Handling): void {
  const { settings: s, state: st, body } = h;
  const c = st.carfu;
  if (c.spinning || body.speed < s.slideMinSpeed) return;
  const full = h.input.carfu?.spin360 ?? 0;
  const half = h.input.carfu?.spin ?? 0;
  if (full !== 0) beginSpin(h, SPIN_FULL, full);
  else if (half !== 0) beginSpin(h, SPIN_HALF, half);
  else return;
  c.spinCount = 1;
}

function beginSpin(h: Handling, angle: number, side: number): void {
  const st = h.state;
  const c = st.carfu;
  c.shuntTime = 0;
  c.spinTurned = 0;
  c.spinTime = 0;
  st.sliding = true;
  c.spinning = true;
  c.spinTarget = angle;
  c.spinSide = side;
}

/**
 * The spin's turn (`0x004df140`): a yaw acceleration of `quickspin_acc` towards its side, up to a
 * rate of `quickspin_max_speed` per full turn of its angle. It ends once turned through the angle
 * (after 0.2 s) or after a second; then, with the spin button held, a 180 spin follows (twice at
 * most, `0x004d8300`), else the yaw rate is cut by `quickspin_damping` in one tick.
 */
export function quickspin(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  if (!c.spinning) return;
  const yaw = h.inertia.yaw;
  const rate = body.angularVelocity.dot(body.up);
  c.spinTime += dt;
  c.spinTurned += dt * rate;
  if (
    (c.spinTime > SPIN_MIN_SECONDS && Math.abs(c.spinTurned) > c.spinTarget) ||
    c.spinTime > SPIN_MAX_SECONDS
  ) {
    c.spinning = false;
    const held = h.input.carfu?.spinHeld ?? 0;
    if (body.speed >= s.slideMinSpeed && c.spinCount < SPIN_CHAIN && held !== 0) {
      // The chained spin's side is the press field (`+0x4a4`), which is 0 unless the button was
      // pressed again on this tick, as the original reads it.
      beginSpin(h, SPIN_HALF, h.input.carfu?.spin ?? 0);
      c.spinCount++;
    } else {
      c.spinCount = 0;
      body.addLocalTorque(0, ((s.quickspinDamping * -rate) / dt) * yaw, 0);
    }
  } else if (Math.abs(rate) < (s.quickspinMaxSpeed / SPIN_FULL) * c.spinTarget) {
    body.addLocalTorque(0, s.quickspinAcc * c.spinSide * yaw, 0);
  }
}

/**
 * The hyperspin's turn (`0x004e0910`, in the slide branch): a yaw acceleration of
 * `hyperspin_acceleration` towards its side up to `hyperspin_max_speed`; in its last
 * `hyperspin_slow_down_time` seconds, on the ground, a yaw damping of `hyperspin_damping` instead.
 */
export function hyperspinForces(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  if (!c.hyperspin) return;
  const yaw = h.inertia.yaw;
  const rate = body.angularVelocity.dot(body.up);
  c.hyperspinTime -= dt;
  if (c.hyperspinTime < 0) c.hyperspin = false;
  if (c.hyperspinTime < s.hyperspinSlowDownTime) {
    if (st.grounded) body.addLocalTorque(0, s.hyperspinDamping * rate * yaw, 0);
  } else if (Math.abs(rate) < s.hyperspinMaxSpeed) {
    body.addLocalTorque(0, s.hyperspinAcceleration * c.hyperspinSide * yaw, 0);
  }
}

/**
 * The shunt (the start of `0x004ddab0`, on the normal driving path): on the ground, faster than
 * 10, with the cooldown over, the driver's shunt request adds 0.1 to the boost bar, rolls the car
 * towards its side, and for `carfu_shunt_duration` pushes it across the track at
 * `carfu_strafe_force`. Any shunt that runs ends an edge lock.
 */
export function shunt(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  const asked = h.input.carfu?.shunt ?? 0;
  if (st.grounded && asked !== 0 && body.speed > SHUNT_MIN_SPEED && c.shuntCooldown <= 0) {
    fillBoostBar(h, SHUNT_FILL);
    c.shuntCooldown = s.carfuShuntDuration + SHUNT_EXTRA_COOLDOWN;
    c.shuntTime = s.carfuShuntDuration;
    c.shuntLeft = asked === 1;
    st.sounds.shunt = true;
    body.addLocalTorque(0, 0, (c.shuntLeft ? SHUNT_ROLL : -SHUNT_ROLL) * h.inertia.roll);
  }
  if (c.shuntTime > 0) {
    c.shuntTime -= dt;
    // Across the track, to the left: the car's up × the track's direction.
    const left = tmp.crossVectors(body.up, st.trackForward).normalize();
    const force = s.carfuStrafeForce * s.mass * (c.shuntLeft ? 1 : -1);
    if (st.grounded) body.addForce(left, force);
    st.edgeLock = false;
  }
  c.shuntCooldown -= dt;
}

/**
 * The jack jump (`0x004de370`): kicks the car up at the wheels the command names, each with
 * `carfu_jumpjack_acc` in one tick, if those wheels are on the ground on the road (all of them at
 * the road's edge, when the car is upright). It needs the car on the ground on this tick and the
 * last (not at the edge), no shunt running, and more than a second since the last jump. The side
 * jumps also push the car away from the lifted side; the all-wheels jump kicks at half strength
 * and earns nothing on landing. A jump starts the car-fu state.
 */
export function jackJump(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  c.jack = 0;
  const edgeUpright = (st.edgeLock || st.inStrip) && body.up.dot(st.trackUp) > JACK_EDGE_UP;
  const usable = st.wheels.map(
    (w) => edgeUpright || (w.grounded && w.normal.dot(body.up) > JACK_WHEEL_UP),
  );
  const command = h.input.carfu?.jack ?? 0;
  if (c.shuntTime > 0 || c.time <= JACK_INTERVAL || command === 0) return;
  if (!st.inStrip && !(st.grounded && st.wasGrounded)) return;
  c.noLandingBonus = false;
  c.jack = command;

  let kick = s.carfuJumpjackAcc;
  let firstShare = 1;
  let mask = 0;
  const all = (bits: number) => [0, 1, 2, 3].every((i) => !(bits & (1 << i)) || usable[i]);
  if (command === JACK_ALL && all(0b1111)) {
    mask = 0b1111;
    kick *= JACK_ALL_SHARE;
    c.noLandingBonus = true;
  } else if (command === JACK_FRONT && all(JACK_WHEELS[JACK_FRONT])) {
    mask = JACK_WHEELS[JACK_FRONT];
    const near = h.targets.near;
    if (near) {
      c.tailToss = near;
      kick *= JACK_TAIL_TOSS_SHARE;
    } else if (
      st.sliding &&
      body.speed > 0 &&
      body.velocity.dot(body.forward) / body.speed < JACK_BACKSLIDE_ALIGNMENT
    ) {
      kick *= JACK_BACKSLIDE_SHARE;
      c.backslideTime = JACK_BACKSLIDE_SECONDS;
      // The first wheel's kick is multiplied by 0: only the front-right wheel kicks.
      firstShare = 0;
    }
  } else if (command === JACK_BACK && all(JACK_WHEELS[JACK_BACK])) {
    mask = JACK_WHEELS[JACK_BACK];
  } else if (command === JACK_LEFT && all(JACK_WHEELS[JACK_LEFT])) {
    mask = JACK_WHEELS[JACK_LEFT];
    body.addForce(body.left, -JACK_SIDE_PUSH * s.mass);
  } else if (command === JACK_RIGHT && all(JACK_WHEELS[JACK_RIGHT])) {
    mask = JACK_WHEELS[JACK_RIGHT];
    body.addForce(body.left, JACK_SIDE_PUSH * s.mass);
  }
  if (mask === 0) return;
  st.sounds.jackJump = true;
  c.active = true;
  c.time = 0;
  const across = s.wheelOffsetWidth * s.scale * JACK_ARM_ACROSS;
  const along = s.wheelOffsetLength * s.scale * JACK_ARM_ALONG;
  for (let i = 0; i < 4; i++) {
    if (!(mask & (1 << i))) continue;
    const x = i % 2 === 0 ? -across : across;
    const z = i < 2 ? -along : along;
    body.addForceAt(body.up, (s.mass * firstShare * kick) / dt, x, -s.wheelOffsetHeight, z);
    firstShare = 1;
  }
}

/** The roll after a jack jump while sliding backwards (`0x004e23f0`): `carfu_jackjump_backslide_roll` for a second. */
export function backslideRoll(h: Handling): void {
  const { settings: s, state: st, body } = h;
  if (!(st.carfu.backslideTime > 0)) return;
  st.carfu.backslideTime -= h.dt;
  body.addLocalTorque(0, 0, -s.carfuJackjumpBackslideRoll * h.inertia.roll);
}

/**
 * The up the righting turns the car to. The original's is the track's up (`+0x1f4`). Ours: the
 * smoothed road normal under the wheels (`+0x280`, which keeps its last value in the air), since
 * where our track's up and the road differ (by 41° to 90° between 8.1 and 8.6 km of t05's medium
 * layout, measured) the spring rolled cars onto their sides and left them there.
 */
function rightingUp(h: Handling): THREE.Vector3 {
  return h.state.groundNormal;
}

/**
 * The self-righting roll (`0x004dd3e0`): a spring about the car's length that turns its up
 * towards `rightingUp`, stiffer while the driver holds the roll. As read, its damping term has the
 * roll rate about the nose with the sign of a push, not of a brake; it is kept so.
 */
export function rollSpring(h: Handling): void {
  const { state: st, body } = h;
  const k = h.input.carfu?.roll ? ROLL_SPRING_HELD : ROLL_SPRING;
  const up = rightingUp(h);
  let angle = Math.asin(Math.max(-1, Math.min(1, body.left.dot(up))));
  if (body.up.dot(up) < 0) angle = Math.PI * Math.sign(angle) - angle;
  const inertia = h.inertia.roll;
  const rate = body.angularVelocity.dot(body.forward);
  body.addLocalTorque(0, 0, angle * k - rate * Math.sqrt(k / inertia) * 2);
}

/**
 * The torpedo in flight (`0x004dcd20`, `0x004e0860`), instead of every other force: the car points
 * at its aim (the locked car, or the track's direction), keeps only its roll, holds 4 above the
 * track, loses its speed across the track, and is pushed along the aim. It rolls at
 * `torpedo_spin_acc` up to `torpedo_spin_max_speed` for 1.5 s, then rights itself; it ends after
 * 2 s or once it has passed its target, and the car rights itself.
 */
export function torpedoForces(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  if (!c.torpedo) return;
  c.torpedoTime += dt;
  if (c.torpedoTime > TORPEDO_SECONDS) endTorpedo(h);
  else torpedoFlight(h);
  if (!c.torpedo) return;
  if (c.torpedoTime > TORPEDO_SPIN_SECONDS) rollSpring(h);
  else if (Math.abs(body.angularVelocity.dot(body.forward)) < s.torpedoSpinMaxSpeed) {
    body.addLocalTorque(0, 0, s.torpedoSpinAcc * -c.torpedoRoll * h.inertia.roll);
  }
}

/** One tick of the torpedo's flight (`0x004dcd20`). */
function torpedoFlight(h: Handling): void {
  const { settings: s, state: st, body, dt } = h;
  const c = st.carfu;
  const ahead = h.targets.ahead;
  if (
    !c.torpedoTarget &&
    ahead &&
    ahead.position.distanceToSquared(body.position) < TORPEDO_RANGE ** 2
  ) {
    c.torpedoTarget = ahead;
    c.torpedoDistance = Number.MAX_VALUE;
  }
  const aim = new THREE.Vector3();
  let distance = TORPEDO_RANGE;
  const target = c.torpedoTarget && current(h, c.torpedoTarget);
  if (!target) aim.copy(st.trackForward);
  else {
    aim.subVectors(target.position, body.position);
    distance = aim.length();
    aim.divideScalar(distance);
    if (distance > TORPEDO_RANGE) {
      aim.copy(st.trackForward);
      distance = c.torpedoDistance;
    }
  }
  if (!(distance <= c.torpedoDistance || distance >= TORPEDO_PASS)) {
    endTorpedo(h);
    return;
  }
  // Point the nose at the aim, the up as near the car's as it can stay.
  const z = aim.clone().negate();
  const x = new THREE.Vector3().crossVectors(body.up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  body.setRotation(
    new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)),
  );
  body.setAngularVelocity(aim.clone().multiplyScalar(body.angularVelocity.dot(aim)));
  c.torpedoDistance = distance;
  const along = aim.dot(body.velocity);
  const m = s.mass;
  if (distance / along > TORPEDO_HEIGHT_LEAD) {
    const height = tmp.subVectors(body.position, st.trackPoint).dot(st.trackUp);
    const climb = body.velocity.dot(st.trackUp);
    const a =
      ((TORPEDO_HEIGHT - height - TORPEDO_HEIGHT_DAMPING * climb) * 2) / TORPEDO_HEIGHT_TIME;
    body.addForce(st.trackUp, m * a);
  }
  // Across the track (not normalised, as read).
  const across = new THREE.Vector3().crossVectors(st.trackUp, aim);
  body.addForce(across, (m * -body.velocity.dot(across)) / dt);
  if (along > st.speedLimit + TORPEDO_OVER_LIMIT) {
    const change = aim.clone().multiplyScalar(TORPEDO_TOP_SPEED).sub(body.velocity);
    body.addForce(change, m / dt);
  } else body.addForce(aim, TORPEDO_PUSH * m);
}

/** The target's latest state, from this tick's targets when it is still among them. */
function current(h: Handling, target: OtherCar): OtherCar {
  return h.targets.all.find((car) => car.id === target.id) ?? target;
}

/** A torpedo ends: the car rights itself (`+0x4a6`). */
export function endTorpedo(h: Handling): void {
  const c = h.state.carfu;
  if (!c.torpedo) return;
  c.torpedo = false;
  c.righting = true;
}
