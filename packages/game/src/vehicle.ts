// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car in the Rapier world, driven by the original game's handling model (handling/). This file
 * is the adapter: it builds the rigid body and its collision shapes as the original does, casts
 * the wheel rays, gives the handling the track's frame, and applies the forces it returns.
 *
 * Still ours, not the original's (see docs/gameplay/vehicle-physics.md): the road edge
 * (edge-grind.ts) and putting lost cars back on the track.
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { GameSettings, Vec3 } from "@speed-r/formats";
import { applyRoadEdges } from "./edge-grind.ts";
import { wheelAnchor } from "./handling/forces.ts";
import { Handling } from "./handling/handling.ts";
import { handlingSettings, type HandlingSettings, type SpeedClass } from "./handling/settings.ts";
import { NO_HIT, type TrackFrame, type TrackSample, type WheelHit } from "./handling/state.ts";
import { GROUP_CAR, GROUP_ROAD, groups, type Rapier } from "./physics-world.ts";
import type { RoadEdges } from "./road-edges.ts";
import type { GuideQuery, TrackGuide } from "./track-guide.ts";
import { vehicleTuning, type VehicleTuning } from "./tuning.ts";

export interface VehicleControls {
  /** 0..1 */
  throttle: number;
  /** 0..1; brakes, then reverses. */
  brake: number;
  /** −1 (left) .. 1 (right) */
  steer: number;
  /** Boost button: each press asks for one boost. */
  boost: boolean;
}

export interface VehicleOptions {
  /** The event's speed class, 1–4: selects `max_speed_N`, the engine torque and the boost speeds. */
  carClass?: SpeedClass;
  /** Guide sample to start at. Defaults to 0, the start of the layout's first piece. */
  startIndex?: number;
  /** Sideways offset (m, + is right) from the driving line at the start, e.g. a grid slot. */
  startLateral?: number;
  /** The road's edges (`measureRoadEdges`), for the edge catch and grinding. None without. */
  edges?: RoadEdges;
  /**
   * The human player's car: the original gives it two more collision capsules, across its front
   * and back. Defaults to true.
   */
  player?: boolean;
}

/**
 * Seconds a car may lie still without a wheel on the road before it's put back on the track (it
 * may still be within the reset distance of the driving line, so it would otherwise be stranded).
 */
const OFF_ROAD_RESET_SECONDS = 2;
/** Below this speed (m/s), a car with no wheel on the road counts as stranded. Cars in the air
 * over a jump are much faster. */
const STRANDED_SPEED = 3;
/** How many guide samples ahead to look for road when putting a lost car back. */
const ROAD_SEARCH_SAMPLES = 400;
/** Height above its resting height at which a car is put on the track. */
const SPAWN_CLEARANCE = 0.1;

/**
 * The car model's origin is this far below the body's centre, in the model's units (so
 * `MODEL_DROP · magical_scale` metres). The original's constant (`0x005ebe08`, copied at start-up
 * into `0x005ffabc` by `0x005d7590`), used where the model is placed (`0x004bb850`) and where its
 * wheels are (`0x004bacd0`).
 */
export const MODEL_DROP = 0.6;
/** The visible front wheels turn up to this angle (radians) with full steering (`0x004bacd0`). */
const WHEEL_STEER_LOCK = Math.PI / 4;
/** …and that turn fades out completely by this speed (m/s). */
const WHEEL_STEER_FADE_SPEED = 5;
/** Rate (per second, capped at one step) at which a visible wheel turns towards its heading. */
const WHEEL_TURN_RATE = 10;
/** A wheel in the air turns back towards straight ahead at this fraction of that rate. */
const WHEEL_AIR_TURN_FACTOR = 0.2;
/** A grounded wheel points where it's going when the car is faster than this (m/s)… */
const WHEEL_FOLLOW_MIN_SPEED = 0.5;
/** …and the wheel has moved at least this far (m) in the step. */
const WHEEL_FOLLOW_MIN_MOVE = 0.001;

