// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original game's handling update, rebuilt from docs/executable/vehicle-handling.md. Pure
 * logic: it reads a rigid body's state, the wheel rays' results and the track's frame, and
 * produces the forces for one tick. The physics engine is the caller's (see vehicle.ts).
 *
 * Covered: the normal driving path (gravity, suspension, downforce, engine, steering, friction,
 * drift and slide, track following, boost), guided jumps (jump.ts), the road edge with its
 * grinding (edge.ts), the bars (bars.ts), the car-fu moves (carfu.ts) and the speed-up pads'
 * push (speedup-pads.ts). Not covered: the slipstream.
 */

import * as THREE from "three";
import { changeHealth, fillBoostBar, HEALTH_REGAIN, lifeSupport } from "./bars.ts";
import { boxInertia, HandlingBody, type Inertia } from "./body.ts";
import {
  backslideRoll,
  carfuStarts,
  carfuStateUpdate,
  hyperspinForces,
  jackJump,
  quickspin,
  rollSpring,
  shunt,
  torpedoForces,
} from "./carfu.ts";
import {
  edgeBlock,
  exitPush,
  grindingBoostCost,
  hitStateAndArming,
  lockState,
  readContacts,
  readEdges,
  readWheels,
  releaseAhead,
  releaseLock,
  sideKick,
} from "./edge.ts";
import { createEngine, updateEngineSpeed, updateGears, type EngineState } from "./engine.ts";
import {
  alignForce,
  angularDamping,
  boostThrust,
  brake,
  curvatureFollowing,
  downforce,
  drift,
  gravity,
  linearFriction,
  noseAlignment,
  sideFriction,
  slideDrag,
  slideSteering,
  steering,
  strafe,
  suspension,
  traction,
} from "./forces.ts";
import { jumpForces, jumpProgress, jumpStartOrEnd } from "./jump.ts";
import type { HandlingSettings } from "./settings.ts";
import { recordSparks } from "./sparks.ts";
import {
  type CarfuTargets,
  createHandlingState,
  NO_TARGETS,
  type HandlingInput,
  type HandlingState,
  type RoadContact,
  type TrackFrame,
  type WheelHit,
} from "./state.ts";

/** Landing with the nose further than this from the track direction (cos) starts a slide. */
const LANDING_SLIDE_ALIGNMENT = 0.7;
/** Half-angles (rad) of the cones around the track direction that end a slide. */
const SLIDE_NARROW_CONE = 0.3;
const SLIDE_WIDE_CONE = 0.75;
/** Seconds inside the narrow cone after which a slide ends by itself. */
const SLIDE_ALIGNED_SECONDS = 0.3;
/** A steering change larger than this, within the memory time, lets the throttle start a slide. */
const SLIDE_STEERING_CHANGE = 0.1;
const STEERING_MEMORY_SECONDS = 0.5;
const THROTTLE_RELEASED = 1e-6;
/** Velocity along the car's forward below which it counts as reversing. */
const REVERSING_SPEED = -0.01;
/** Seconds for the steering authority to return to 1. */
const STEERING_AUTHORITY_SECONDS = 3;
/** While sliding, the boost's speed limit keeps this share of what exceeds level 1's. */
const SLIDE_SPEED_LIMIT_SHARE = 0.1;
/** A boost needs this speed along the track, or, slower, this alignment with it (cos). */
const BOOST_MIN_SPEED = 10;
const BOOST_STANDING_ALIGNMENT = 0.6;
/** The zone (boost level 4) ends below this speed along the track. */
const ZONE_MIN_SPEED = 20;
const BOOST_KICK_SECONDS = 0.2;
/** A speed-up needs a thrust direction at least this long, squared (`0x005ebe3c`). */
const SPEEDUP_MIN_THRUST2 = 0.1;
/** The speed-up's second timer (`+0x528`), set by `0x004d8710`. */
export const SPEEDUP_FLASH_SECONDS = 0.2;
/** The boost bar fills above this speed, by up to `BOOST_FILL_MAX_EXCESS` of speed over it. */
const BOOST_FILL_SPEED = 55;
const BOOST_FILL_MAX_EXCESS = 10;
/** In the hit state the car is braked by its speed, up to this much (`0x004e23f0`). */
const HIT_BRAKE_MAX = 20;

