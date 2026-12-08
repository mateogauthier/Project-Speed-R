// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * What happens when two cars touch (`0x00439d80`, docs/executable/boost-and-car-fu.md): the
 * original scores each car-fu move the cars are making against the other car (`0x003e6200` and
 * its eight scorers at `0x00577af0`), runs the best one as a hit (`0x003e6e70` and the move's
 * own reaction), and otherwise gives the slower-closing car a small knock (`0x004d8410`).
 * Pure logic on the cars' handling; the caller finds the contacts and applies the pushes.
 */

import * as THREE from "three";
import {
  changeHealth,
  endTorpedo,
  fillBoostBar,
  releaseLock,
  startHitState,
} from "./handling/index.ts";
import type { Handling } from "./handling/index.ts";

/** A car in a contact, as the hit logic needs it. */
export interface HitCar {
  handling: Handling;
  /** The driver is racing (driver state 2). */
  racing: boolean;
  /** The human player's car: a shorter stun. */
  player: boolean;
  /** Pushes on the car's body for its next step: a world force at a point in the car's axes, and a torque in the car's axes. */
  addForceAt(direction: THREE.Vector3, magnitude: number, x: number, y: number, z: number): void;
  addLocalTorque(x: number, y: number, z: number): void;
}

/** The car-fu hits, by the original's kind numbers (`attack+0x10`) and debug names. */
export const HIT = {
  shunt: 0,
  smackDown: 1,
  tailToss: 2,
  hyperspin: 3,
  boostBash: 4,
  roundHouse: 5,
  spinAttack: 6,
  torpedo: 7,
  hardHit: 9,
} as const;
export type HitKind = (typeof HIT)[keyof typeof HIT];

export interface Hit {
  kind: HitKind;
  /** The hit's score: the victim's damage and the attacker's reward scale with it. */
  score: number;
  attacker: HitCar;
  victim: HitCar;
}

/** A car takes part in hits only this long after its last one (`0x004d3c00`). */
const HIT_INTERVAL = 0.5;
/** Scores (`0x003e7200`…`0x003e7730`). */
const SCORE_STRONG = 250;
const SCORE_SPIN = 200;
const SCORE_SHUNT = 150;
const SCORE_TAIL_TOSS = 200;
/** The speed-based scores: `SPEED_SCORE` · closing speed + `SPEED_SCORE_BASE` (`0x005ec6c0`, `0x005ec6c8`). */
const SPEED_SCORE = 2;
const SPEED_SCORE_BASE = 50;
/** A boost bash needs this share of the closing speed and this closing speed (`0x005ec6c4`), within this long of the boost's start. */
const BOOST_BASH_SHARE = 0.5;
const BOOST_BASH_SPEED = 10;
const BOOST_BASH_SECONDS = 1;
/** A hard hit needs this closing speed (`0x005ec6bc`). */
const HARD_HIT_SPEED = 50;
/** An attacker in the zone scores three times as much. */
const ZONE_FACTOR = 3;
/** The victim loses this much health per point of score (`0x005ebf88`)… */
const DAMAGE_PER_SCORE = 0.002;
/** …and the attacker's boost bar gains this much (`0x005ebf1c`), twice as much driving backwards. */
const FILL_PER_SCORE = 0.001;
const BACKWARDS_FACTOR = 2;
/** Without a hit, the car closing the least loses this much health per unit of closing speed (`0x005ebf90`). */
const KNOCK_DAMAGE = 0.0005;
/** A victim spun by a hit gets this yaw acceleration, the way it already turns (`0x004dca10`). */
const SPIN_KICK = 25;
/** A victim thrown by a tail toss or a hyperspin is lifted at its tail with this acceleration × `magical_scale` (`0x004d7eb0`). */
const THROW_LIFT = 800;

const ready = (car: HitCar) => car.racing && car.handling.state.carfu.sinceHit > HIT_INTERVAL;
const inZone = (car: HitCar) => car.handling.state.boostLevel === 4;

/**
 * The best move of `attacker` against `victim` (`0x003e6200`'s loop over the eight scorers), or
 * null. `speed` is the closing speed and `share` the attacker's part of it.
 */
