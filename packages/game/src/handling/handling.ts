// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original game's handling update, rebuilt from docs/executable/vehicle-handling.md. Pure
 * logic: it reads a rigid body's state, the wheel rays' results and the track's frame, and
 * produces the forces for one tick. The physics engine is the caller's (see vehicle.ts).
 *
 * Covered: the normal driving path (gravity, suspension, downforce, engine, steering, friction,
 * drift and slide, track following, boost) and guided jumps (jump.ts). Not covered, because the
 * original's code for them isn't read yet: the road edge and grinding, car-fu moves, speed-up
 * pads and the slipstream.
 */

import * as THREE from "three";
import { boxInertia, HandlingBody, type Inertia } from "./body.ts";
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
import {
  createHandlingState,
  type HandlingInput,
  type HandlingState,
  type TrackFrame,
  type WheelHit,
} from "./state.ts";

/** A wheel this close to the road's edge (folded `u`) raises the off-road flag. */
const OFF_ROAD_U = 0.15;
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
/** The boost bar fills above this speed, by up to `BOOST_FILL_MAX_EXCESS` of speed over it. */
const BOOST_FILL_SPEED = 55;
const BOOST_FILL_MAX_EXCESS = 10;

export class Handling {
  readonly body = new HandlingBody();
  readonly inertia: Inertia;
  readonly engine: EngineState = createEngine();
  state: HandlingState;

  /** The tick in progress: its length, the inputs, and the throttle (the steering can open it). */
  dt = 0;
  input: HandlingInput = { throttle: 0, steering: 0, strafe: 0, boost: false, slide: false };
  throttle = 0;

  constructor(readonly settings: HandlingSettings) {
    this.inertia = boxInertia(settings);
    this.state = createHandlingState(settings);
  }