const v3 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const up3 = new THREE.Vector3();
const arm3 = new THREE.Vector3();
const omega3 = new THREE.Vector3();
const point3 = new THREE.Vector3();

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface VehicleState {
  /** Pose of the car model's origin: the body's pose, `MODEL_DROP` model units lower. */
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  /** Signed speed along the car's forward axis. */
  speed: number;
  /** Number of wheels on the road. */
  wheelsOnGround: number;
  /** Smoothed road normal under the wheels (last value while airborne). */
  groundNormal: THREE.Vector3;
  /** 0..1 while boosting. */
  boost: number;
  /** Boost level (0 none, 1–3, 4 the zone), boosts in hand and the bar's fill (0..1). */
  boostLevel: number;
  boosts: number;
  boostFill: number;
  sliding: boolean;
  drifting: boolean;
  /** Current gear (from 1) and engine speed. */
  gear: number;
  rpm: number;
  guide: GuideQuery;
  lap: number;
  /** How many times the car has been put back on the track. */
  respawns: number;
  /** Seconds the car has been still with no wheel on the road. */
  offRoad: number;
  /** Grinding along a road edge. */
  grinding: boolean;
  /** Outward speed (m/s) of an edge impact in the latest step, or 0. */
  edgeImpact: number;
  /**
   * The visible wheels, in the original's order (front left, front right, back left, back right):
   * how far each sits below where the model has it, in the model's units (the suspension), and
   * its heading relative to the car (radians, + to the left).
   */
  wheelDrop: [number, number, number, number];
  wheelYaw: [number, number, number, number];
  /** How far the wheels have rolled (m, + forwards): the original turns them by this angle. */
  wheelRoll: number;
}

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly state: VehicleState;
  readonly settings: HandlingSettings;
  readonly tuning: VehicleTuning;
  readonly handling: Handling;
  /** The car model's scale: the original draws it at the car's `magical_scale` (`0x004bb850`). */
  readonly modelScale: number;
  /** Height of the car model's origin above the road when the suspension is at rest. */
  readonly rideHeight: number;
  /** Height of the body's origin above the road when the suspension is at rest. */
  readonly bodyHeight: number;
  private readonly colliders: RAPIER.Collider[] = [];
  private readonly edges?: RoadEdges;
  private readonly rayLength: number;
  private readonly roadFilter = groups(0xffff, GROUP_ROAD);
  private edgeContact = false;
  private guideIndex = 0;
  private boostHeld = false;
  /** The latest step's length and steering input (+ left), for the visible wheels. */
  private lastDt = 0;
  private steering = 0;
  /** Pose before the latest physics step, for interpolated rendering. */
  private readonly previousPosition = new THREE.Vector3();
  private readonly previousQuaternion = new THREE.Quaternion();

  constructor(
    private readonly rapier: Rapier,
    private readonly world: RAPIER.World,
    settings: GameSettings,
    readonly guide: TrackGuide,
    options: VehicleOptions = {},
  ) {
    const s = handlingSettings(settings, options.carClass ?? 1);
    this.settings = s;
    this.tuning = vehicleTuning(settings);
    this.handling = new Handling(s);
    this.edges = options.edges;
    this.rayLength = s.suspensionLength + s.wheelRaysExtraLength;
    // At rest the four springs carry the standard gravity: 4 · stiffness · compression² = g.
    const compression = Math.min(1, Math.sqrt(s.standardGravity / (4 * s.suspensionStiffness)));
    this.bodyHeight =
      s.wheelOffsetHeight + s.suspensionOffset + s.suspensionLength * (1 - compression);
    this.modelScale = s.scale;
    this.rideHeight = this.bodyHeight - MODEL_DROP * s.scale;

    const { roll, yaw, pitch } = this.handling.inertia;
    this.body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setAdditionalMassProperties(
          s.mass,
          { x: 0, y: 0, z: 0 },
          { x: pitch, y: yaw, z: roll },
          { x: 0, y: 0, z: 0, w: 1 },
        )
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.createShapes(options.player ?? true);
    // The shapes have no density: without this the body has no mass until the first step.
    this.body.recomputeMassPropertiesFromColliders();

    this.state = {
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      velocity: new THREE.Vector3(),
      speed: 0,
      wheelsOnGround: 0,
      groundNormal: new THREE.Vector3(0, 1, 0),
      boost: 0,
      boostLevel: 0,
      boosts: 0,
      boostFill: 0,
      sliding: false,
      drifting: false,
      gear: 1,
      rpm: 0,
      guide: guide.nearest([0, 0, 0], 0),
      lap: 0,
      respawns: 0,
      offRoad: 0,
      grinding: false,
      edgeImpact: 0,
      wheelDrop: [0, 0, 0, 0],
      wheelYaw: [0, 0, 0, 0],
      wheelRoll: 0,
    };
    this.place(options.startIndex ?? 0, options.startLateral ?? 0);
    // A car placed just behind the start of the guide is on lap 0 once it crosses it.
    if (this.state.guide.distance > guide.length / 2) this.state.lap = -1;
  }

  /**
   * The original's collision shapes (`0x004d4280`): two capsules along the car and, for the
   * player's car, two across its ends. They carry no mass (the body has the box's) and no
   * friction: the original's contacts between cars and the road have none (`0x0043ae70`).
   */
  private createShapes(player: boolean): void {
    const s = this.settings;
    const radius = s.capsuleRadius;
    const capsule = (halfLength: number, x: number, z: number, axis: "x" | "z") => {
      // Rapier's capsules lie along Y.
      tmpQ.setFromAxisAngle(axis === "z" ? v3.set(1, 0, 0) : v3.set(0, 0, 1), Math.PI / 2);
      const desc = this.rapier.ColliderDesc.capsule(Math.max(halfLength, 0), radius)
        .setTranslation(x, s.capsuleY, z)
        .setRotation({ x: tmpQ.x, y: tmpQ.y, z: tmpQ.z, w: tmpQ.w })
        .setDensity(0)
        .setFriction(0)
        .setFrictionCombineRule(this.rapier.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setCollisionGroups(groups(GROUP_CAR, 0xffff));
      this.colliders.push(this.world.createCollider(desc, this.body));
    };
    const side = s.box.width / 2 - radius;
    const end = s.box.length / 2 - radius;
    capsule(end, -side, 0, "z");
    capsule(end, side, 0, "z");
    if (player) {
      // Their length isn't read from the original; taken to span the box's width.
      capsule(side, 0, -end, "x");
      capsule(side, 0, end, "x");
    }
  }

  /**
   * Puts the car back on the track after it was lost: at the nearest point of the driving line
   * with road under it, at or after the car's position (so a car lost over a jump is put down
   * after the gap). As in the original, the steering then returns gradually.
   */
  respawn(): void {
    this.place(this.roadAhead(this.guideIndex), 0);
    this.handling.state.steeringAuthority = 0;
  }

  /**
   * Places the car at guide sample `index`, `lateral` metres to the right of the driving line, at
   * rest and facing forward.
   */
  place(index: number, lateral = 0): void {
    const sample = this.guide.samples[index % this.guide.samples.length]!;
    const up = new THREE.Vector3(...sample.up);
    const forward = new THREE.Vector3(...sample.forward);
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const back = forward.clone().negate();
    tmpQ.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
    const p = new THREE.Vector3(...sample.position)
      .addScaledVector(up, this.bodyHeight + SPAWN_CLEARANCE)
      .addScaledVector(right, lateral);
    this.body.setTranslation(p, true);
    this.body.setRotation(tmpQ, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.guideIndex = index;
    this.state.offRoad = 0;
    this.edgeContact = false;
    this.readState();
    const frame = this.trackFrame(this.state.guide);
    this.handling.reset(frame);
    this.state.groundNormal.copy(frame.here.up);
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

  /** Applies this tick's forces. Call before `world.step()`. */
  update(dt: number, controls: VehicleControls): void {
    this.previousPosition.copy(this.state.position);
    this.previousQuaternion.copy(this.state.quaternion);
    const { body, handling } = this;
    handling.body.read(body.translation(), body.rotation(), body.linvel(), body.angvel());
    const guide = this.guide.nearest(handling.body.position.toArray() as Vec3, this.guideIndex);
    this.guideIndex = guide.index;
    this.lastDt = dt;
    // The original's steering is positive to the left.
    this.steering = Math.max(-1, Math.min(1, -controls.steer));

    handling.update(
      dt,
      {
        throttle: Math.max(-1, Math.min(1, controls.throttle - controls.brake)),
        steering: this.steering,
        strafe: 0,
        boost: controls.boost && !this.boostHeld,
        slide: false,
      },
      this.castWheelRays(guide),
      this.touchesRoad(),
      this.trackFrame(guide),
    );
    this.boostHeld = controls.boost;

    // As in ODE: velocities the handling set take effect at once, forces over the step.
    const b = handling.body;
    if (b.newVelocity) body.setLinvel(b.newVelocity, true);
    if (b.newAngularVelocity) body.setAngvel(b.newAngularVelocity, true);
    body.applyImpulse(v3.copy(b.force).multiplyScalar(dt), true);
    body.applyTorqueImpulse(v3.copy(b.torque).multiplyScalar(dt), true);

    // Road edges: caught at the edge, grinding along it (ours, until the original's is read).
    let grinding = false;
    let impact = 0;
    if (this.edges) {
      const edge = applyRoadEdges(
        { body, box: this.settings.box, rideHeight: this.bodyHeight },
        this.edges,
        guide,
        this.tuning.grind,
        dt,
        this.edgeContact,
      );
      this.edgeContact = edge.contact;
      grinding = edge.grinding;
      impact = edge.impact;
    }

    const hs = handling.state;
    const s = this.state;
    s.grinding = grinding;
    s.edgeImpact = impact;
    s.wheelsOnGround = hs.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0);
    if (s.wheelsOnGround > 0 || b.speed >= STRANDED_SPEED) s.offRoad = 0;
    else s.offRoad += dt;
    s.groundNormal.copy(hs.groundNormal);
    s.boostLevel = hs.boostLevel;
    s.boost = hs.boostLevel > 0 ? 1 : 0;
    s.boosts = hs.boosts;
    s.boostFill = hs.boostFill;
    s.sliding = hs.sliding;
    s.drifting = hs.drifting;
    s.gear = handling.engine.gear + 1;
    s.rpm = handling.engine.rpm;
  }

  /** Reads back the body after `world.step()`, tracks lap progress and respawns lost cars. */
  afterStep(): void {
    const before = this.state.guide.distance;
    this.readState();
    this.updateWheels(this.lastDt);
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

  /**
   * The four wheel rays (`0x004e1a70`): from each wheel's anchor along the car's down axis,
   * against the road only.
   */
  private castWheelRays(guide: GuideQuery): WheelHit[] {
    const b = this.handling.body;
    const down = b.up.clone().negate();
    const hits: WheelHit[] = [];
    for (let i = 0; i < 4; i++) {
      const origin = b.toWorld(...wheelAnchor(this.settings, i)).add(b.position);
      const hit = this.world.castRayAndGetNormal(
        new this.rapier.Ray(origin, down),
        this.rayLength,
        true,
        undefined,
        this.roadFilter,
        undefined,
        this.body,
      );
      if (!hit) {
        hits.push({ distance: NO_HIT, normal: new THREE.Vector3(0, 1, 0), u: 1 });
        continue;
      }
      const normal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
      if (normal.dot(down) > 0) normal.negate();
      const point = origin.addScaledVector(down, hit.timeOfImpact);
      hits.push({ distance: hit.timeOfImpact, normal, u: this.acrossRoad(point, guide) });
    }
    return hits;
  }

  /**
   * Position of `point` across the road, 0 at the left edge to 2 at the right one, from the
   * measured edges. The original gets it from the road's cross-section profile, which isn't
   * decoded: taking the edges of the baked mesh as 0 and 2 is our assumption, and which edge is
   * 0 doesn't matter to the handling. Where no edge was measured, the middle (1).
   */
  private acrossRoad(point: THREE.Vector3, guide: GuideQuery): number {
    const left = this.edges?.left[guide.index];
    const right = this.edges?.right[guide.index];
    if (!left || !right) return 1;
    const span = v3.subVectors(right.point, left.point);
    const width2 = span.lengthSq();
    if (width2 === 0) return 1;
    const along = point.clone().sub(left.point).dot(span) / width2;
    return 2 * Math.max(0, Math.min(1, along));
  }

  /** Whether the car's shapes touched the road in the latest physics step (`+0x4aa`). */
  private touchesRoad(): boolean {
    let touching = false;
    for (const collider of this.colliders) {
      this.world.contactPairsWith(collider, (other) => {
        if (touching || !((other.collisionGroups() >>> 16) & GROUP_ROAD)) return;
        this.world.contactPair(collider, other, (manifold) => {
          if (manifold.numContacts() > 0) touching = true;
        });
      });
    }
    return touching;
  }

  /** The driving line at the car and ahead of it, as the handling's track frame. */
  private trackFrame(guide: GuideQuery): TrackFrame {
    const sample = (g: { position: Vec3; forward: Vec3; up: Vec3 }): TrackSample => ({
      position: new THREE.Vector3(...g.position),
      forward: new THREE.Vector3(...g.forward),
      up: new THREE.Vector3(...g.up),
    });
    return {
      here: sample(guide),
      ahead: (distance) => sample(this.guide.at(guide.distance + distance)),
    };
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
        this.roadFilter,
        undefined,
        this.body,
      );
      if (hit) return i;
    }
    return index;
  }

  /**
   * The visible wheels after the step (`0x004db7e0`, `0x004e1350`, `0x004bacd0`). Each wheel sits
   * where its ray met the road, moved by how far the car moved along its up axis during the step,
   * and kept between the suspension fully out and the wheel's top at its anchor. A grounded wheel
   * turns towards the way it's moving, the front ones also with the steering at low speed, and a
   * wheel in the air turns slowly back to straight ahead.
   */
  private updateWheels(dt: number): void {
    const s = this.settings;
    const st = this.state;
    const wheels = this.handling.state.wheels;
    const linear = this.body.linvel();
    const angular = this.body.angvel();
    omega3.set(angular.x, angular.y, angular.z);
    up3.set(0, 1, 0).applyQuaternion(st.quaternion);
    const inverse = tmpQ.copy(st.quaternion).invert();
    const speed = st.velocity.length();
    const forwardSpeed = st.speed;
    // Moving backwards along the nose (and not sliding): the wheels roll and point the other way.
    const reversing = !this.handling.state.sliding && forwardSpeed < -0.01 && speed > 1;
    const frontInAir = !wheels[0].grounded && !wheels[1].grounded;
    const steerFade =
      1 - (frontInAir ? 0 : Math.min(speed, WHEEL_STEER_FADE_SPEED)) / WHEEL_STEER_FADE_SPEED;
    const turn = Math.min(1, WHEEL_TURN_RATE * dt);
    for (let i = 0; i < 4; i++) {
      const wheel = wheels[i]!;
      const [x, anchorY, z] = wheelAnchor(s, i);
      // Velocity of the wheel's mount point.
      arm3.set(x, -s.wheelOffsetHeight, z).applyQuaternion(st.quaternion);
      point3.crossVectors(omega3, arm3).add(linear);
      const contact = anchorY - (wheel.grounded ? wheel.distance : s.suspensionLength);
      const y = Math.min(
        Math.max(contact - up3.dot(point3) * dt, anchorY - s.suspensionLength),
        anchorY - s.wheelRadius,
      );
      st.wheelDrop[i] = y / s.scale + MODEL_DROP;

      let heading = 0;
      let rate = turn;
      if (wheel.grounded) {
        point3.applyQuaternion(inverse);
        const moved = Math.hypot(point3.x, point3.z) * dt;
        if (moved >= WHEEL_FOLLOW_MIN_MOVE && speed >= WHEEL_FOLLOW_MIN_SPEED) {
          heading = Math.atan2(-point3.x, -point3.z);
          if (reversing) heading = wrapAngle(heading + Math.PI);
        }
      } else if (!(frontInAir && i < 2)) {
        rate *= WHEEL_AIR_TURN_FACTOR;
      }
      if (i < 2) heading += WHEEL_STEER_LOCK * steerFade * this.steering;
      st.wheelYaw[i] = wrapAngle(st.wheelYaw[i]! + wrapAngle(heading - st.wheelYaw[i]!) * rate);
    }
    st.wheelRoll += dt * (reversing ? -speed : speed);
  }

  private readState(): void {
    const s = this.state;
    const p = this.body.translation();
    const q = this.body.rotation();
    const v = this.body.linvel();
    s.quaternion.set(q.x, q.y, q.z, q.w);
    // The model's origin is `MODEL_DROP` model units below the body's centre (`0x004bb850`).
    s.position
      .set(0, -MODEL_DROP * this.modelScale, 0)
      .applyQuaternion(s.quaternion)
      .add(p);
    s.velocity.set(v.x, v.y, v.z);
    s.speed = s.velocity.dot(v3.set(0, 0, -1).applyQuaternion(s.quaternion));
    s.guide = this.guide.nearest([p.x, p.y, p.z], this.guideIndex);
    this.guideIndex = s.guide.index;
  }
}
