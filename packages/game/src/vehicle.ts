// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car in the Rapier world, driven by the original game's handling model (handling/). This file
 * is the adapter: it builds the rigid body and its collision shapes as the original does, casts
 * the wheel rays, gives the handling the track's frame (with a jump piece's path), applies the
 * forces it returns, and puts a wrecked car back on the track (recovery.ts). For the road edge
 * (handling/edge.ts) it also gives the handling the road's contacts with the car's shapes, the
 * position across the road (`u`) of every wheel hit and contact (road-u.ts), and the road's
 * cross-section with its measured edges (road-edges.ts).
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { GameSettings, Vec3 } from "@speed-r/formats";
import { ROOF_CONTACT_RADII } from "./handling/edge.ts";
import { wheelAnchor } from "./handling/forces.ts";
import { Handling } from "./handling/handling.ts";
import { handlingSettings, type HandlingSettings, type SpeedClass } from "./handling/settings.ts";
import {
  NO_HIT,
  type RoadContact,
  type TrackFrame,
  type TrackSample,
  type WheelHit,
} from "./handling/state.ts";
import {
  GROUP_CAR,
  GROUP_CAR_SCENERY,
  GROUP_ENVIRONMENT,
  GROUP_ROAD,
  GROUP_TERRAIN,
  GROUP_WRECKS,
  groups,
  roadSurface,
  type Rapier,
} from "./physics-world.ts";
import {
  GHOST_SECONDS,
  Recovery,
  recoverySettings,
  RESPAWN_HEIGHT,
  type WreckCause,
} from "./recovery.ts";
import { crossSection, enclosedAt, sectionU, type RoadEdges } from "./road-edges.ts";
import { CONTACT_MAX_DISTANCE, type RoadSurface } from "./road-u.ts";
import type { GuideQuery, PathPoint, TrackGuide } from "./track-guide.ts";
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
  /**
   * The road's edges (`measureRoadEdges`), for the original's edge code (catch, impact, lock).
   * Without them none of it runs.
   */
  edges?: RoadEdges;
  /**
   * The human player's car: the original gives it two more collision capsules, across its front
   * and back. Defaults to true.
   */
  player?: boolean;
}

/** Height above its resting height at which a car is put on the grid (ours). */
const SPAWN_CLEARANCE = 0.1;
/**
 * A contact point at most this far from the scenery counts as touching it (m, ours): Rapier also
 * reports contacts a little before the shapes meet.
 */
