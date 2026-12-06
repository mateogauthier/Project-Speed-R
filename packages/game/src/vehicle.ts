// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Prototype handling model. The structure follows what the original's vehicle settings describe
 * (ray-cast wheels on springs, a "fake gravity" that holds the car onto the road along its up
 * vector, a weaker standard gravity in the air, speed-dependent steering), but the formulas are
 * our own approximation: the original's are in the game executable and still need reverse
 * engineering (docs/PLAN.md, Phase 2). See docs/gameplay/vehicle-physics.md.
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { Vec3 } from "@speed-r/formats";
import { applyRoadEdges } from "./edge-grind.ts";
import { GROUP_CAR, GROUP_ROAD, groups, type Rapier } from "./physics-world.ts";
import type { RoadEdges } from "./road-edges.ts";
import type { GuideQuery, TrackGuide } from "./track-guide.ts";
import type { VehicleTuning } from "./tuning.ts";

export interface VehicleControls {
  /** 0..1 */
  throttle: number;
  /** 0..1; reverses once stopped. */
  brake: number;
  /** −1 (left) .. 1 (right) */
  steer: number;
  boost: boolean;
}

export interface VehicleOptions {
  /** Car class 1–4: selects `max_speed_N`. */
  carClass?: 1 | 2 | 3 | 4;
  /**
   * Height of the bottom of the car model below its origin (the model's lowest point), so the
   * suspension holds the model on the road. Defaults to 0.4.
   */
  rideHeight?: number;
  /** Guide sample to start at. Defaults to 0, the start of the layout's first piece. */
  startIndex?: number;
  /** Sideways offset (m, + is right) from the driving line at the start, e.g. a grid slot. */
  startLateral?: number;
  /** The road's edges (`measureRoadEdges`), for the edge catch and grinding. None without. */
  edges?: RoadEdges;
}

/** Wheel mount points (x, z) in the car frame; the car faces −Z. */
const WHEELS: [number, number][] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

/** Time (s) the car takes to cover most of the gap to its top speed. */
const ACCELERATION_TIME = 3.5;
const BRAKE_DECELERATION = 40;
const REVERSE_SPEED = 15;
const REVERSE_ACCELERATION = 12;
/** Fraction of sideways velocity removed per second while grounded. */
const SIDE_GRIP = 9;
/** Yaw rate (rad/s) at full lock and low speed, scaled by `steering_turning_circle`. */
const BASE_YAW_RATE = 1.9;
/**
 * Bump stop: extra spring stiffness (1/s²) once a wheel is compressed past 2.5× its static sag,
 * so hard compressions (landings, dips at speed) don't ground the chassis.
 */
const BUMP_STOP_STIFFNESS = 800;
/** Gap between the bottom of the chassis box and the bottom of the wheels. */
const CHASSIS_CLEARANCE = 0.45;
const AIR_ALIGN = 6;
const AIR_ALIGN_DAMPING = 3;
/** Air guidance spring (1/s²) and damping (1/s) towards the driving line, before softening. */
const AIR_GUIDE_PULL = 2;
const AIR_GUIDE_DAMPING = 2;
/**
 * Seconds a car may stand on terrain or props, or lie still on its side or roof, without a wheel
 * on the road before it's put back on the track (it may still be within `reset_distance` of the
 * driving line, so it would otherwise be stranded).
 */
const OFF_ROAD_RESET_SECONDS = 2;
/** Below this speed (m/s), a car with no wheel on the road counts as stranded even if no wheel
 * touches anything (lying on its roof). Cars in the air over a jump are much faster. */
const STRANDED_SPEED = 3;
/** How many guide samples ahead to look for road when putting a lost car back. */
const ROAD_SEARCH_SAMPLES = 400;

const v3 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