function bestMove(attacker: HitCar, victim: HitCar, speed: number, share: number): Hit | null {
  if (!victim.racing || inZone(victim)) return null;
  if (!ready(attacker) || !ready(victim)) return null;
  const a = attacker.handling.state;
  const c = a.carfu;
  const grounded = attacker.handling.isGrounded();
  const speedScore = SPEED_SCORE * speed + SPEED_SCORE_BASE;
  const moves: [boolean, HitKind, number][] = [
    [c.torpedo, HIT.torpedo, SCORE_STRONG],
    [c.hyperspin, HIT.hyperspin, SCORE_STRONG],
    [c.shuntCooldown > 0, HIT.shunt, SCORE_SHUNT],
    [
      share > BOOST_BASH_SHARE &&
        speed > BOOST_BASH_SPEED &&
        a.boostLevel !== 0 &&
        c.boostElapsed < BOOST_BASH_SECONDS,
      HIT.boostBash,
      speedScore,
    ],
    [c.spinning && c.spinTarget > Math.PI, HIT.roundHouse, SCORE_SPIN],
    [c.spinning && c.spinTarget < 2 * Math.PI, HIT.spinAttack, SCORE_SPIN],
    [c.airborne && !grounded, HIT.smackDown, SCORE_STRONG],
    [
      speed > HARD_HIT_SPEED && attacker.handling.body.speed > victim.handling.body.speed,
      HIT.hardHit,
      speedScore,
    ],
  ];
  let best: Hit | null = null;
  for (const [ok, kind, score] of moves) {
    if (ok && score > (best?.score ?? 0)) best = { kind, score, attacker, victim };
  }
  return best;
}

/**
 * A contact between cars `a` and `b` (`0x00439d80`), with `normal` pointing from `a` to `b`: the
 * closing speeds along it decide who hits whom. Returns the hit, if any.
 */
export function carContact(a: HitCar, b: HitCar, normal: THREE.Vector3): Hit | null {
  const va = a.handling.body.velocity.dot(normal);
  const vb = -b.handling.body.velocity.dot(normal);
  const closing = va + vb;
  // Ours: cars that touch without closing (resting side by side) have no shares.
  if (!(Math.abs(closing) > 1e-6)) return null;
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const shareA = clamp(va / closing);
  const shareB = clamp(vb / closing);
  const speed = Math.abs(closing);
  const fromA = bestMove(a, b, speed, shareA);
  const fromB = bestMove(b, a, speed, 1 - shareA);
  const scoreA = fromA?.score ?? 0;
  const scoreB = fromB?.score ?? 0;
  let hit: Hit | null = null;
  if (scoreA + scoreB > 0) hit = scoreA > scoreB ? fromA : scoreA !== scoreB ? fromB : null;
  if (!hit) {
    changeHealth((shareB < shareA ? b : a).handling, -KNOCK_DAMAGE * speed);
    return null;
  }
  if (inZone(hit.attacker)) hit.score *= ZONE_FACTOR;
  applyHit(hit);
  return hit;
}

/**
 * A hit (`0x003e6e70`, then the move's own method): the victim loses health, the attacker's bar
 * fills, both cars start their wait for the next hit and a torpedo among them ends; then the
 * victim's reaction.
 */
export function applyHit(hit: Hit): void {
  const { attacker, victim, kind } = hit;
  changeHealth(victim.handling, -DAMAGE_PER_SCORE * hit.score);
  const backwards = attacker.handling.state.carfu.backwards;
  fillBoostBar(attacker.handling, FILL_PER_SCORE * hit.score * (backwards ? BACKWARDS_FACTOR : 1));
  for (const car of [attacker, victim]) {
    car.handling.state.carfu.sinceHit = 0;
    endTorpedo(car.handling);
  }
  victim.handling.state.carfu.sinceTaken = 0;
  const stun = kind !== HIT.hyperspin && kind !== HIT.tailToss;
  const spin = kind !== HIT.shunt && kind !== HIT.hardHit && kind !== HIT.tailToss;
  const thrown = kind === HIT.hyperspin || kind === HIT.tailToss;
  if (stun) startHitState(victim.handling, victim.player);
  if (spin) spinKick(victim);
  if (thrown) throwCar(victim);
}

/** The victim slides and its yaw is kicked the way it turns (`0x004dca10`). */
function spinKick(car: HitCar): void {
  const h = car.handling;
  h.state.sliding = true;
  const side = Math.sign(h.body.angularVelocity.dot(h.body.up));
  car.addLocalTorque(0, side * SPIN_KICK * h.inertia.yaw, 0);
}

/** The victim's tail is thrown up, and an edge lock ends (`0x004d7eb0`). */
function throwCar(car: HitCar): void {
  const h = car.handling;
  const s = h.settings;
  if (h.state.edgeLock) releaseLock(h);
  car.addForceAt(h.body.up, s.mass * THROW_LIFT * s.scale, 0, 0, s.box.length / 2);
}

/** The tail toss (`0x004de370`): a front jack jump onto the car at the near sensor, unless it is in the zone. */
export function tailToss(attacker: HitCar, victim: HitCar): Hit | null {
  if (inZone(victim)) return null;
  // Built directly, not through the scorers: no zone factor.
  const hit: Hit = { kind: HIT.tailToss, score: SCORE_TAIL_TOSS, attacker, victim };
  applyHit(hit);
  return hit;
}