/** Ours: how long a slide against the road's edge lasts before it ends (s). */
const EDGE_STUCK_SECONDS = 0.5;
/** Ours: how long away from the edge ends the way out (s). */
const EDGE_AWAY_SECONDS = 0.3;

export class Handling {
  readonly body = new HandlingBody();
  readonly inertia: Inertia;
  readonly engine: EngineState = createEngine();
  state: HandlingState;

  /** The tick in progress: its length, the inputs, and the throttle (the steering can open it). */
  dt = 0;
  input: HandlingInput = { throttle: 0, steering: 0, strafe: 0, boost: false, slide: false };
  throttle = 0;
  /** Scratch for the direction at the car's `u` (`+0x2b0`). */
  private readonly alongDirection = new THREE.Vector3();
  /** The human player's car: its hit state ends as soon as the strip locks it (`0x004da120`). */
  player = true;
  /**
   * The driver is racing (driver state 2): the bars' rules that need it (grinding's cost, the
   * health's regain, a wreck when the health runs out). Ours: the caller says not wrecked.
   */
  racing = true;
  /** The driver is destroyed (driver state 4): health regained puts it back to racing. */
  destroyed = false;
  /** The other cars the car-fu moves aim at, refreshed by the caller before each tick. */
  targets: CarfuTargets = { ...NO_TARGETS, all: [] };

  constructor(readonly settings: HandlingSettings) {
    this.inertia = boxInertia(settings);
    this.state = createHandlingState(settings);
  }

  /**
   * Back to a car at rest, after it is placed on the track. The boosts in hand and the zone count
   * are kept.
   */
  reset(track: TrackFrame): void {
    const { boosts, boostFill, zones } = this.state;
    const st = (this.state = createHandlingState(this.settings));
    st.boosts = boosts;
    st.zones = zones;
    st.boostFill = boostFill;
    st.groundNormal.copy(track.here.up);
    this.readTrack(track);
    const ahead = track.ahead(1);
    st.target.copy(ahead.position);
    st.targetForward.copy(ahead.forward);
    st.nextUp.copy(track.here.up);
    st.nextForward.copy(track.here.forward);
    Object.assign(this.engine, createEngine());
  }

  /**
   * A speed-up (`0x004d8710`, read in part): a source (the start boost, a speed-up pad, a whole
   * turn in a jump) gives the car a speed-up pad's push for `speedup_square_duration` and the
   * boost's opening kick, unless the car's thrust direction is nothing (it faces against the
   * track), and starts its second 0.2 s timer (`+0x528`, `HandlingState.speedupFlash`). Ours: one
   * push at a time, where the original keeps a list of sources, each pushing once. Returns whether
   * it was given.
   */
  speedup(): boolean {
    const st = this.state;
    if (st.thrust.lengthSq() < SPEEDUP_MIN_THRUST2) return false;
    st.speedupTime = this.settings.speedupSquareDuration;
    st.boostKick = BOOST_KICK_SECONDS;
    st.speedupFlash = SPEEDUP_FLASH_SECONDS;
    st.sounds.speedup = true;
    return true;
  }