export interface VehicleState {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  /** Signed speed along the car's forward axis. */
  speed: number;
  /** Number of wheels touching the ground. */
  wheelsOnGround: number;
  /** Average road normal under the wheels (last value while airborne). */
  groundNormal: THREE.Vector3;
  /** 0..1 while boosting. */
  boost: number;
  guide: GuideQuery;
  lap: number;
  /** How many times the car has been put back on the track. */
  respawns: number;
  /** Seconds the car has been grounded with no wheel on the road. */
  offRoad: number;
  /** Grinding along a road edge. */
  grinding: boolean;
  /** Outward speed (m/s) of an edge impact in the latest step, or 0. */
  edgeImpact: number;
}

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly state: VehicleState;
  private readonly carClass: number;
  private readonly mountY: number;
  private readonly restLength: number;
  private readonly rayLength: number;
  private readonly bumpStop: number;
  /** Height of the car's origin above the road when the suspension is at rest. */
  readonly rideHeight: number;
  private readonly edges?: RoadEdges;
  private edgeContact = false;
  private guideIndex = 0;
  /** Pose before the latest physics step, for interpolated rendering. */
  private readonly previousPosition = new THREE.Vector3();
  private readonly previousQuaternion = new THREE.Quaternion();

  constructor(
    private readonly rapier: Rapier,
    private readonly world: RAPIER.World,
    readonly tuning: VehicleTuning,
    readonly guide: TrackGuide,
    options: VehicleOptions = {},
  ) {
    this.carClass = (options.carClass ?? 1) - 1;
    const rideHeight = options.rideHeight ?? 0.4;
    this.rideHeight = rideHeight;
    this.edges = options.edges;
    // Choose the mount height so the springs, compressed by the car's weight, hold the bottom of
    // the wheels (and so the model's lowest point) on the road.
    const sag = tuning.fakeGravity / (4 * tuning.suspensionStiffness);
    this.restLength = tuning.suspensionLength;
    this.mountY = -rideHeight + tuning.wheelRadius + this.restLength - sag;
    this.rayLength = this.restLength + tuning.wheelRadius;
    this.bumpStop = 2.5 * sag;

    const { width, length, height } = tuning.box;
    this.body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic().setAngularDamping(2).setCcdEnabled(true).setCanSleep(false),
    );
    world.createCollider(
      rapier.ColliderDesc.cuboid(width / 2, height / 2, length / 2)
        .setTranslation(0, -rideHeight + CHASSIS_CLEARANCE + height / 2, 0)
        .setMass(tuning.mass)
        .setFriction(0.1)
        .setRestitution(0.1)
        .setCollisionGroups(groups(GROUP_CAR, 0xffff)),
      this.body,
    );

    this.state = {
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      velocity: new THREE.Vector3(),
      speed: 0,
      wheelsOnGround: 0,
      groundNormal: new THREE.Vector3(0, 1, 0),
      boost: 0,
      guide: guide.nearest([0, 0, 0], 0),
      lap: 0,
      respawns: 0,
      offRoad: 0,
      grinding: false,
      edgeImpact: 0,
    };
    this.respawn(options.startIndex ?? 0, options.startLateral ?? 0);
    // A car placed just behind the start of the guide is on lap 0 once it crosses it.
    if (this.state.guide.distance > guide.length / 2) this.state.lap = -1;
  }

  /**
   * Places the car at guide sample `index`, `lateral` metres to the right of the driving line, at
   * rest and facing forward. By default: the nearest point of the driving line with road under
   * it, at or after the car's position (so a car lost over a jump is put down after the gap).
   */
  respawn(index = this.roadAhead(this.guideIndex), lateral = 0): void {
    const s = this.guide.samples[index % this.guide.samples.length]!;
    const up = new THREE.Vector3(...s.up);
    const forward = new THREE.Vector3(...s.forward);
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const back = forward.clone().negate();
    const m = new THREE.Matrix4().makeBasis(right, up, back);
    tmpQ.setFromRotationMatrix(m);
    const p = up
      .multiplyScalar(1.5)
      .add(new THREE.Vector3(...s.position))
      .addScaledVector(right, lateral);
    this.body.setTranslation(p, true);
    this.body.setRotation(tmpQ, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.guideIndex = index;
    this.state.offRoad = 0;
    this.edgeContact = false;
    this.readState();
    // No interpolation across a teleport.
    this.previousPosition.copy(this.state.position);
    this.previousQuaternion.copy(this.state.quaternion);
  }

  /**
   * Writes the pose `alpha` (0..1) of the way from the previous physics step to the latest one.
   * Rendering this instead of the latest pose hides the fixed physics rate: without it, frames
   * that take no step or two steps make the car visibly judder against the camera.
   */
  interpolatedPose(alpha: number, out: { position: THREE.Vector3; quaternion: THREE.Quaternion }) {
    out.position.lerpVectors(this.previousPosition, this.state.position, alpha);
    out.quaternion.slerpQuaternions(this.previousQuaternion, this.state.quaternion, alpha);
  }

  /** Applies this frame's forces. Call before `world.step()`. */
  update(dt: number, controls: VehicleControls): void {
    this.previousPosition.copy(this.state.position);
    this.previousQuaternion.copy(this.state.quaternion);
    const t = this.tuning;
    const body = this.body;
    const mass = body.mass();
    const pos = vec(body.translation());
    const rot = quat(body.rotation());
    const vel = vec(body.linvel());
    const ang = vec(body.angvel());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rot);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(rot);

    // --- Suspension: one ray per wheel along the car's down axis.
    const down = up.clone().negate();
    const normal = new THREE.Vector3();
    let contacts = 0;
    let roadContacts = 0;
    const zeta = Math.min(1.5, Math.max(0.3, 2 * t.suspensionDamping));
    const damping = zeta * Math.sqrt(t.suspensionStiffness);
    for (const [sx, sz] of WHEELS) {
      const mount = new THREE.Vector3(
        sx * t.wheelOffsetWidth,
        this.mountY,
        sz * t.wheelOffsetLength,
      )
        .applyQuaternion(rot)
        .add(pos);
      const ray = new this.rapier.Ray(mount, down);
      const hit = this.world.castRayAndGetNormal(
        ray,
        this.rayLength,
        true,
        undefined,
        undefined,
        undefined,
        body,
      );
      if (!hit) continue;
      const compression = this.restLength - (hit.timeOfImpact - t.wheelRadius);
      if (compression <= 0) continue;
      contacts++;
      if ((hit.collider.collisionGroups() >>> 16) & GROUP_ROAD) roadContacts++;
      normal.add(vec(hit.normal));
      const r = mount.clone().sub(pos);
      const pointVel = new THREE.Vector3().crossVectors(ang, r).add(vel);
      const x = Math.min(compression, this.restLength);
      const spring =
        t.suspensionStiffness * x + BUMP_STOP_STIFFNESS * Math.max(0, x - this.bumpStop);
      const accel = Math.max(0, spring - damping * pointVel.dot(up));
      body.applyImpulseAtPoint(up.clone().multiplyScalar(accel * mass * dt), mount, true);
    }
    const grounded = contacts > 0;
    if (grounded) normal.normalize();

    // --- Gravity: onto the road when grounded or just above it, towards the track (or down)
    // higher in the air.
    const guide = this.guide.nearest(pos.toArray() as Vec3, this.guideIndex);
    const guideUp = new THREE.Vector3(...guide.up);
    const fromLine = pos.clone().sub(new THREE.Vector3(...guide.position));
    const height = fromLine.dot(guideUp);
    const nearTrack = guide.offset < t.gravityTrackDistance;
    const gravityDir = grounded
      ? normal.clone().negate()
      : nearTrack
        ? guideUp.clone().negate()
        : new THREE.Vector3(0, -1, 0);
    const g =
      grounded || (nearTrack && height < t.cushionDistance) ? t.fakeGravity : t.standardGravity;
    body.applyImpulse(gravityDir.multiplyScalar(g * mass * dt), true);

    // --- Air guidance: pull an airborne car sideways back towards the driving line.
    if (!grounded && guide.offset < t.airGuidanceDistance) {
      const side = new THREE.Vector3().crossVectors(new THREE.Vector3(...guide.forward), guideUp);
      const lateral = fromLine.dot(side);
      const strength = 1 - Math.min(1, Math.max(0, t.airGuidanceSoftening));
      const dvSide =
        (-lateral * AIR_GUIDE_PULL - vel.dot(side) * AIR_GUIDE_DAMPING) * strength * dt;
      body.applyImpulse(side.multiplyScalar(dvSide * mass), true);
    }

    // --- Driving, grip and steering (only with wheels on the road).
    const dv = new THREE.Vector3();
    let boost = 0;
    if (grounded) {
      const fwd = forward.clone().projectOnPlane(normal).normalize();
      const side = new THREE.Vector3().crossVectors(fwd, normal).normalize();
      const speed = vel.dot(fwd);
      const top = controls.boost ? t.boostMaxSpeed[this.carClass]! : t.maxSpeed[this.carClass]!;
      let a = 0;
      if (controls.throttle > 0 && speed >= -0.5) {
        a += controls.throttle * (top / ACCELERATION_TIME) * Math.max(0, 1 - speed / top);
      }
      if (controls.boost && speed > 1 && speed < top) {
        a += t.boostAcceleration;
        boost = 1;
      }
      if (controls.brake > 0) {
        if (speed > 0.5) a -= controls.brake * BRAKE_DECELERATION;
        else if (speed > -REVERSE_SPEED) a -= controls.brake * REVERSE_ACCELERATION;
      }
      if (controls.throttle === 0 && controls.brake === 0) {
        a -= Math.sign(speed) * Math.min(Math.abs(speed) / dt, t.lowSpeedResistance);
      }
      if (speed > top) a -= Math.min((speed - top) / dt, t.boostAcceleration);
      dv.addScaledVector(fwd, a * dt);
      dv.addScaledVector(side, -vel.dot(side) * Math.min(1, SIDE_GRIP * dt));
      body.applyImpulse(dv.multiplyScalar(mass), true);

      // Yaw towards the steering target; turning fades with speed down to steering_min_proportion.
      const [lo, hi] = t.steeringTweenSpeeds;
      const f = Math.min(1, Math.max(0, (Math.abs(speed) - lo) / Math.max(hi - lo, 1)));
      const proportion = 1 + (t.steeringMinProportion - 1) * f;
      const lowSpeed = Math.min(1, Math.abs(speed) / 4);
      const targetYaw =
        -controls.steer *
        BASE_YAW_RATE *
        t.steeringTurningCircle *
        proportion *
        lowSpeed *
        Math.sign(speed || 1);
      // Read the angular velocity again: the suspension impulses above have changed it.
      const spin = vec(body.angvel());
      const change = (targetYaw - spin.dot(normal)) * Math.min(1, t.steeringAcceleration * dt);
      body.setAngvel(spin.addScaledVector(normal, change), true);
    } else {
      // In the air, turn the car's up towards the track's up so it lands on its wheels.
      const target = guideUp;
      const axis = new THREE.Vector3().crossVectors(up, target);
      const corrected = vec(body.angvel())
        .addScaledVector(axis, AIR_ALIGN * dt)
        .multiplyScalar(Math.max(0, 1 - AIR_ALIGN_DAMPING * dt));
      body.setAngvel(corrected, true);
    }

    // --- Road edges: caught at the edge, grinding along it.
    let grinding = false;
    let impact = 0;
    if (this.edges) {
      const edge = applyRoadEdges(
        { body, box: t.box, rideHeight: this.rideHeight },
        this.edges,
        guide,
        t.grind,
        dt,
        this.edgeContact,
      );
      this.edgeContact = edge.contact;
      grinding = edge.grinding;
      impact = edge.impact;
    }
    this.state.grinding = grinding;
    this.state.edgeImpact = impact;

    this.guideIndex = guide.index;
    this.state.wheelsOnGround = contacts;
    if (roadContacts > 0) this.state.offRoad = 0;
    else if (grounded || vel.length() < STRANDED_SPEED) this.state.offRoad += dt;
    else this.state.offRoad = 0;
    if (grounded) this.state.groundNormal.copy(normal);
    this.state.boost = boost;
  }

  /** Reads back the body after `world.step()`, tracks lap progress and respawns lost cars. */
  afterStep(): void {
    const before = this.state.guide.distance;
    this.readState();
    const after = this.state.guide.distance;
    // Crossing the start of the guide forwards (or backwards) changes the lap count.
    if (before > this.guide.length * 0.75 && after < this.guide.length * 0.25) this.state.lap++;
    else if (after > this.guide.length * 0.75 && before < this.guide.length * 0.25)
      this.state.lap--;
    if (
      this.state.guide.offset > this.tuning.resetDistance ||
      this.state.offRoad > OFF_ROAD_RESET_SECONDS ||
      !this.state.position.toArray().every(Number.isFinite)
    ) {
      this.respawn();
      this.state.respawns++;
    }
  }

  /** First guide sample from `index` onwards with road surface under it (or `index` if none). */
  private roadAhead(index: number): number {
    const { samples } = this.guide;
    for (let k = 0; k < Math.min(samples.length, ROAD_SEARCH_SAMPLES); k++) {
      const i = (index + k) % samples.length;
      const s = samples[i]!;
      const ray = new this.rapier.Ray(
        {
          x: s.position[0] + s.up[0] * 3,
          y: s.position[1] + s.up[1] * 3,
          z: s.position[2] + s.up[2] * 3,
        },
        { x: -s.up[0], y: -s.up[1], z: -s.up[2] },
      );
      const hit = this.world.castRay(
        ray,
        8,
        true,
        undefined,
        groups(0xffff, GROUP_ROAD),
        undefined,
        this.body,
      );
      if (hit) return i;
    }
    return index;
  }

  private readState(): void {
    const s = this.state;
    s.position.copy(vec(this.body.translation()));
    s.quaternion.copy(quat(this.body.rotation()));
    s.velocity.copy(vec(this.body.linvel()));
    s.speed = s.velocity.dot(v3.set(0, 0, -1).applyQuaternion(s.quaternion));
    s.guide = this.guide.nearest(s.position.toArray() as Vec3, this.guideIndex);
    this.guideIndex = s.guide.index;
  }
}

function vec(v: { x: number; y: number; z: number }): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.y, v.z);
}

function quat(q: { x: number; y: number; z: number; w: number }): THREE.Quaternion {
  return new THREE.Quaternion(q.x, q.y, q.z, q.w);
}
