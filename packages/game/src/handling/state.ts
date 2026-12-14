// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { HandlingSettings } from "./settings.ts";

/** Hit distance of a wheel ray that found nothing (the original's default). */
export const NO_HIT = 1_000_000;

/** One wheel ray's result. Wheels are numbered 0 front-left, 1 front-right, 2 rear-left, 3 rear-right. */
export interface WheelHit {
  /** Distance from the ray's start to the road, or `NO_HIT`. */
  distance: number;
  /** Road normal at the hit. */
  normal: THREE.Vector3;
  /**
   * Position across the road (`u`, unfolded): 0 to 2 around the road's cross-section profile, 1 in
   * the middle of the driving surface, below 1 towards the profile's vertex 1. Use 1 where unknown.
   */
  u: number;
  /** Where the ray met the road (world); only used for the average contact point. */
  point?: THREE.Vector3;
}

/** One contact of the car's collision shapes with the road (`0x004d3f10`). */
export interface RoadContact {
  /** World point of the contact. */
  point: THREE.Vector3;
  /** Road normal at the contact, pointing out of the road. */
  normal: THREE.Vector3;
  /** Position across the road (`u`, unfolded, as `WheelHit.u`). */
  u: number;
}

/** The original keeps at most this many road contacts per tick; more are dropped (`0x004d3f10`). */
export const MAX_ROAD_CONTACTS = 8;

/**
 * The road's cross-section at the car (`0x004dac50`): the track frame `+0x200` (its rows: x =
 * up × direction, the track's left; y the rolled up; z the direction; and its origin, the track
 * point) and the two profile points the original treats as the edges, in the frame's axes:
 * point 1 (`+0x2c0`, on the −x side, the right) and point 7 (`+0x2cc`, the left). Null where the
 * profile has no such point.
 */
export interface CrossSection {
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  z: THREE.Vector3;
  edge1: THREE.Vector3 | null;
  edge7: THREE.Vector3 | null;
  /** The profile's `u` at a world point near the section (`SRTrackSplineGeom`), if known. */
  u?: (point: THREE.Vector3) => number | null;
  /**
   * A wheel ray against the road as the original's `SRTrackSplineGeom` sees it (`0x004725b0`):
   * the section's profile extruded along the track direction. Null when the ray misses it.
   */
  ray?: (origin: THREE.Vector3, direction: THREE.Vector3, length: number) => SectionHit | null;
}

/** Where a ray meets the extruded profile: distance along it, the road's normal and its `u`. */
export interface SectionHit {
  distance: number;
  normal: THREE.Vector3;
  u: number;
}

/** A point of the track's driving line with its frame. */
export interface TrackSample {
  position: THREE.Vector3;
  /** Unit driving direction. */
  forward: THREE.Vector3;
  /** Unit up of the road. */
  up: THREE.Vector3;
  /**
   * The road here is enclosed (a tube): the original reads this from a key-frame flag (`+0xc`)
   * ahead of the car, and ends an edge lock before such a section (`0x004dbbf0`).
   */
  enclosed?: boolean;
}

/** A jump piece's path: its own spline across the gap. */
export interface JumpPath {
  /** Identifies the piece, so the handling can tell when the car has left it. */
  piece: number;
  /** Length of the spline (L). */
  length: number;
  /** Point, unit tangent in the driving direction and up at progress `p`, 0 to 1. */
  at(p: number): TrackSample;
}

/** The track as the handling needs it each tick. */
export interface TrackFrame {
  /** The driving line at the car. */
  here: TrackSample;
  /** The driving line `distance` further along (behind, when negative). */
  ahead(distance: number): TrackSample;
  /** The car's track piece is a jump piece (`+0x132`): its path. */
  jump?: JumpPath;
  /**
   * The car's piece is driven against its spline's direction (piece `+0x148` == 1): the road's
   * `u` then runs the other way, and the side flag is inverted (`0x004dc7d0`).
   */
  backwards?: boolean;
  /** The road's cross-section at the car, for the edge code. None: no edge code runs. */
  section?: CrossSection;
}