const TOUCH_DISTANCE = 0.01;
/** What a car's capsules collide with: the road and other cars (`0x0043a3d0`). */
const CAPSULE_FILTER = GROUP_ROAD | GROUP_CAR;
const NO_CONTROLS: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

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
  /** Wrecked, and waiting to be put back on the track. */
  wrecked: boolean;
  /** Why, while wrecked. */
  wreckCause: WreckCause | null;
  /** In a guided jump. */
  jumping: boolean;
  /**
   * Grinding: on the ground with a wheel or a body contact in the grind strip by the road's edge
   * (`+0x48a`). The original's sparks, scrape sound and tutorial step key on this.
   */
  grinding: boolean;
  /** Locked to the road's edge (`+0x48b`). */
  edgeLocked: boolean;
  /** Sideways speed (m/s) of an edge impact in the latest step (`+0x92c`), or 0. */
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
  /** The driver's side: wrecks and respawns. */
  readonly recovery: Recovery;
  /** The capsules: they touch the road and other cars. */
  private readonly colliders: RAPIER.Collider[] = [];
  /** The two spheres that touch the scenery (`car+0x774`, `+0x778`). */
  private readonly sceneryColliders: RAPIER.Collider[] = [];
  /** Whether the scenery spheres touch the terrain now (`setTerrainContact`). */
  private terrainContact = true;
  /** Seconds left without collisions with other cars, after a respawn. */
  private ghostTime = 0;
  private readonly edges?: RoadEdges;
  /** The road's `u` from its texture coordinates, when the road meshes carried them. */
  private readonly surface?: RoadSurface;
  private readonly rayLength: number;
  private readonly roadFilter = groups(0xffff, GROUP_ROAD);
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
    this.handling.player = options.player ?? true;
    this.edges = options.edges;
    this.surface = roadSurface(world);
    this.rayLength = s.suspensionLength + s.wheelRaysExtraLength;
    // At rest the four springs carry the standard gravity: 4 · stiffness · compression² = g.
    const compression = Math.min(1, Math.sqrt(s.standardGravity / (4 * s.suspensionStiffness)));
    this.bodyHeight =
      s.wheelOffsetHeight + s.suspensionOffset + s.suspensionLength * (1 - compression);
    this.modelScale = s.scale;
    this.rideHeight = this.bodyHeight - MODEL_DROP * s.scale;
    this.recovery = new Recovery(guide, recoverySettings(settings, s.box.length), (d) =>
      this.roadFrame(d),
    );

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
      wrecked: false,
      wreckCause: null,
      jumping: false,
      grinding: false,
      edgeLocked: false,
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
   * The original's collision shapes (`0x004d44e0`): two capsules along the car and, for the
   * player's car, two across its ends, which touch only the road and other cars; and two
   * spheres of the capsules' radius on the car's centre line, a quarter of (length − width)
   * ahead of and behind the body's origin, which touch only the scenery. None carries mass
   * (the body has the box's) or friction: the original's contacts have none (`0x0043ae70`).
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
        .setCollisionGroups(groups(GROUP_CAR, CAPSULE_FILTER));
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
    const offset = (s.box.length - s.box.width) / 4;
    for (const z of [offset, -offset]) {
      const desc = this.rapier.ColliderDesc.ball(radius)
        .setTranslation(0, 0, z)
        .setDensity(0)
        .setFriction(0)
        .setFrictionCombineRule(this.rapier.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setCollisionGroups(groups(GROUP_CAR_SCENERY, GROUP_ENVIRONMENT | GROUP_TERRAIN));
      this.sceneryColliders.push(this.world.createCollider(desc, this.body));
    }
  }

  /**
   * Puts the car back on the track (`0x004bdd00`), where the original's driver would
   * (`Recovery.respawnDistance`): at rest, `RESPAWN_HEIGHT` above the driving line. The steering
   * then returns gradually, and for `GHOST_SECONDS` the car passes through other cars.
   */
  respawn(): void {
    const distance = this.recovery.respawnDistance(this.state.guide.distance);
    this.placeOn(this.roadFrame(distance), this.guide.indexAt(distance), 0, RESPAWN_HEIGHT);
    this.recovery.reset();
    this.handling.state.steeringAuthority = 0;
    this.setGhost(GHOST_SECONDS);
  }

  /**
   * The driving line at lap distance `distance` with the road's measured normal as its up, where
   * the road under the line is measured (`RoadEdges.up`, interpolated between samples); the
   * spline's frame elsewhere. Forward is kept along the line, square to that up.
   */
  roadFrame(distance: number): PathPoint {
    const at = this.guide.at(distance);
    const measured = this.edges?.up;
    if (!measured) return at;
    const n = this.guide.samples.length;
    const i = this.guide.indexAt(distance);
    const a = measured[i];
    const b = measured[(i + 1) % n];
    if (!a && !b) return at;
    const up = new THREE.Vector3();
    if (a && b) {
      const s0 = this.guide.samples[i]!.distance;
      const s1 = i + 1 < n ? this.guide.samples[i + 1]!.distance : this.guide.length;
      const d = ((distance % this.guide.length) + this.guide.length) % this.guide.length;
      const f = s1 > s0 ? Math.min(1, Math.max(0, (d - s0) / (s1 - s0))) : 0;
      up.lerpVectors(a, b, f);
    } else up.copy((a ?? b)!);
    if (up.lengthSq() < 1e-12) return at;
    up.normalize();
    const forward = new THREE.Vector3(...at.forward);
    forward.addScaledVector(up, -forward.dot(up));
    if (forward.lengthSq() < 1e-12) return at;
    forward.normalize();
    return { position: at.position, forward: forward.toArray(), up: up.toArray() };
  }

  /**
   * Places the car at guide sample `index`, `lateral` metres to the right of the driving line, at
   * rest and facing forward: on the grid.
   */
  place(index: number, lateral = 0): void {
    const i = index % this.guide.samples.length;
    this.placeOn(this.guide.samples[i]!, i, lateral, this.bodyHeight + SPAWN_CLEARANCE);
    this.recovery.reset();
  }

  private placeOn(at: PathPoint, index: number, lateral: number, height: number): void {
    const up = new THREE.Vector3(...at.up);
    const forward = new THREE.Vector3(...at.forward);
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const back = forward.clone().negate();
    tmpQ.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
    const p = new THREE.Vector3(...at.position)
      .addScaledVector(up, height)
      .addScaledVector(right, lateral);
    this.body.setTranslation(p, true);
    this.body.setRotation(tmpQ, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.guideIndex = index;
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
  update(dt: number, input: VehicleControls): void {
    this.previousPosition.copy(this.state.position);
    this.previousQuaternion.copy(this.state.quaternion);
    const { body, handling } = this;
    // A wrecked driver doesn't drive, and the engine is off.
    const controls = this.recovery.wrecked ? NO_CONTROLS : input;
    handling.state.wrecked = this.recovery.wrecked;
    if (this.ghostTime > 0) {
      this.ghostTime -= dt;
      if (this.ghostTime <= 0) this.setGhost(0);
    }
    handling.body.read(body.translation(), body.rotation(), body.linvel(), body.angvel());
    const guide = this.guide.nearest(handling.body.position.toArray() as Vec3, this.guideIndex);
    this.guideIndex = guide.index;
    this.lastDt = dt;
    // The original's steering is positive to the left.
    this.steering = Math.max(-1, Math.min(1, -controls.steer));

    const frame = this.trackFrame(guide);
    handling.update(
      dt,
      {
        throttle: Math.max(-1, Math.min(1, controls.throttle - controls.brake)),
        steering: this.steering,
        strafe: 0,
        boost: controls.boost && !this.boostHeld,
        slide: false,
      },
      this.castWheelRays(frame),
      this.roadContacts(frame),
      frame,
    );
    this.boostHeld = controls.boost;
    this.setTerrainContact(!handling.state.wheels.some((w) => w.grounded));

    // As in ODE: velocities, the orientation and the position the handling set take effect at
    // once, forces over the step.
    const b = handling.body;
    if (b.newVelocity) body.setLinvel(b.newVelocity, true);
    if (b.newAngularVelocity) body.setAngvel(b.newAngularVelocity, true);
    if (b.newRotation) body.setRotation(b.newRotation, true);
    if (b.newPosition) body.setTranslation(b.newPosition, true);
    body.applyImpulse(v3.copy(b.force).multiplyScalar(dt), true);
    body.applyTorqueImpulse(v3.copy(b.torque).multiplyScalar(dt), true);

    const hs = handling.state;
    const s = this.state;
    s.grinding = hs.inStrip && hs.grounded;
    s.edgeLocked = hs.edgeLock;
    s.edgeImpact = hs.impact ? hs.impactSpeed : 0;
    s.wheelsOnGround = hs.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0);
    s.jumping = hs.jump.active;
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
    const s = this.state;
    const before = s.guide.distance;
    this.readState();
    this.updateWheels(this.lastDt);
    const after = s.guide.distance;
    // Crossing the start of the guide forwards (or backwards) changes the lap count.
    if (before > this.guide.length * 0.75 && after < this.guide.length * 0.25) s.lap++;
    else if (after > this.guide.length * 0.75 && before < this.guide.length * 0.25) s.lap--;

    const hs = this.handling.state;
    // Grinding wears the boost bar (`0x004e1350`); a wrecked driver isn't racing (ours).
    this.handling.afterStep(!this.recovery.wrecked);
    // An edge catch that moved the car too far put the driver in state 0 (`0x004df420`).
    if (!this.recovery.wrecked && hs.edgeWreck) this.recovery.wreck("edge-catch");
    // Touching scenery that wrecks puts the driver in state 0 during the step (`0x0043ae70`).
    if (!this.recovery.wrecked && this.touchesWreckingScenery()) this.recovery.wreck("scenery");
    const respawn = this.recovery.update({
      dt: this.lastDt,
      distance: s.guide.distance,
      trackPoint: s.guide.position,
      trackUp: s.guide.up,
      offset: s.guide.offset,
      position: v3.copy(this.body.translation()),
      velocity: s.velocity,
      wheelsOnGround: hs.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0),
      inJump: hs.jump.active,
      offEdgeTime: hs.offRoadTime,
      roofContact: () => this.roofContact(),
    });
    s.wrecked = this.recovery.wrecked;
    s.wreckCause = this.recovery.cause;
    // A body that blew up (not finite) is put back at once (ours).
    if (respawn || !s.position.toArray().every(Number.isFinite)) {
      this.respawn();
      s.respawns++;
      s.wrecked = false;
      s.wreckCause = null;
    }
  }

  /** Lets the car pass through other cars (`seconds` > 0) or not. */
  private setGhost(seconds: number): void {
    this.ghostTime = seconds;
    const filter = seconds > 0 ? CAPSULE_FILTER & ~GROUP_CAR : CAPSULE_FILTER;
    for (const collider of this.colliders) collider.setCollisionGroups(groups(GROUP_CAR, filter));
  }

  /**
   * Lets the scenery spheres touch the terrain (`on`) or not. Ours: only a car with no wheel on
   * the road touches it. In the original the spheres touch the terrain anywhere, and it wrecks
   * the car; but our terrain stands at road level on the driving line at a few points (Fuji,
   * Skorost; docs/formats/physics.md), which every car would hit. Off the road, the terrain is
   * solid and wrecks the car, as in the original.
   */
  private setTerrainContact(on: boolean): void {
    if (on === this.terrainContact) return;
    this.terrainContact = on;
    const filter = on ? GROUP_ENVIRONMENT | GROUP_TERRAIN : GROUP_ENVIRONMENT;
    for (const c of this.sceneryColliders) c.setCollisionGroups(groups(GROUP_CAR_SCENERY, filter));
  }

  /** Whether the car touches scenery whose category wrecks a car (`0x40000000`, `Scenery`). */
  private touchesWreckingScenery(): boolean {
    let touching = false;
    for (const collider of this.sceneryColliders) {
      this.world.contactPairsWith(collider, (other) => {
        if (touching || !((other.collisionGroups() >>> 16) & GROUP_WRECKS)) return;
        this.world.contactPair(collider, other, (manifold) => {
          for (let i = 0; i < manifold.numContacts(); i++)
            if (manifold.contactDist(i) <= TOUCH_DISTANCE) touching = true;
        });
      });
    }
    return touching;
  }

  /**
   * Whether something touches the car above its capsules (`+0x4a7`, set in `0x004db200`): the
   * car lies on its roof.
   */
  private roofContact(): boolean {
    const s = this.settings;
    const roof = s.capsuleY + ROOF_CONTACT_RADII * s.capsuleRadius;
    const inverse = tmpQ.copy(this.body.rotation()).invert();
    const origin = this.body.translation();
    let touching = false;
    for (const collider of this.colliders) {
      this.world.contactPairsWith(collider, (other) => {
        if (touching) return;
        this.world.contactPair(collider, other, (manifold, flipped) => {
          // Our collider's points are the manifold's first ones, or its second when flipped.
          const t = collider.translation();
          const r = collider.rotation();
          for (let i = 0; i < manifold.numContacts(); i++) {
            const local = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
            if (!local) continue;
            const world = point3
              .set(local.x, local.y, local.z)
              .applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w))
              .add(t);
            const y = world.sub(origin).applyQuaternion(inverse).y;
            if (y > roof) touching = true;
          }
        });
      });
    }
    return touching;
  }

  /**
   * The four wheel rays (`0x004e1a70`): from each wheel's anchor along the car's down axis,
   * against the road only.
   */
  private castWheelRays(frame: TrackFrame): WheelHit[] {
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
      hits.push({ distance: hit.timeOfImpact, normal, u: this.roadU(point, frame), point });
    }
    return hits;
  }

  /**
   * The profile's `u` at a point on the road (`SRTrackSplineGeom` in the original): from the road
   * mesh's texture U where the meshes carried it, else from the measured edges (`sectionU`,
   * ours), else the middle of the road (1).
   */
  private roadU(point: THREE.Vector3, frame: TrackFrame, maxDistance?: number): number {
    const u = this.surface?.at(point, maxDistance);
    if (u != null) return u;
    const across = frame.section ? sectionU(frame.section, point) : null;
    if (across === null) return 1;
    // `sectionU` runs in the driving direction; the profile's `u` runs the other way on a piece
    // driven backwards.
    return frame.backwards ? 2 - across : across;
  }

  /**
   * The road's contacts with the car's capsules in the latest physics step (the contact callback,
   * `0x004d3f10`): point and road normal of each touching point, with its `u`. The original keeps
   * eight a tick; the handling drops the rest.
   */
  private roadContacts(frame: TrackFrame): RoadContact[] {
    const contacts: RoadContact[] = [];
    for (const collider of this.colliders) {
      this.world.contactPairsWith(collider, (other) => {
        if (!((other.collisionGroups() >>> 16) & GROUP_ROAD)) return;
        this.world.contactPair(collider, other, (manifold, flipped) => {
          // The manifold's normal points out of its first collider: ours unless flipped.
          const n = manifold.normal();
          const normal = new THREE.Vector3(n.x, n.y, n.z).normalize();
          if (!flipped) normal.negate();
          // The road's points: its colliders sit at the world's origin, so they are in the world.
          for (let i = 0; i < manifold.numContacts(); i++) {
            // Only points that touch: Rapier also reports some before the shapes meet, and the
            // original's contacts are collisions.
            if (manifold.contactDist(i) > TOUCH_DISTANCE) continue;
            const local = flipped ? manifold.localContactPoint1(i) : manifold.localContactPoint2(i);
            if (!local) continue;
            const point = new THREE.Vector3(local.x, local.y, local.z);
            const u = this.roadU(point, frame, CONTACT_MAX_DISTANCE);
            contacts.push({ point, normal: normal.clone(), u });
          }
        });
      });
    }
    return contacts;
  }

  /**
   * The driving line at the car and ahead of it, as the handling's track frame, with the path of
   * the piece the car is on if it's a jump piece. During a guided jump the original holds the
   * track follower at the jump's progress (`0x004dc220`) until the path's end; then it follows
   * the car again, and the jump ends when the car is past the piece.
   */
  private trackFrame(guide: GuideQuery): TrackFrame {
    const sample = (g: PathPoint): TrackSample => ({
      position: new THREE.Vector3(...g.position),
      forward: new THREE.Vector3(...g.forward),
      up: new THREE.Vector3(...g.up),
    });
    const j = this.handling.state.jump;
    const held = j.active && j.progress < 1;
    const piece = held ? j.piece : this.guide.samples[guide.index]!.piece;
    const { jump, start, length, forward } = this.guide.pieces[piece]!;
    const base = held ? start + j.progress * length : guide.distance;
    const edges = this.edges;
    return {
      here: held ? sample(this.guide.pathAt(piece, j.progress)) : sample(guide),
      ahead: (distance) => {
        const at = sample(this.guide.at(base + distance));
        if (edges) at.enclosed = enclosedAt(edges, this.guide.indexAt(base + distance));
        return at;
      },
      ...(jump && { jump: { piece, length, at: (p) => sample(this.guide.pathAt(piece, p)) } }),
      backwards: !forward,
      ...(edges && !held && { section: crossSection(edges, guide) }),
    };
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