  /**
   * One tick (`0x004e23f0`). `body.read` must have been called with the body's current state.
   * `contacts` are the road contacts of the car's shapes in the last physics step. Afterwards the
   * body holds the tick's force and torque and any velocity or position the handling set.
   */
  update(
    dt: number,
    input: HandlingInput,
    wheels: readonly WheelHit[],
    contacts: readonly RoadContact[],
    track: TrackFrame,
  ): void {
    const { state: st, body } = this;
    this.dt = dt;
    this.input = input;
    this.throttle = input.throttle;
    // Cleared at the start of each tick (`0x004e1a70`).
    st.impact = false;
    st.impactSpeed = 0;
    st.edgeWreck = false;
    // `edgeCaught` (`+0x4a9`) isn't cleared here: only the edge catch writes it, so curvature
    // following reads the value from the last tick the catch ran.

    // The sparks come first (`0x004e1350`), from the last tick's wheels and the step's contacts.
    recordSparks(this, contacts, dt);
    this.readTrack(track);
    // The look-ahead comes before the wheels, as in `0x004dc7d0`: its release pushes with the
    // previous tick's side flag, and the turn side uses the previous tick's `+0x298`.
    this.lookAhead(track);
    readWheels(this, wheels);
    readContacts(this, contacts);
    this.refreshGrounded();
    readEdges(this, track.backwards ?? false);
    // `+0x298`: across the track along the ground, from the direction at the car's `u` (`+0x2b0`,
    // `0x004dac50`): the track's direction, and where the car is between two profile keys, turned
    // halfway towards the direction one tick ahead. When the two keys' profiles differ and one of
    // the car flags `+0x4aa`, `+0x48b`, `+0x7a4..+0x7a7` is set, the original first rebuilds it
    // from those profiles at the car's `u`; that part (with its roll correction) isn't worked
    // out, so the track's direction stands in for it (ours).
    const along = this.alongDirection.copy(st.trackForward);
    if (st.section) along.add(st.nextForward).normalize();
    st.trackRight.crossVectors(along, st.groundNormal).normalize();
    jumpProgress(this, track);
    this.updateState(track);

    // A wrecked car (`+0x498`) brakes to a halt on the ground.
    if (st.wrecked && st.grounded) body.addForce(body.velocity, -this.settings.mass);
    const c = st.carfu;
    if (c.righting) rollSpring(this);
    // In a guided jump the car is carried along the path, and nothing else applies.
    if (st.jump.active && jumpForces(this)) {
      body.clearIfNotFinite();
      st.previousSteering = input.steering;
      return;
    }

    if (!st.jumpRefused) curvatureFollowing(this);
    // A torpedo flies by its own forces alone, without gravity.
    if (c.torpedo) {
      torpedoForces(this);
      body.clearIfNotFinite();
      st.previousSteering = input.steering;
      return;
    }
    quickspin(this);
    gravity(this);
    jackJump(this);
    backslideRoll(this);
    // The car-fu state, just after a jack jump, has none of the driving forces.
    if (!c.active) this.drive();
    body.clearIfNotFinite();

    st.previousSteering = input.steering;
  }

  /** The driving forces, which the car-fu state switches off (step 9 of `0x004e23f0`). */
  private drive(): void {
    const { state: st, body } = this;
    const c = st.carfu;
    boostThrust(this);
    if (!c.righting) suspension(this);
    downforce(this);
    if (st.hitState) {
      body.addForce(body.direction, -Math.min(body.speed, HIT_BRAKE_MAX) * this.settings.mass);
    } else {
      brake(this);
      exitPush(this);
      if (st.sliding) {
        alignForce(this, 1, true);
        slideDrag(this);
        if (c.hyperspin) hyperspinForces(this);
        else if (!c.spinning) slideSteering(this);
      } else {
        linearFriction(this);
        steering(this);
        traction(this);
        noseAlignment(this);
        angularDamping(this);
        if (!sideFriction(this)) st.drifting = false;
        else if (st.wasGrounded) {
          st.drifting = true;
          drift(this);
        } else st.sliding = true;
      }
      strafe(this);
      // A spin skips the whole of `0x004ddab0`: the shunt and the side kick.
      if (!c.spinning) {
        shunt(this);
        sideKick(this);
      }
    }
    edgeBlock(this);
  }