/** The driver's inputs, in the original's conventions. */
export interface HandlingInput {
  /** −1 (reverse or brake) to 1. */
  throttle: number;
  /** −1 to 1; positive turns left. */
  steering: number;
  /** −1 to 1: sideways shift while sliding. */
  strafe: number;
  /** A boost is asked for on this tick (on the button's press, not while held; `+0x4b1` bit `0x08`). */
  boost: boolean;
  /** The driver's forced-slide flag. */
  slide: boolean;
  /** Car-fu requests (player.ts, the AI's arbitrator); absent means none. */
  carfu?: CarfuInput;
}

/** The driver's car-fu fields (`car+0x750`), as the human driver and the AI write them. */
export interface CarfuInput {
  /** `+0x450`: jack jump, 1 front, 2 back, 3 left, 4 right, 5 all; 0 none. */
  jack?: number;
  /** `+0x49c`: shunt, 1 left, −1 right, on the press. */
  shunt?: number;
  /** `+0x4a4`: 180 spin, ±1 (positive turns left), on the press; `+0x4a8` while held. */
  spin?: number;
  spinHeld?: number;
  /** `+0x4ac`: 360 spin, ±1 (only the AI asks for it). */
  spin360?: number;
  /** `+0x4a0`: hyperspin, ±1 (only the AI asks for it; the player's comes from a spin and a boost). */
  hyperspin?: number;
  /** `+0x4b1` bit `0x40`: the boost press in any driver state; starts a torpedo in the air. */
  torpedo?: boolean;
  /** `+0x4b1` bit `0x10`: life support, on the press. */
  lifeSupport?: boolean;
  /** `+0x4b1` bit `0x20`: roll held (a stiffer self-righting). */
  roll?: boolean;
}

/** Another car, as the car-fu moves aim at it. */
export interface OtherCar {
  /** The caller's identifier for the car (the vehicle layer's index). */
  id: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
}

/**
 * The other cars the car-fu moves aim at, refreshed by the caller each tick (`0x004dbfc0` and the
 * car sensor `+0x908`): the car one place ahead (`+0x43c`, if it is ahead within 45° of the
 * track's direction and closer than 100), the nearest racing cars on the right (`+0x440`) and
 * on the left (`+0x444`) within 100, and the car touching the near sensor (`+0x908`).
 */
export interface CarfuTargets {
  ahead: OtherCar | null;
  right: OtherCar | null;
  left: OtherCar | null;
  near: OtherCar | null;
  /** Every other racing car, so a locked target can be followed. */
  all: OtherCar[];
}

export const NO_TARGETS: Readonly<CarfuTargets> = {
  ahead: null,
  right: null,
  left: null,
  near: null,
  all: [],
};

