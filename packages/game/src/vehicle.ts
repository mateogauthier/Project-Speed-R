// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car in the Rapier world, driven by the original game's handling model (handling/). This file
 * is the adapter: it builds the rigid body and its collision shapes as the original does, casts
 * the wheel rays, gives the handling the track's frame (with a jump piece's path), applies the
 * forces it returns, and puts a wrecked car back on the track (recovery.ts). For the road edge
 * (handling/edge.ts) it also gives the handling the road's contacts with the car's shapes, and
 * the road's cross-section from the profiles (profile-section.ts): the edges, and the position
 * across the road (`u`) of every wheel hit and contact.
 */

import type { SpeedupPads } from "./speedup-pads.ts";
import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { GameSettings, Vec3 } from "@speed-r/formats";
import { carContact, type HitCar, type HitKind, tailToss } from "./carfu-hits.ts";
import { HEALTH_CRUSHED_WRECK_SECONDS } from "./handling/bars.ts";
import { ROOF_CONTACT_RADII } from "./handling/edge.ts";
import { wheelAnchor } from "./handling/forces.ts";
import { Handling } from "./handling/handling.ts";
import { handlingSettings, type HandlingSettings, type SpeedClass } from "./handling/settings.ts";
import {
  type CarfuInput,
  type CarfuTargets,
  NO_HIT,
  type OtherCar,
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
import { enclosedAt, profileSection, slotFrame } from "./profile-section.ts";
import { CONTACT_MAX_DISTANCE, type RoadSurface } from "./road-u.ts";
import type { GuideFrame, GuideQuery, PathPoint, TrackGuide } from "./track-guide.ts";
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

/**
 * The handling's own inputs, as the original's driver fields hold them (`car+0x750`: throttle
 * `+0x440`, steering `+0x444`, strafe `+0x448`, the boost and slide bits of `+0x4b1`): what the
 * AI writes (`ai/arbitrator.ts`) and the human driver writes (`player.ts`). Unlike
 * `VehicleControls` the throttle has no upper clamp (the AI's can exceed 1, and the engine's
 * output scales with it), the steering is positive to the left, and the boost is a request on
 * this tick, not a button (the AI asks for a chain of boosts on consecutive ticks).
 */
export interface DriverControls {
  driver: true;
  /** −1 (brake or reverse) and up. */
  throttle: number;
  /** −1..1, positive turns left. */
  steering: number;
  /** −1..1, positive pushes left; acts only while sliding. The AI never writes it (0). */
  strafe?: number;
  boost: boolean;
  /** Forced slide. */
  slide: boolean;
  /** Car-fu requests: jack jump, shunt, spins, torpedo, life support, roll. */
  carfu?: CarfuInput;
}

export interface VehicleOptions {
  /** The event's speed class, 1–4: selects `max_speed_N`, the engine torque and the boost speeds. */
  carClass?: SpeedClass;
  /** Guide sample to start at. Defaults to 0, the start of the layout's first piece. */
  startIndex?: number;
  /** Sideways offset (m, + is right) from the driving line at the start, e.g. a grid slot. */
  startLateral?: number;
  /**
   * Start on layout piece `piece` at driving fraction `t` (the track frame there), instead of at
   * `startIndex`: a grid slot (`gridSlot`).
   */
  startPiece?: { piece: number; t: number };
  /**
   * The human player's car: the original gives it two more collision capsules, across its front
   * and back. Defaults to true.
   */
  player?: boolean;
  /**
   * The wheel rays meet the road as the original's do: the cross-section's profile extruded along
   * the track (`0x004725b0`), falling back to the road mesh where it has no profile or misses.
   * The mesh alone makes the suspension bounce on bends and slopes (its triangle seams). Defaults
   * to false for now: the baked mesh lies up to 0.37 m above the profile in loops (Fuji short,
   * 2020-2150 m), and the car's body still collides with the mesh, so on the profile the wheels
   * lose the road there (docs/gameplay/vehicle-physics.md).
   */
  profileWheelRays?: boolean;
  /** The track's speed-up pads: a grounded car over one gets their push. */
  speedupPads?: SpeedupPads;
}

/** Height above its resting height at which a car is put on the grid (ours). */
const SPAWN_CLEARANCE = 0.1;
/**
 * A contact point at most this far from the scenery counts as touching it (m, ours): Rapier also
 * reports contacts a little before the shapes meet.
 */
const TOUCH_DISTANCE = 0.01;
/** The car-fu targets are looked for within this distance (`0x004dbfc0`). */
const TARGET_RANGE = 100;
/** The car ahead is a target within this angle of the track's direction (rad, `0x005ebf98`). */
const TARGET_AHEAD_CONE = Math.PI / 4;
/** What a car's capsules collide with: the road and other cars (`0x0043a3d0`). */
const CAPSULE_FILTER = GROUP_ROAD | GROUP_CAR;
const NO_CONTROLS: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

/**
 * A destroyed driver's controls (driver state 4, which clears the controls bit, `0x004b9630`):
 * only life support goes through (`0x0042cf40`). Ours: the AI's are cut the same way.
 */
function destroyedControls(input: VehicleControls | DriverControls): DriverControls {
  const lifeSupport = "driver" in input && (input.carfu?.lifeSupport ?? false);
  return {
    driver: true,
    throttle: 0,
    steering: 0,
    strafe: 0,
    boost: false,
    slide: false,
    ...(lifeSupport && { carfu: { lifeSupport } }),
  };
}
/**
 * The respawn's slots across the road, in the order tried (`0x005bfbf0`): profile points 4 (the
 * centre), 3, 5, 2 and 6.
 */
const RESPAWN_SLOTS = [4, 3, 5, 2, 6];
/** A slot is taken by another car up to this far behind (m) (`0x004bc330`)… */
const SLOT_BEHIND = 300;
/** …and within this far across (m). */
const SLOT_ACROSS = 2;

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

/** Ours: a wheel this far (m) along the track from the car's section gets a section of its own. */
const WHEEL_SECTION_MIN = 0.05;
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
  /** The health bar (0 to `healthbar_max_level`, normally 1) and its low flag (below 0.301). */
  health: number;
  lowHealth: boolean;
  /** The latest car-fu hit this car gave or took, for the HUD, and the seconds since it. */
  lastHit: { kind: HitKind; attacker: boolean } | null;
  sinceHit: number;
  sliding: boolean;
  drifting: boolean;
  /** Current gear (from 1) and engine speed. */
  gear: number;
  rpm: number;
  guide: GuideQuery;
  /** How many times the car has been put back on the track. */
  respawns: number;
  /** Wrecked, and waiting to be put back on the track. */
  wrecked: boolean;
  /**
   * Out of health and about to be wrecked (driver state 4): no controls but life support, which
   * can still save the car.
   */
  destroyed: boolean;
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
  /** The road's `u` from its texture coordinates, when the road meshes carried them. */
  private readonly surface?: RoadSurface;
  private readonly rayLength: number;
  private readonly profileWheelRays: boolean;
  private readonly speedupPads: SpeedupPads | undefined;
  /** Lap distance of the latest track frame's cross-section, for the wheels' own sections. */
  private sectionBase: number | null = null;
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
    this.profileWheelRays = options.profileWheelRays ?? false;
    this.speedupPads = options.speedupPads;
    this.surface = roadSurface(world);
    this.rayLength = s.suspensionLength + s.wheelRaysExtraLength;
    // At rest the four springs carry the standard gravity: 4 · stiffness · compression² = g.
    const compression = Math.min(1, Math.sqrt(s.standardGravity / (4 * s.suspensionStiffness)));
    this.bodyHeight =
      s.wheelOffsetHeight + s.suspensionOffset + s.suspensionLength * (1 - compression);
    this.modelScale = s.scale;
    this.rideHeight = this.bodyHeight - MODEL_DROP * s.scale;
    this.recovery = new Recovery(guide, recoverySettings(settings, s.box.length), (d) =>
      guide.frameAt(d),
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
      health: s.healthbarStartLevel,
      lowHealth: false,
      lastHit: null,
      sinceHit: 0,
      sliding: false,
      drifting: false,
      gear: 1,
      rpm: 0,
      guide: guide.nearest([0, 0, 0], 0),
      respawns: 0,
      wrecked: false,
      destroyed: false,
      wreckCause: null,
      jumping: false,
      grinding: false,
      edgeLocked: false,
      edgeImpact: 0,
      wheelDrop: [0, 0, 0, 0],
      wheelYaw: [0, 0, 0, 0],
      wheelRoll: 0,
    };
    if (options.startPiece) {
      this.placeOnPiece(options.startPiece.piece, options.startPiece.t, options.startLateral ?? 0);
    } else this.place(options.startIndex ?? 0, options.startLateral ?? 0);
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
   * (`Recovery.respawnDistance`): at rest, `RESPAWN_HEIGHT` above the road on the track frame
   * there. The steering then returns gradually, and for `GHOST_SECONDS` the car passes through
   * other cars.
   */
  respawn(): void {
    const distance = this.recovery.respawnDistance(this.state.guide.distance);
    this.placeOn(this.respawnSlot(distance), this.guide.indexAt(distance), 0, RESPAWN_HEIGHT);
    this.recovery.reset(false);
    this.handling.state.steeringAuthority = 0;
    this.setGhost(GHOST_SECONDS);
  }

  /**
   * The frame the car is put back on at lap distance `distance` (`0x004bc330`, `0x00461900`): the
   * first of the profile's slots (`RESPAWN_SLOTS`) that no other car is about to drive through,
   * one up to `SLOT_BEHIND` behind this one along the lap whose offset across the track lies within
   * `SLOT_ACROSS` of the slot's; the centre if none is free. Offsets are along the track frame's
   * row 0 at the centre slot. Ours: the cars' lap distances stand in for the original's race
   * distances (driver `+0x80` `+0x50`), and their offsets from the driving line for `+0xc0`.
   */
  private respawnSlot(distance: number): PathPoint {
    const centre = this.guide.frameAt(distance);
    const left = new THREE.Vector3(...centre.left);
    const origin = new THREE.Vector3(...centre.position);
    const others = this.peers
      .filter((car) => car !== this)
      .map((car) => {
        const q = car.state.guide;
        // From the track frame's point at the car's distance, as the slots' offsets are.
        const at = this.guide.frameAt(q.distance);
        const offset = car.state.position
          .clone()
          .sub(new THREE.Vector3(...at.position))
          .dot(new THREE.Vector3(...at.left));
        // How far behind this car, along the lap (wrapped to −½ lap .. ½ lap).
        const L = this.guide.length;
        const behind = ((((this.state.guide.distance - q.distance) % L) + 1.5 * L) % L) - L / 2;
        return { behind, offset };
      });
    for (const index of RESPAWN_SLOTS) {
      const slot = slotFrame(this.guide, distance, index);
      if (!slot) continue;
      const across = new THREE.Vector3(...slot.position).sub(origin).dot(left);
      const taken = others.some(
        (o) => o.behind > 0 && o.behind < SLOT_BEHIND && Math.abs(o.offset - across) < SLOT_ACROSS,
      );
      if (!taken) return slot;
    }
    return centre;
  }

  /**
   * The other cars in the same simulation, for the respawn's slots (set by `Simulation`).
   */
  peers: readonly Vehicle[] = [];

  /**
   * Places the car at guide sample `index`, `lateral` metres to the right of the driving line, at
   * rest and facing forward: on the grid.
   */
  place(index: number, lateral = 0): void {
    const i = index % this.guide.samples.length;
    this.placeOn(this.guide.samples[i]!, i, lateral, this.bodyHeight + SPAWN_CLEARANCE);
    this.recovery.reset();
  }

  /**
   * Places the car on layout piece `piece` at driving fraction `t`, `lateral` metres to the right
   * on the track frame there, at rest and facing along the track: a grid slot (`0x004fbc50`).
   */
  placeOnPiece(piece: number, t: number, lateral = 0): void {
    const frame = this.guide.pieceFrameAt(piece, t);
    const { start, length } = this.guide.pieces[piece]!;
    const hint = this.guide.indexAt(start + t * length);
    const index = this.guide.nearest(frame.position, hint).index;
    this.placeOn(frame, index, lateral, this.bodyHeight + SPAWN_CLEARANCE);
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
  update(dt: number, input: VehicleControls | DriverControls): void {
    this.previousPosition.copy(this.state.position);
    this.previousQuaternion.copy(this.state.quaternion);
    const { body, handling } = this;
    // A wrecked driver doesn't drive, and the engine is off.
    const { wrecked, destroyed } = this.recovery;
    const controls = wrecked ? NO_CONTROLS : destroyed ? destroyedControls(input) : input;
    handling.state.wrecked = this.recovery.wrecked;
    if (this.ghostTime > 0) {
      this.ghostTime -= dt;
      if (this.ghostTime <= 0) this.setGhost(0);
    }
    handling.body.read(body.translation(), body.rotation(), body.linvel(), body.angvel());
    const guide = this.guide.nearest(handling.body.position.toArray() as Vec3, this.guideIndex);
    this.guideIndex = guide.index;
    this.lastDt = dt;
    const driver = "driver" in controls;
    // The original's steering is positive to the left.
    this.steering = Math.max(-1, Math.min(1, driver ? controls.steering : -controls.steer));

    const frame = this.trackFrame(guide);
    handling.racing = !wrecked && !destroyed;
    handling.destroyed = destroyed;
    handling.targets = this.carfuTargets(frame);
    // A grounded car over a speed-up pad gets its push for `speedup_square_duration` (renewed
    // while it stays on the strip).
    const hb = handling.body.position;
    if (handling.state.grounded && this.speedupPads?.touches([hb.x, hb.y, hb.z])) {
      handling.state.speedupTime = this.settings.speedupSquareDuration;
    }
    handling.update(
      dt,
      driver
        ? {
            throttle: Math.max(-1, controls.throttle),
            steering: this.steering,
            strafe: Math.max(-1, Math.min(1, controls.strafe ?? 0)),
            boost: controls.boost,
            slide: controls.slide,
            ...(controls.carfu && { carfu: controls.carfu }),
          }
        : {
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
    const toss = handling.state.carfu.tailToss;
    handling.state.carfu.tailToss = null;
    const tossed = toss && this.peers[toss.id];
    if (tossed) this.noteHit(tailToss(this.hitCar, tossed.hitCar));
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
    s.health = hs.health;
    s.lowHealth = hs.lowHealth;
    s.sinceHit += dt;
    s.sliding = hs.sliding;
    s.drifting = hs.drifting;
    s.gear = handling.engine.gear + 1;
    s.rpm = handling.engine.rpm;
  }

  /** The driver is racing (driver state 2): neither destroyed nor wrecked. */
  private get racing(): boolean {
    return !this.recovery.wrecked && !this.recovery.destroyed;
  }

  /** Reads back the body after `world.step()` and respawns lost cars. */
  afterStep(): void {
    const s = this.state;
    this.readState();
    this.updateWheels(this.lastDt);

    const hs = this.handling.state;
    // Grinding wears the boost bar (`0x004e1350`) only while racing (state 2).
    this.handling.afterStep(this.racing);
    this.carContacts();
    // Life support saved a destroyed driver (`0x004e4f10`): racing again.
    if (hs.healthRevived) {
      hs.healthRevived = false;
      this.recovery.revive();
    }
    // The health ran out (`0x004e4f10`): the driver is destroyed (state 4) and wrecked half a
    // countdown later; a crushing hit shortens this driver's wrecks from then on.
    if (hs.healthWreck !== "none") {
      const crushed = hs.healthWreck === "crushed";
      hs.healthWreck = "none";
      this.recovery.destroy(crushed ? HEALTH_CRUSHED_WRECK_SECONDS : undefined);
    }
    s.health = hs.health;
    s.lowHealth = hs.lowHealth;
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
      carUp: this.handling.body.up,
      roofContact: () => this.roofContact(),
    });
    s.wrecked = this.recovery.wrecked;
    s.destroyed = this.recovery.destroyed;
    s.wreckCause = this.recovery.cause;
    // A body that blew up (not finite) is put back at once (ours).
    if (respawn || !s.position.toArray().every(Number.isFinite)) {
      this.respawn();
      s.respawns++;
      s.wrecked = false;
      s.destroyed = false;
      s.wreckCause = null;
      // The respawn gave the handling a fresh state: the starting health.
      s.health = this.handling.state.health;
      s.lowHealth = this.handling.state.lowHealth;
    }
  }

  /**
   * The car as the car-fu hits see it (carfu-hits.ts). Its pushes act on the body's next step,
   * as impulses over the latest step's length.
   */
  get hitCar(): HitCar {
    return (this.hitCarObject ??= this.createHitCar());
  }

  private hitCarObject?: HitCar;

  private createHitCar(): HitCar {
    return {
      handling: this.handling,
      racing: true,
      player: true,
      addForceAt: (direction, magnitude, x, y, z) => {
        const f = direction.clone().multiplyScalar(magnitude * this.lastDt);
        const rotation = tmpQ.copy(this.body.rotation());
        const arm = new THREE.Vector3(x, y, z).applyQuaternion(rotation);
        this.body.applyImpulse(f, true);
        this.body.applyTorqueImpulse(arm.cross(f), true);
      },
      addLocalTorque: (x, y, z) => {
        const t = new THREE.Vector3(x, y, z).applyQuaternion(tmpQ.copy(this.body.rotation()));
        this.body.applyTorqueImpulse(t.multiplyScalar(this.lastDt), true);
      },
    };
  }

  /**
   * The other cars the car-fu moves aim at (`0x004dbfc0`, the near sensor `+0x908`). Ours: the
   * car ahead by lap distance stands in for the car one place ahead in the standings, and the
   * near sensor (a sphere whose place isn't read) for the nearest car within a car's length.
   */
  private carfuTargets(frame: TrackFrame): CarfuTargets {
    const targets: CarfuTargets = { ahead: null, right: null, left: null, near: null, all: [] };
    const me = this.handling.body.position;
    const forward = frame.here.forward;
    const right = this.handling.state.trackRight;
    const mine = this.state.guide.distance;
    const length = this.guide.length;
    let aheadGap = Infinity;
    let rightDistance = TARGET_RANGE;
    let leftDistance = TARGET_RANGE;
    let nearDistance = this.settings.box.length;
    this.peers.forEach((car, id) => {
      if (car === this || car.recovery.wrecked) return;
      const position = car.handling.body.position;
      const to = position.clone().sub(me);
      const distance = to.length();
      const other: OtherCar = {
        id,
        position: position.clone(),
        velocity: car.state.velocity.clone(),
      };
      targets.all.push(other);
      let gap = (car.state.guide.distance - mine) % length;
      if (gap < 0) gap += length;
      if (gap > 0 && gap < aheadGap) {
        aheadGap = gap;
        const aligned = distance > 0 && to.dot(forward) / distance > Math.cos(TARGET_AHEAD_CONE);
        targets.ahead = aligned && distance < TARGET_RANGE ? other : null;
      }
      if (to.dot(right) > 0) {
        if (distance < rightDistance) {
          rightDistance = distance;
          targets.right = other;
        }
      } else if (distance < leftDistance) {
        leftDistance = distance;
        targets.left = other;
      }
      if (distance < nearDistance) {
        nearDistance = distance;
        targets.near = other;
      }
    });
    return targets;
  }

  /**
   * Car-to-car contacts of the latest step (`0x00439d80`): each pair is judged once, by the car
   * that comes first among the peers.
   */
  private carContacts(): void {
    const mine = this.peers.indexOf(this);
    if (mine < 0) return;
    for (let j = mine + 1; j < this.peers.length; j++) {
      const other = this.peers[j]!;
      const normal = this.contactNormal(other);
      if (!normal) continue;
      this.hitCar.racing = this.racing;
      this.hitCar.player = this.handling.player;
      other.hitCar.racing = other.racing;
      other.hitCar.player = other.handling.player;
      const hit = carContact(this.hitCar, other.hitCar, normal);
      this.noteHit(hit);
      other.noteHit(hit);
    }
  }

  /** The contact normal from this car to `other` if their capsules touched in the step, else null. */
  private contactNormal(other: Vehicle): THREE.Vector3 | null {
    for (const a of this.colliders) {
      for (const b of other.colliders) {
        let normal: THREE.Vector3 | null = null;
        this.world.contactPair(a, b, (manifold, flipped) => {
          if (normal || manifold.numContacts() === 0) return;
          let touching = false;
          for (let i = 0; i < manifold.numContacts(); i++)
            if (manifold.contactDist(i) <= TOUCH_DISTANCE) touching = true;
          if (!touching) return;
          // The manifold's normal points out of its first collider: `a` unless flipped.
          const n = manifold.normal();
          normal = new THREE.Vector3(n.x, n.y, n.z).normalize();
          if (flipped) normal.negate();
        });
        if (normal) return normal;
      }
    }
    return null;
  }

  /** Keeps the latest hit this car took part in, for the HUD. */
  private noteHit(hit: ReturnType<typeof carContact>): void {
    if (!hit) return;
    const attacker = hit.attacker === this.hitCar;
    if (!attacker && hit.victim !== this.hitCar) return;
    this.state.lastHit = { kind: hit.kind, attacker };
    this.state.sinceHit = 0;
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
    const section = this.profileWheelRays ? frame.section : undefined;
    for (let i = 0; i < 4; i++) {
      const origin = b.toWorld(...wheelAnchor(this.settings, i)).add(b.position);
      // Ours: each wheel meets the profile at its own place along the track (the original uses
      // the car's one section, a straight prism; on a concave climb its front wheels then miss
      // the road ahead and the car flies off, which ours did on Fuji's walls).
      const along =
        section && this.sectionBase !== null
          ? v3.copy(origin).sub(section.origin).dot(section.z)
          : 0;
      const wheelSection =
        section && this.sectionBase !== null && Math.abs(along) > WHEEL_SECTION_MIN
          ? (profileSection(this.guide, this.sectionBase + along) ?? section)
          : section;
      const onProfile = wheelSection?.ray?.(origin, down, this.rayLength);
      if (onProfile) {
        const normal = onProfile.normal;
        if (normal.dot(down) > 0) normal.negate();
        const point = origin.clone().addScaledVector(down, onProfile.distance);
        hits.push({ distance: onProfile.distance, normal, u: onProfile.u, point });
        continue;
      }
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
   * The profile's `u` at a point on the road (`SRTrackSplineGeom` in the original): from the
   * cross-section's profiles where the guide has them, else from the road mesh's texture U where
   * the meshes carried it (road-u.ts, ours), else the middle of the road (1).
   */
  private roadU(point: THREE.Vector3, frame: TrackFrame, maxDistance?: number): number {
    const fromProfile = frame.section?.u?.(point);
    if (fromProfile != null) return fromProfile;
    return this.surface?.at(point, maxDistance) ?? 1;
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
    const sample = (g: PathPoint | GuideFrame): TrackSample => ({
      position: new THREE.Vector3(...g.position),
      forward: new THREE.Vector3(...g.forward),
      up: new THREE.Vector3(...g.up),
    });
    const j = this.handling.state.jump;
    const held = j.active && j.progress < 1;
    const piece = held ? j.piece : this.guide.samples[guide.index]!.piece;
    const { jump, start, length, forward } = this.guide.pieces[piece]!;
    const base = held ? start + j.progress * length : guide.distance;
    // Not held, `base` is the car's own distance: the section reuses the frame there.
    const frame = held ? null : this.guide.frameAt(base);
    const section = frame && profileSection(this.guide, base, frame);
    this.sectionBase = section ? base : null;
    return {
      here: sample(frame ?? this.guide.pathAt(piece, j.progress)),
      ahead: (distance) => {
        const at = sample(this.guide.frameAt(base + distance));
        if (section) at.enclosed = enclosedAt(this.guide, base + distance);
        return at;
      },
      ...(jump && { jump: { piece, length, at: (p) => sample(this.guide.pathAt(piece, p)) } }),
      backwards: !forward,
      ...(section && { section }),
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