  /** The track's frame at the car (`0x004dc220`), and the road's cross-section there. */
  private readTrack(track: TrackFrame): void {
    const st = this.state;
    st.trackPoint.copy(track.here.position);
    st.trackForward.copy(track.here.forward);
    st.trackUp.copy(track.here.up);
    st.trackLeft.crossVectors(st.trackUp, st.trackForward);
    st.section = track.section ?? null;
  }

  /** Body contact, the edge lock or a wheel on the ground: the original's "grounded" test. */
  isGrounded(): boolean {
    const st = this.state;
    return st.bodyContact || st.edgeLock || st.wheels.some((w) => w.grounded);
  }

  /** The same test with the previous tick's wheel flags (and the current contact and lock). */
  wasGroundedBefore(): boolean {
    const st = this.state;
    return st.bodyContact || st.edgeLock || st.wheels.some((w) => w.wasGrounded);
  }

  /** Brings `grounded` and `wasGrounded` up to date with the wheels, contacts and lock. */
  private refreshGrounded(): void {
    this.state.grounded = this.isGrounded();
    this.state.wasGrounded = this.wasGroundedBefore();
  }

  /** After the physics step (`0x004e1350`): grinding wears the boost bar while `racing`. */
  afterStep(racing: boolean): void {
    grindingBoostCost(this, racing);
  }

  /** Where the track goes ahead of the car (`0x004dbbf0`). */
  private lookAhead(track: TrackFrame): void {
    const { settings: s, state: st, body } = this;
    const limit = s.trackalignMaxDistance;
    if (body.position.distanceToSquared(st.trackPoint) > limit * limit) return;
    const along = body.velocity.dot(st.trackForward);
    if (along > 0) {
      const target = track.ahead(along * s.trackalignSecondsAheadToLook);
      st.target.copy(target.position);
      st.targetForward.copy(target.forward);
      releaseAhead(this, target.enclosed ?? false);
    }
    const next = track.ahead(along * this.dt);
    st.nextUp.copy(next.up);
    st.nextForward.copy(next.forward);
    st.turnSide = st.targetForward.dot(st.trackRight);
    st.trackPitch = Math.asin(Math.max(-1, Math.min(1, st.trackUp.dot(st.nextForward))));
  }

  /** Flags, timers, engine and boost (`0x004da120`). */
  private updateState(track: TrackFrame): void {
    const { settings: s, state: st, body, dt } = this;
    jumpStartOrEnd(this, track);
    if (!st.grounded) {
      st.drifting = false;
      st.sliding = false;
    } else if (st.boostLevel === 4) {
      st.sliding = true;
      st.slideTime = 0;
    }
    if (st.sliding) st.drifting = false;

    if (body.speed > BOOST_FILL_SPEED && !st.edgeLock && st.grounded) {
      const excess = Math.min(body.speed - BOOST_FILL_SPEED, BOOST_FILL_MAX_EXCESS);
      this.fillBoostBar(s.boostbarSpeedIncreaseEffect * dt * excess);
    }

    hitStateAndArming(this, this.player);
    carfuStateUpdate(this);
    lockState(this);
    this.refreshGrounded();
    this.updateSlideState();

    if (st.sliding) {
      if (body.speed > 0) st.thrust.copy(body.direction);
      else st.thrust.set(0, 0, 0);
    } else if (body.forward.dot(st.trackForward) < 0) st.thrust.set(0, 0, 0);
    else st.thrust.copy(body.forward);

    st.reversing = st.grounded && body.velocity.dot(body.forward) < REVERSING_SPEED && !st.sliding;
    updateEngineSpeed(this.engine, s.engine, dt, body.speed, this.throttle);
    updateGears(this.engine, s.engine, dt, st.reversing);
    if (this.input.carfu?.lifeSupport) lifeSupport(this);

    if (!st.drifting) st.driftAmount = 0;
    const first = s.boostMaxSpeed[0];
    st.speedLimit = s.boostMaxSpeed[Math.max(st.boostLevel - 1, 0)]!;
    if (st.sliding && st.boostLevel !== 4) {
      st.speedLimit = first + SLIDE_SPEED_LIMIT_SHARE * (st.speedLimit - first);
    }
    // A speed-up pad raises the push's limit while it acts (docs/executable/vehicle-handling.md#boost).
    if (st.speedupTime > 0) st.speedLimit += s.speedupExtraMaxSpeed;
    if (st.carfu.hyperspin) st.sliding = true;
    st.slideTime = st.sliding ? st.slideTime + dt : 0;

    carfuStarts(this);
    this.updateBoost();

    st.offRoadTime = st.offRoad ? st.offRoadTime + dt : 0;
    if (this.racing) changeHealth(this, HEALTH_REGAIN * dt);
    st.steeringAuthority = Math.min(1, st.steeringAuthority + dt / STEERING_AUTHORITY_SECONDS);
  }