/** The car-fu moves' state (docs/executable/boost-and-car-fu.md). Offsets are the car's fields. */
export interface CarfuState {
  /** The car-fu state (`+0x490`): set by a jack jump, it switches off the driving forces for 0.1 s. */
  active: boolean;
  /** Seconds since the last jack jump (`+0x4dc`): another needs more than 1. */
  time: number;
  /** In the air after a jack jump (`+0x491`): landing fills the bar, and a torpedo may start. */
  airborne: boolean;
  /** The last jack jump was with all four wheels (`+0x4ae`): its landing gives nothing. */
  noLandingBonus: boolean;
  /** The jack jump fired this tick (`+0x924`), 0 if none. */
  jack: number;
  /** Seconds left of the shunt's push (`+0x538`) and until the next shunt (`+0x53c`). */
  shuntTime: number;
  shuntCooldown: number;
  /** The shunt pushes to the left (`+0x49a`). */
  shuntLeft: boolean;
  /** A 180 or 360 spin (`+0x4a4`): the angle to turn (`+0x45c`), its side (`+0x464`, +1 left), the angle turned (`+0x460`), its time (`+0x468`) and the spins chained (`+0x4d8`). */
  spinning: boolean;
  spinTarget: number;
  spinSide: number;
  spinTurned: number;
  spinTime: number;
  spinCount: number;
  /** The hyperspin (`+0x4a1`), its seconds left (`+0x4d0`) and its side (`+0x4d4`). */
  hyperspin: boolean;
  hyperspinTime: number;
  hyperspinSide: number;
  /** The torpedo (`+0x4a3`), its time (`+0x44c`), its roll's side (`+0x684`), the car it locked on (`+0x448`) and the last distance to its aim (`+0x450`). */
  torpedo: boolean;
  torpedoTime: number;
  torpedoRoll: number;
  torpedoTarget: OtherCar | null;
  torpedoDistance: number;
  /** Righting the car about its forward axis (`+0x4a6`), and the roof timer that starts it (`+0x47c`). */
  righting: boolean;
  rightingTime: number;
  /** Seconds left of the roll after a jack jump while sliding backwards (`+0x56c`). */
  backslideTime: number;
  /** Driving against the track's direction (`+0x4ad`): a car-fu hit then scores double. */
  backwards: boolean;
  /** Seconds since this car's last car-fu hit, given or taken (`+0x4cc`); a hit needs 0.5. */
  sinceHit: number;
  /**
   * Seconds since this car was last hit by car-fu (`+0x485` is set on that tick). Ours: the
   * original reloads its driver's mercy timer with `carfu_mercy_time` while the flag is set, so
   * the timer runs while this is below that time (the alliance behaviour skips such a target).
   */
  sinceTaken: number;
  /**
   * Seconds since the boost began (`+0x534`): it runs while a boost lasts and is cleared when the
   * boost ends (`0x004d9ed0`); a level rise (`0x004d85a0`) doesn't clear it.
   */
  boostElapsed: number;
  /** A tail toss: the front jack jump kicked the car touching the near sensor (`0x004de370`). */
  tailToss: OtherCar | null;
}

/** Seconds of the long wait before the first car-fu hit is allowed: ready at once (ours). */
const READY = 1e9;

export const createCarfuState = (): CarfuState => ({
  active: false,
  time: READY,
  airborne: false,
  noLandingBonus: false,
  jack: 0,
  shuntTime: 0,
  shuntCooldown: 0,
  shuntLeft: false,
  spinning: false,
  spinTarget: 0,
  spinSide: 0,
  spinTurned: 0,
  spinTime: 0,
  spinCount: 0,
  hyperspin: false,
  hyperspinTime: 0,
  hyperspinSide: 0,
  torpedo: false,
  torpedoTime: 0,
  torpedoRoll: 0,
  torpedoTarget: null,
  torpedoDistance: 0,
  righting: false,
  rightingTime: 0,
  backslideTime: 0,
  backwards: false,
  sinceHit: READY,
  sinceTaken: READY,
  boostElapsed: 0,
  tailToss: null,
});

export interface WheelState {
  distance: number;
  normal: THREE.Vector3;
  /** Distance to the nearer road edge, 0 to 1 (the folded `u`). */
  u: number;
  grounded: boolean;
  wasGrounded: boolean;
  /** In the grind strip, `grind_u_min` < u < `grind_u_max` (`+0x7a0`). */
  inStrip: boolean;
}

