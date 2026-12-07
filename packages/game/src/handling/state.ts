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
  /** Position across the road: 0 at one edge, 1 in the middle, 2 at the other edge. */
  u: number;
}

/** A point of the track's driving line with its frame. */
export interface TrackSample {
  position: THREE.Vector3;
  /** Unit driving direction. */
  forward: THREE.Vector3;
  /** Unit up of the road. */
  up: THREE.Vector3;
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
  /** In the strip next to the road's edge where the original starts a grind. */
  inGrindStrip: boolean;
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
  /** A wheel is in the grind strip (`+0x48a`). */
  wheelInGrindStrip: boolean;
  /** A wheel is at the very edge of the road (`+0x4ab`), and for how long. */
  offRoad: boolean;
  offRoadTime: number;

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
  inGrindStrip: false,
});

export function createHandlingState(s: HandlingSettings): HandlingState {
  return {
    wheels: [wheel(), wheel(), wheel(), wheel()],
    bodyContact: false,
    grounded: false,
    wasGrounded: false,
    groundNormal: new THREE.Vector3(0, 1, 0),
    wheelInGrindStrip: false,
    offRoad: false,
    offRoadTime: 0,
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