  /** When a slide starts and ends (`0x004d9130`). */
  private updateSlideState(): void {
    const { settings: s, state: st, body, dt } = this;
    if (this.input.slide) st.sliding = true;
    const forward = st.trackForward;
    if (st.grounded && !st.wasGrounded && body.forward.dot(forward) < LANDING_SLIDE_ALIGNMENT) {
      st.sliding = true;
    }

    // The track direction turned about the car's up, to the left and to the right.
    const turned = (angle: number) => forward.clone().applyAxisAngle(body.up, angle);
    const wideLeft = turned(SLIDE_WIDE_CONE);
    const wideRight = turned(-SLIDE_WIDE_CONE);
    const left = new THREE.Vector3().crossVectors(body.up, forward);
    // The wide cone opens up to the look-ahead target on the target's side. While locked to the
    // edge it spans from the track direction to a quarter turn towards the target's side.
    const toTarget = st.target.clone().sub(body.position).normalize();
    toTarget.addScaledVector(body.up, -toTarget.dot(body.up)).normalize();
    if (left.dot(toTarget) > 0) {
      if (st.edgeLock) {
        wideRight.copy(forward);
        wideLeft.copy(left);
      }
      if (forward.dot(toTarget) < forward.dot(wideLeft)) wideLeft.copy(toTarget);
    } else {
      if (st.edgeLock) {
        wideRight.copy(left).negate();
        wideLeft.copy(forward);
      }
      if (forward.dot(toTarget) < forward.dot(wideRight)) wideRight.copy(toTarget);
    }

    const change = Math.abs(this.input.steering - st.previousSteering);
    if (change > st.steeringChange) {
      st.steeringChange = change;
      st.steeringChangeTime = STEERING_MEMORY_SECONDS;
    }
    st.steeringChangeTime -= dt;
    if (st.steeringChangeTime < 0) st.steeringChange = 0;

    st.aligned = false;
    if (!st.sliding) {
      st.alignedTime = 0;
      if (st.releasedThrottle && this.throttle > 0) {
        if (st.steeringChange > SLIDE_STEERING_CHANGE) st.sliding = true;
        st.releasedThrottle = false;
      }
    } else if (body.forward.dot(forward) > 0) {
      const nose = left.dot(body.forward);
      if (nose < left.dot(wideLeft) && nose > left.dot(wideRight)) {
        st.aligned = true;
        // Releasing the throttle and pressing it again ends the slide, a gear down, and an edge
        // lock (outside the hit state). The original also does this when a boost starts
        // (`+0x4a5`), which isn't modelled.
        if (st.releasedThrottle && this.throttle > 0) {
          if (this.engine.gear > 0) this.engine.gear--;
          st.releasedThrottle = false;
          st.sliding = false;
          if (st.edgeLock && !st.hitState) releaseLock(this);
        }
        // Throttle with the nose in the window ends a lock, even in the hit state.
        if (this.throttle > 0 && st.edgeLock) {
          releaseLock(this);
          st.sliding = false;
        }
      }
      const inNarrowCone =
        nose < left.dot(turned(SLIDE_NARROW_CONE)) && nose > left.dot(turned(-SLIDE_NARROW_CONE));
      if (!inNarrowCone) st.alignedTime = 0;
      else if (!st.edgeLock) {
        st.alignedTime += dt;
        if (st.alignedTime > SLIDE_ALIGNED_SECONDS) {
          st.alignedTime = 0;
          st.releasedThrottle = false;
          st.sliding = false;
        }
      }
    }
    if (!st.releasedThrottle && Math.abs(this.throttle) < THROTTLE_RELEASED) {
      st.releasedThrottle = true;
    }
    if (body.speed < s.slideMinSpeed) st.sliding = false;
    // Ours: a car that has slid against the road's edge with its body for EDGE_STUCK_SECONDS (not
    // locked to it) gets out: its slide is held off every tick until its body has been away from
    // the edge for EDGE_AWAY_SECONDS. Without it such a car kept sliding along the edge (pressed
    // against it at an angle, the drift rule restarts the slide every tick), its thrust following
    // its motion and its tyres not gripping, so it couldn't turn away (measured on t01: over 8 s
    // against the edge at full lock). The stuck time adds up while the body touches the edge and
    // runs down while it doesn't, so brief touches in a slide are left alone.
    const touching = st.edgeContact && !st.edgeLock;
    if (st.edgeEscape) {
      st.sliding = false;
      st.edgeAwayTime = touching ? 0 : st.edgeAwayTime + dt;
      if (st.edgeAwayTime > EDGE_AWAY_SECONDS || st.edgeLock) {
        st.edgeEscape = false;
        st.edgeStuckTime = 0;
      }
    } else {
      st.edgeStuckTime =
        !st.sliding || st.edgeLock ? 0 : Math.max(0, st.edgeStuckTime + (touching ? dt : -dt));
      if (st.edgeStuckTime > EDGE_STUCK_SECONDS) {
        st.edgeEscape = true;
        st.edgeAwayTime = 0;
        st.sliding = false;
      }
    }
  }