/** What the handling keeps between ticks. Offsets are the original's fields of the car object. */
export interface HandlingState {
  wheels: [WheelState, WheelState, WheelState, WheelState];
  /** The car's collision shapes touch the road (`+0x4aa`). */
  bodyContact: boolean;
  /** Ours: a body contact at the road's edge, and how long a slide has scraped it (handling.ts). */
  edgeContact: boolean;
  edgeStuckTime: number;
  edgeEscape: boolean;
  edgeAwayTime: number;
  /** Body contact or a wheel on the ground. */
  grounded: boolean;
  /** The same test with the previous tick's wheel flags. */
  wasGrounded: boolean;
  /** Smoothed average of the road normals under the grounded wheels (`+0x280`). */
  groundNormal: THREE.Vector3;
  /** A wheel or a body contact is in the grind strip (`+0x48a`): the car is grinding. */
  inStrip: boolean;
  /** A body contact is in the grind strip (`+0x48d`). */
  stripByBody: boolean;
  /** A body contact lies above the capsules (`+0x4a7`): the car is on its roof. */
  roofContact: boolean;
  /** A wheel or a contact is at the very edge of the road (`+0x4ab`), and for how long. */
  offRoad: boolean;
  offRoadTime: number;
  /** Average unfolded `u` of the wheels and contacts on the road (`+0x2bc`). */
  averageU: number;
  /** Average point where they touch it (`+0x28c`). */
  contactPoint: THREE.Vector3;
  /**
   * Which side of the road the car is on (`+0x488`): set when the average `u` is above 1, inverted
   * on a piece driven backwards. Clear: the side of profile vertex 1.
   */
  edgeSide: boolean;
  /** The road's edges at the car, in the cross-section's axes (`+0x2c0`, `+0x2cc`). */
  edge1: THREE.Vector3 | null;
  edge7: THREE.Vector3 | null;
  /** The cross-section's frame at the car (`+0x200`), or null where there is none. */
  section: CrossSection | null;
  /** The edge catch, the edge impact and the lock's spring are armed (`+0x49c`). */
  edgesArmed: boolean;
  /** Locked to the road's edge, grinding along it (`+0x48b`). */
  edgeLock: boolean;
  /** After a lock ends: no new lock, and a push away from the edge (`+0x495`), and its timer (`+0x54c`). */
  lockCooldown: boolean;
  cooldownTime: number;
  /** Seconds out of the grind strip (`+0x4c0`). */
  outOfStripTime: number;
  /** The hit state (`+0x486`; deduced name) and its timer (`+0x4c8`). Nothing starts it yet. */
  hitState: boolean;
  hitTime: number;
  /** The centre is past an edge line (`+0x4a9`). */
  edgeCaught: boolean;
  /** The edge catch moved the car further than its limit this tick: the driver is wrecked. */
  edgeWreck: boolean;
  /** An edge impact this tick (`+0x928`), and its sideways speed (`+0x92c`). */
  impact: boolean;
  impactSpeed: number;
  /**
   * The health bar (bars.ts, the driver's bar object `+0x64`): from `healthbar_start_level`; at 0
   * the driver is wrecked. `lowHealth` (`+0x61`) is set below 0.301.
   */
  health: number;
  lowHealth: boolean;
  /**
   * The health bar destroyed the driver on this tick (`0x004e4f10`, the driver's event 0):
   * "empty" when it ran out, "crushed" when a hit took it below −0.3 of the maximum (quicker
   * wrecks from then on).
   */
  healthWreck: "none" | "empty" | "crushed";
  /** A destroyed driver got health back on this tick: it is racing again (`0x004e4f10`). */
  healthRevived: boolean;
  /** Gravity's up (`+0x46c`): the world's up blended towards the track's. */
  gravityUp: THREE.Vector3;

  /** Track frame at the car: point, direction, up and side (left). */
  trackPoint: THREE.Vector3;
  trackForward: THREE.Vector3;
  trackUp: THREE.Vector3;
  trackLeft: THREE.Vector3;
  /** Across the track along the ground, pointing right (`+0x298`). */
  trackRight: THREE.Vector3;
  /** Look-ahead target on the track (`+0x3dc`, `+0x3d0`). */
  target: THREE.Vector3;
  targetForward: THREE.Vector3;
  /** Track frame one tick ahead (`+0x3f8`, `+0x3ec`). */
  nextUp: THREE.Vector3;
  nextForward: THREE.Vector3;
  /** Which side the track turns to ahead: positive is right (`+0x2d8`). */
  turnSide: number;
  /** The track's pitch over one tick, radians (`+0x2dc`). */
  trackPitch: number;

  sliding: boolean;
  drifting: boolean;
  reversing: boolean;
  /** The throttle was released since the slide state last used it (`+0x496`). */
  releasedThrottle: boolean;
  /** Sliding with the nose within the wide cone around the track direction (`+0x49e`). */
  aligned: boolean;
  /** Seconds within the narrow cone (`+0x544`), and seconds sliding (`+0x550`). */
  alignedTime: number;
  slideTime: number;
  driftAmount: number;
  /** Largest change of the steering input in the last half second, and its timer. */
  steeringChange: number;
  steeringChangeTime: number;
  previousSteering: number;
  /** 0 to 1: how much of the steering input is used (`+0x320`). */
  steeringAuthority: number;
  /** 0 to 1: how far gravity points along the track's down (`+0x478`). */
  gravityBlend: number;

