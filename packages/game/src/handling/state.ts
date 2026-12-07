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
  /** A boost is asked for on this tick (on the button's press, not while held). */
  boost: boolean;
  /** The driver's forced-slide flag. */
  slide: boolean;
}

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
  /** The car's health, from 1 (ours: the original's health bar isn't read); the lock wears it. */
  health: number;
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
  /** Seconds left of the push a boost starts with (`+0x428`). */
  boostKick: number;
  /** Speed below which the boost pushes (`+0x424`). */
  speedLimit: number;
  /** Direction of the boost's push (`+0x410`); zero when there is none. */
  thrust: THREE.Vector3;
  /** Boosts available, and the bar's fill towards the next one (0 to 1). */
  boosts: number;
  boostFill: number;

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
    health: 1,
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
    boostKick: 0,
    speedLimit: s.boostMaxSpeed[0],
    thrust: new THREE.Vector3(),
    boosts: s.boostbarStartingBoosts,
    boostFill: 0,
    jump: createJumpState(),
    jumpRefused: false,
    wrecked: false,
  };
}