  /** Back to a car at rest, after it is placed on the track. The boosts in hand are kept. */
  reset(track: TrackFrame): void {
    const { boosts, boostFill } = this.state;
    const st = (this.state = createHandlingState(this.settings));
    st.boosts = boosts;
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
   * One tick (`0x004e23f0`). `body.read` must have been called with the body's current state.
   * Afterwards the body holds the tick's force and torque and any velocity the handling set.
   */
  update(
    dt: number,
    input: HandlingInput,
    wheels: readonly WheelHit[],
    bodyContact: boolean,
    track: TrackFrame,
  ): void {
    const { state: st, body } = this;
    this.dt = dt;
    this.input = input;
    this.throttle = input.throttle;

    this.readTrack(track);
    this.readWheels(wheels, bodyContact);
    st.trackRight.crossVectors(st.trackForward, st.groundNormal).normalize();
    this.lookAhead(track);
    jumpProgress(this, track);
    this.updateState(track);

    // A wrecked car (`+0x498`) brakes to a halt on the ground.
    if (st.wrecked && st.grounded) body.addForce(body.velocity, -this.settings.mass);
    // In a guided jump the car is carried along the path, and nothing else applies.
    if (st.jump.active && jumpForces(this)) {
      body.clearIfNotFinite();
      st.previousSteering = input.steering;
      return;
    }

    if (!st.jumpRefused) curvatureFollowing(this);
    gravity(this);
    boostThrust(this);
    suspension(this);
    downforce(this);
    brake(this);
    if (st.sliding) {
      alignForce(this, 1, true);
      slideDrag(this);
      slideSteering(this);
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
    body.clearIfNotFinite();

    st.previousSteering = input.steering;
  }

  /** The track's frame at the car (`0x004dc220`). */
  private readTrack(track: TrackFrame): void {
    const st = this.state;
    st.trackPoint.copy(track.here.position);
    st.trackForward.copy(track.here.forward);
    st.trackUp.copy(track.here.up);
    st.trackLeft.crossVectors(st.trackUp, st.trackForward);
  }

  /** The wheel rays' results (`0x004db7e0`). */
  private readWheels(hits: readonly WheelHit[], bodyContact: boolean): void {
    const { settings: s, state: st } = this;
    const normals = new THREE.Vector3();
    st.wheelInGrindStrip = false;
    st.offRoad = false;
    let wasOnWheels = false;
    let onWheels = false;
    for (let i = 0; i < 4; i++) {
      const wheel = st.wheels[i]!;
      const hit = hits[i]!;
      wheel.wasGrounded = wheel.grounded;
      wasOnWheels ||= wheel.wasGrounded;
      wheel.distance = hit.distance;
      wheel.normal.copy(hit.normal);
      wheel.u = hit.u > 1 ? 2 - hit.u : hit.u;
      wheel.grounded = hit.distance > 0 && hit.distance < s.suspensionLength;
      wheel.inGrindStrip = false;
      if (!wheel.grounded) continue;
      normals.add(wheel.normal);
      wheel.inGrindStrip = wheel.u > s.grindUMin && wheel.u < s.grindUMax;
      st.wheelInGrindStrip ||= wheel.inGrindStrip;
      if (wheel.u < OFF_ROAD_U) st.offRoad = true;
      // A wheel on the very edge doesn't count as on the ground.
      if (wheel.u < s.grindUMin) wheel.grounded = false;
      onWheels ||= wheel.grounded;
    }
    // The new normals are added to the previous average: it is smoothed, and kept in the air.
    st.groundNormal.add(normals).normalize();
    st.bodyContact = bodyContact;
    st.grounded = bodyContact || onWheels;
    st.wasGrounded = bodyContact || wasOnWheels;
  }

  /** Where the track goes ahead of the car (`0x004dbbf0`). */
  private lookAhead(track: TrackFrame): void {
    const { settings: s, state: st, body } = this;
    if (body.position.distanceToSquared(st.trackPoint) > s.trackalignMaxDistance) return;
    const along = body.velocity.dot(st.trackForward);
    if (along > 0) {
      const target = track.ahead(along * s.trackalignSecondsAheadToLook);
      st.target.copy(target.position);
      st.targetForward.copy(target.forward);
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

    if (body.speed > BOOST_FILL_SPEED && st.grounded) {
      const excess = Math.min(body.speed - BOOST_FILL_SPEED, BOOST_FILL_MAX_EXCESS);
      this.fillBoostBar(s.boostbarSpeedIncreaseEffect * dt * excess);
    }

    this.updateSlideState();

    if (st.sliding) {
      if (body.speed > 0) st.thrust.copy(body.direction);
      else st.thrust.set(0, 0, 0);
    } else if (body.forward.dot(st.trackForward) < 0) st.thrust.set(0, 0, 0);
    else st.thrust.copy(body.forward);

    st.reversing = st.grounded && body.velocity.dot(body.forward) < REVERSING_SPEED && !st.sliding;
    updateEngineSpeed(this.engine, s.engine, dt, body.speed, this.throttle);
    updateGears(this.engine, s.engine, dt, st.reversing);

    if (!st.drifting) st.driftAmount = 0;
    const first = s.boostMaxSpeed[0];
    st.speedLimit = s.boostMaxSpeed[Math.max(st.boostLevel - 1, 0)]!;
    if (st.sliding && st.boostLevel !== 4) {
      st.speedLimit = first + SLIDE_SPEED_LIMIT_SHARE * (st.speedLimit - first);
    }
    st.slideTime = st.sliding ? st.slideTime + dt : 0;

    this.updateBoost();

    st.offRoadTime = st.offRoad ? st.offRoadTime + dt : 0;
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
    // The wide cone opens up to the look-ahead target on the target's side.
    const toTarget = st.target.clone().sub(body.position).normalize();
    toTarget.addScaledVector(body.up, -toTarget.dot(body.up)).normalize();
    if (left.dot(toTarget) > 0) {
      if (forward.dot(toTarget) < forward.dot(wideLeft)) wideLeft.copy(toTarget);
    } else if (forward.dot(toTarget) < forward.dot(wideRight)) wideRight.copy(toTarget);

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
        // Releasing the throttle and pressing it again ends the slide, a gear down.
        if (st.releasedThrottle && this.throttle > 0) {
          if (this.engine.gear > 0) this.engine.gear--;
          st.releasedThrottle = false;
          st.sliding = false;
        }
      }
      const inNarrowCone =
        nose < left.dot(turned(SLIDE_NARROW_CONE)) && nose > left.dot(turned(-SLIDE_NARROW_CONE));
      if (!inNarrowCone) st.alignedTime = 0;
      else {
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
  }

  /** Boost requests and the boost's timer (`0x004d9ed0`, `0x004d85a0`). */
  private updateBoost(): void {
    const { settings: s, state: st, body, dt } = this;
    const along = body.velocity.dot(st.trackForward);
    if (this.input.boost && st.boostLevel !== 4 && (!st.sliding || st.aligned)) {
      const moving =
        body.speed < BOOST_MIN_SPEED
          ? body.forward.dot(st.trackForward) > BOOST_STANDING_ALIGNMENT
          : along > BOOST_MIN_SPEED;
      if (moving && st.boosts > 0) {
        st.boosts--;
        st.boostLevel++;
        st.boostTime = s.boostDuration[st.boostLevel - 1]!;
        if (st.boostLevel < 4) st.boostKick = BOOST_KICK_SECONDS;
      }
    }
    if (st.boostLevel === 0) return;
    if (st.boostLevel === 4 && along < ZONE_MIN_SPEED) st.boostTime = 0;
    st.boostTime -= dt;
    if (st.boostTime <= 0) st.boostLevel = 0;
  }

  /** Adds to the boost bar; a full bar becomes one more boost (`0x004e4e50`). */
  private fillBoostBar(amount: number): void {
    const { settings: s, state: st } = this;
    st.boostFill = Math.max(0, Math.min(1, st.boostFill + amount));
    if (st.boostFill >= 1 && st.boosts < s.boostbarMaxBoosts) {
      st.boosts++;
      st.boostFill = 0;
    }
  }
}