  /** 0 none, 1–3 boosts, 4 the zone (`+0x41c`), and the seconds left of it. */
  boostLevel: number;
  boostTime: number;
  /**
   * How many times a boost has started the zone (`+0x420`, raised by `0x004d85a0`); a hyperspin
   * that comes back to level 4 doesn't count. The zone's camera and song start with it.
   */
  zones: number;
  /** Seconds left of the push a boost starts with (`+0x428`). */
  boostKick: number;
  /** Seconds left of a speed-up pad's push (`speedup_square_duration` from the last touch). */
  speedupTime: number;
  /**
   * The speed-up's second timer (`+0x528`): 0.2 s from each speed-up given (`0x004d8710`),
   * counted down every tick (`0x004d8fe0`). While it runs, the screen effect counts the car as
   * boosting at level 1 (`0x004e38f0`; screen-effect.ts).
   */
  speedupFlash: number;
  /** Speed below which the boost pushes (`+0x424`). */
  speedLimit: number;
  /** Direction of the boost's push (`+0x410`); zero when there is none. */
  thrust: THREE.Vector3;
  /**
   * Boosts in hand (`+0x58`) and the bar's fill towards the next one (`+0x30`, 0 to
   * `boostbar_max_level`): the driver's bar object, bars.ts. `boostFull` (`+0x60`): the bar last
   * turned into a boost.
   */
  boosts: number;
  boostFill: number;
  boostFull: boolean;
  /**
   * Things this tick that the original plays a sound for (docs/executable/audio.md): set by the
   * handling and the car-fu hits, read and cleared by the vehicle after each step.
   */
  sounds: HandlingSounds;
  /**
   * The sparks this tick's start asked for (`0x004e1350`, before the handling's tick): from body
   * contacts and from wheels in the grind strip. Cleared each tick; see handling/sparks.ts.
   */
  sparks: SparkSource[];
  /** The car-fu moves. */
  carfu: CarfuState;

  /** The guided jump (`+0x340`…`+0x3b4`). */
  jump: JumpState;
  /**
   * A jump was refused or aborted (`+0x49d`): the car falls freely until it lands, with no
   * curvature following and gravity straight down.
   */
  jumpRefused: boolean;
  /** The driver is wrecked and waiting to be put back (`+0x498`): the car brakes to a halt. */
  wrecked: boolean;
}

export interface JumpState {
  /** In a guided jump (`+0x494`). */
  active: boolean;
  /** The jump piece (`+0x340`). */
  piece: number;
  /** Seconds since take-off (`+0x378`). */
  time: number;
  /** Progress along the path, 0 to 1 (`+0x354`). */
  progress: number;
  /** Speed at take-off (`+0x358`), the slowest speed that may go on (`+0x3a8`), the path's length (`+0x380`) and the jump's duration (`+0x37c`). */
  takeOffSpeed: number;
  minSpeed: number;
  length: number;
  duration: number;
  /** The path at the current progress: point (`+0x384`), tangent (`+0x39c`) and up (`+0x390`). */
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  up: THREE.Vector3;
  /** The path's up the car was last turned to (`+0x344`). */
  previousUp: THREE.Vector3;
  /** Roll and pitch turned during the jump, radians (`+0x3b0`, `+0x3b4`). */
  roll: number;
  pitch: number;
}

export const createJumpState = (): JumpState => ({
  active: false,
  piece: -1,
  time: 0,
  progress: 0,
  takeOffSpeed: 0,
  minSpeed: 0,
  length: 0,
  duration: 0,
  point: new THREE.Vector3(),
  tangent: new THREE.Vector3(0, 0, -1),
  up: new THREE.Vector3(0, 1, 0),
  previousUp: new THREE.Vector3(0, 1, 0),
  roll: 0,
  pitch: 0,
});