  /** Boost requests and the boost's timer (`0x004d9ed0`, `0x004d85a0`). */
  private updateBoost(): void {
    const { settings: s, state: st, body, dt } = this;
    const c = st.carfu;
    const along = body.velocity.dot(st.trackForward);
    // No boost is asked for in a torpedo, a spin or a hyperspin (`0x004d9ed0`).
    const free = !c.torpedo && !c.spinning && !c.hyperspin;
    if (free && this.input.boost && st.boostLevel !== 4 && (!st.sliding || st.aligned)) {
      const moving =
        body.speed < BOOST_MIN_SPEED
          ? body.forward.dot(st.trackForward) > BOOST_STANDING_ALIGNMENT
          : along > BOOST_MIN_SPEED;
      if (moving && st.boosts > 0) {
        st.boosts--;
        st.boostLevel++;
        st.boostTime = s.boostDuration[st.boostLevel - 1]!;
        if (st.boostLevel < 4) st.boostKick = BOOST_KICK_SECONDS;
        else st.zones++;
      }
    }
    if (st.boostLevel === 0) return;
    if (st.boostLevel === 4 && along < ZONE_MIN_SPEED) st.boostTime = 0;
    st.boostTime -= dt;
    c.boostElapsed += dt;
    if (st.boostTime <= 0) {
      st.boostLevel = 0;
      c.boostElapsed = 0;
    }
  }

  /** Adds to the boost bar; a full bar becomes one more boost (`0x004e4e50`, bars.ts). */
  fillBoostBar(amount: number): void {
    fillBoostBar(this, amount);
  }
}