const wheel = (): WheelState => ({
  distance: NO_HIT,
  normal: new THREE.Vector3(0, 1, 0),
  u: 1,
  grounded: false,
  wasGrounded: false,
  inStrip: false,
});

export function createHandlingState(s: HandlingSettings): HandlingState {
  return {
    wheels: [wheel(), wheel(), wheel(), wheel()],
    bodyContact: false,
    edgeContact: false,
    edgeStuckTime: 0,
    edgeEscape: false,
    edgeAwayTime: 0,
    grounded: false,
    wasGrounded: false,
    groundNormal: new THREE.Vector3(0, 1, 0),
    inStrip: false,
    stripByBody: false,
    roofContact: false,
    offRoad: false,
    offRoadTime: 0,
    averageU: 1,
    contactPoint: new THREE.Vector3(),
    edgeSide: false,
    edge1: null,
    edge7: null,
    section: null,
    edgesArmed: true,
    edgeLock: false,
    lockCooldown: false,
    cooldownTime: 0,
    outOfStripTime: 0,
    hitState: false,
    hitTime: 0,
    edgeCaught: false,
    edgeWreck: false,
    impact: false,
    impactSpeed: 0,
    health: s.healthbarStartLevel,
    lowHealth: false,
    healthWreck: "none",
    healthRevived: false,
    gravityUp: new THREE.Vector3(0, 1, 0),
    trackPoint: new THREE.Vector3(),
    trackForward: new THREE.Vector3(0, 0, -1),
    trackUp: new THREE.Vector3(0, 1, 0),
    trackLeft: new THREE.Vector3(-1, 0, 0),
    trackRight: new THREE.Vector3(1, 0, 0),
    target: new THREE.Vector3(),
    targetForward: new THREE.Vector3(0, 0, -1),
    nextUp: new THREE.Vector3(0, 1, 0),
    nextForward: new THREE.Vector3(0, 0, -1),
    turnSide: 0,
    trackPitch: 0,
    sliding: false,
    drifting: false,
    reversing: false,
    releasedThrottle: false,
    aligned: false,
    alignedTime: 0,
    slideTime: 0,
    driftAmount: 0,
    steeringChange: 0,
    steeringChangeTime: 0,
    previousSteering: 0,
    steeringAuthority: 1,
    gravityBlend: 0,
    boostLevel: 0,
    boostTime: 0,
    zones: 0,
    boostKick: 0,
    speedupTime: 0,
    speedupFlash: 0,
    speedLimit: s.boostMaxSpeed[0],
    thrust: new THREE.Vector3(),
    boosts: s.boostbarStartingBoosts,
    boostFill: s.boostbarStartLevel,
    boostFull: false,
    sounds: noSounds(),
    sparks: [],
    carfu: createCarfuState(),
    jump: createJumpState(),
    jumpRefused: false,
    wrecked: false,
  };
}

/**
 * One call to the world's sparks (`0x004f7a40` → `0x00455170`): where, the velocity they're thrown
 * along (its length is the speed), and the strength (0 to 1) that scales their number.
 */
export interface SparkSource {
  point: THREE.Vector3;
  velocity: THREE.Vector3;
  intensity: number;
}

/** See `HandlingState.sounds`. */
export interface HandlingSounds {
  /** A shunt started (`0x004ddab0`). */
  shunt: boolean;
  /** A jack jump kicked the car (`0x004de370`). */
  jackJump: boolean;
  /** The bar's fill became a boost (`0x004e4e50`). */
  boostFull: boolean;
  /** A life-support press that the original answers with `Game/HealthRefill` (`0x004da120`). */
  healthRefill: boolean;
  /** A speed-up pad's push started (ours: the start of a touch, see `Vehicle`). */
  speedup: boolean;
  /** The car broke a track obstacle (`0x0045d480`). */
  obstacle: boolean;
}

export function noSounds(): HandlingSounds {
  return {
    shunt: false,
    jackJump: false,
    boostFull: false,
    healthRefill: false,
    speedup: false,
    obstacle: false,
  };
}
