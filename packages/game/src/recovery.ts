// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Putting a lost car back on the track, as the original's driver does
 * (docs/executable/jumps-and-respawn.md). A car is wrecked when it falls out of the track (no
 * wheel down and falling away under the road, too far from the track or lying on its roof, for
 * `fallout_duration`) or keeps a wheel past the road's edge; 1.8 s later it reappears on a
 * stretch of road chosen to give it a run-up before the next jump or steep climb, or, if it fell
 * into a jump's gap, just after the gap.
 */

import * as THREE from "three";
import type { GameSettings, Vec3 } from "@speed-r/formats";
import type { TrackGuide } from "./track-guide.ts";

/** Seconds from a wreck to the respawn (`0x005ec18c`, set by the driver's constructor `0x004c0780`). */
export const WRECK_SECONDS = 1.8;
/** A car is put back this far above the road along its up (`0x005ebe04`). */
export const RESPAWN_HEIGHT = 0.6;
/** For this long after a respawn the car doesn't collide with other cars (`0x004da120`; deduced). */
export const GHOST_SECONDS = 3;
/** The fallout test runs on every this-many-th tick (`0x004bbf90`). */
const FALLOUT_TICKS = 4;
/** Moving away from the road (`velocity · up`) faster than this counts as falling off it (m/s). */
const FALLOUT_AWAY_SPEED = 0.1;
/** A wheel at the very edge of the road for longer than this wrecks the car (s, `0x005ebf18`). */
const OFF_EDGE_SECONDS = 0.4;
/**
 * Ours, not the original's: a car this slow (m/s) whose up is further than this from the track's
 * up (cos 60°) for this long is wrecked as stuck. The original has no rule for a car resting on
 * its wheels (docs/executable/ai.md#stopped-cars); ours can climb the steep part of a road edge
 * and rest there (Rapier lets the wheels hold where the original's physics doesn't seem to), so
 * this puts it back.
 */
const STUCK_SPEED = 5;
const STUCK_UP_COS = 0.5;
const STUCK_SECONDS = 3;
/** A respawn point gets this much road before the next jump… */
const RUN_UP_TO_JUMP = 150;
/** …and this much before the next steep climb or stretch of bad road (`0x004bc330`). */
const RUN_UP_TO_CLIMB = 80;
/** The respawn search moves along the track in steps of this length. */
const SEARCH_STEP = 10;
/** A climb steeper than this (degrees) needs a run-up. */
const STEEP_CLIMB = 20;
/** Road on which a car may be put back (`0x004bcc20`): bank and slope limits, degrees. */
const MAX_BANK = 40;
const MAX_CLIMB = 20;
const MAX_DESCENT = 60;
/** A respawn after a jump's gap puts the car this many car lengths into the landing piece. */
const LANDING_CAR_LENGTHS = 2;

const DEGREES = 180 / Math.PI;
const WORLD_UP: Vec3 = [0, 1, 0];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEGREES;

export interface RecoverySettings {
  /** `fallout_duration` (`driver+400`): how long the fallout test must hold (counted as below). */
  falloutDuration: number;
  /** `trackpiece_reset_distance` (`driver+0x194`): a car further than this from the track is lost. */
  resetDistance: number;
  /** `physics_shape_box_length` × scale: the car's length. */
  carLength: number;
}

export function recoverySettings(s: GameSettings, carLength: number): RecoverySettings {
  const n = (key: string, fallback: number) => {
    const v = s[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  return {
    falloutDuration: n("fallout_duration", 1),
    resetDistance: n("trackpiece_reset_distance", 100),
    carLength,
  };
}

/** The track's slope (degrees, + uphill) and whether a car may be put back there (`0x004bcc20`). */
export function roadSlope(frame: { forward: Vec3; up: Vec3 }): { slope: number; valid: boolean } {
  const { forward, up } = frame;
  const side: Vec3 = [
    forward[1] * up[2] - forward[2] * up[1],
    forward[2] * up[0] - forward[0] * up[2],
    forward[0] * up[1] - forward[1] * up[0],
  ];
  let bank = angle(side, WORLD_UP) - 90;
  // Upside down, the up's angle from the vertical adds to the bank (none on an exactly level
  // side axis, as in the original).
  if (dot(up, WORLD_UP) < 0) bank += Math.sign(bank) * angle(up, WORLD_UP);
  const slope = 90 - angle(forward, WORLD_UP);
  const valid =
    Math.abs(bank) <= MAX_BANK && (slope >= 0 ? slope < MAX_CLIMB : -slope < MAX_DESCENT);
  return { slope, valid };
}

/** What the driver's checks need from the car each tick. */
export interface RecoveryInput {
  dt: number;
  /** Lap distance of the car's point on the track, and that point. */
  distance: number;
  trackPoint: Vec3;
  trackUp: Vec3;
  /** Distance from the car to the track. */
  offset: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  wheelsOnGround: number;
  inJump: boolean;
  /** Seconds a wheel has been at the very edge of the road (`+0x4ab`). */
  offEdgeTime: number;
  /** The car's up (for our stuck rule); without it the rule doesn't run. */
  carUp?: THREE.Vector3;
  /** Whether the car lies on its roof; asked only when the fallout test needs it. */
  roofContact: () => boolean;
}

/** The track's frame at a lap distance: where the respawn rules judge the road. */
export type RoadFrameAt = (distance: number) => { forward: Vec3; up: Vec3 };

/**
 * Why a car was wrecked: it fell out of the track (`0x004bbf90`), kept a wheel past the road's
 * edge (`0x004da120`), was caught by the road's edge further than the catch's limit
 * (`0x004df420`), touched scenery that wrecks (`0x0043ae70`) or ran out of health (`0x004e4f10`).
 */
export type WreckCause = "fallout" | "edge" | "edge-catch" | "scenery" | "health" | "stuck";

/**
 * The driver's side of a car: racing; destroyed (driver state 4), out of health and about to be
 * wrecked; or wrecked (state 0) and waiting to be put back.
 */
export class Recovery {
  wrecked = false;
  /** Why the car was last wrecked, while it is. */
  cause: WreckCause | null = null;
  /** Seconds left before a wrecked car is put back (`driver+0x47c`). */
  wreckTime = 0;
  /**
   * Out of health and not yet wrecked (driver state 4, entered on the driver's event 0): the
   * driver has no controls but life support, and health regained puts it back to racing.
   */
  destroyed = false;
  /** Seconds left before a destroyed driver is wrecked (`driver+0x46c`). */
  destroyTime = 0;
  /**
   * The wreck's countdown (`driver+0x470`): 1.8 s from the constructor and the race-start reset
   * (`0x004be770`), 0.5 s from a crushing hit on (`0x004e4f10`), for every later wreck too.
   */
  wreckSeconds = WRECK_SECONDS;
  /** The fallout test's timer (`driver+0x18c`) and the driver's tick counter (`+0x15c`). */
  private falloutTime = 0;
  private ticks = 0;
  /** The last lap distance where the car could be put back (`driver+0x454`…`+0x45c`). */
  private stored: number | null = null;

  /**
   * `frameAt` gives the road's frame for the bank and slope rules; by default the guide's, whose
   * up is the spline's. The original judges its own track frame; ours misses part of the road's
   * roll (docs/gameplay/vehicle-physics.md), so a car passes the road's measured normal instead.
   */
  constructor(
    private readonly guide: TrackGuide,
    readonly settings: RecoverySettings,
    private readonly frameAt: RoadFrameAt = (d) => guide.at(d),
  ) {}

  /**
   * Forgets the stored point and the timers: for a car placed on the grid, and for one put back
   * after a wreck. Only the grid (`raceStart`, the race-start reset `0x004be770`) restores the
   * wreck's countdown; a respawn (`0x004bdd00`) keeps a crushing hit's.
   */
  reset(raceStart = true): void {
    this.wrecked = false;
    this.cause = null;
    this.wreckTime = 0;
    this.destroyed = false;
    this.destroyTime = 0;
    if (raceStart) this.wreckSeconds = WRECK_SECONDS;
    this.falloutTime = 0;
    this.stored = null;
  }

  /** One tick of the driver (`0x004bce70`). Returns true when the car is to be put back now. */
  update(c: RecoveryInput): boolean {
    this.ticks++;
    if (this.wrecked) {
      this.wreckTime -= c.dt;
      return this.wreckTime < 0;
    }
    this.store(c.distance);
    if (this.destroyed) {
      // State 4: no fallout test (states 2 and 6 only); its time out is event 1, state 0.
      this.destroyTime -= c.dt;
      if (this.destroyTime < 0) this.wreck("health");
      else if (c.offEdgeTime > OFF_EDGE_SECONDS) this.wreck("edge");
      return false;
    }
    if (this.ticks % FALLOUT_TICKS === 0 && this.fallout(c)) this.wreck("fallout");
    else if (c.offEdgeTime > OFF_EDGE_SECONDS) this.wreck("edge");
    else if (this.stuck(c)) this.wreck("stuck");
    return false;
  }

  /** Seconds the car has been slow and tilted away from the track's up (our stuck rule). */
  private stuckTime = 0;

  private stuck(c: RecoveryInput): boolean {
    if (!c.carUp) return false;
    const [ux, uy, uz] = c.trackUp;
    const tilt = c.carUp.x * ux + c.carUp.y * uy + c.carUp.z * uz;
    const slowAndTilted = c.velocity.length() < STUCK_SPEED && tilt < STUCK_UP_COS;
    this.stuckTime = slowAndTilted ? this.stuckTime + c.dt : 0;
    return this.stuckTime > STUCK_SECONDS;
  }

  /**
   * The car is wrecked (`0x004b9630`, driver state 0), with the countdown `wreckSeconds`; a
   * wrecked car stays as it is.
   */
  wreck(cause: WreckCause): void {
    if (this.wrecked) return;
    this.wrecked = true;
    this.destroyed = false;
    this.cause = cause;
    this.wreckTime = this.wreckSeconds;
    this.falloutTime = 0;
    this.stuckTime = 0;
  }

  /**
   * The health ran out (`0x004e4f10`): the driver's event 0 (`0x004b8db0`, case `0x004b8e14`)
   * puts it in state 4 for half the wreck's countdown. A crushing hit first sets the countdown to
   * `crushedSeconds`. Ours: nothing for a wrecked driver (the original would put it in state 4
   * again; our wrecked cars take no hits).
   */
  destroy(crushedSeconds?: number): void {
    if (crushedSeconds !== undefined) this.wreckSeconds = crushedSeconds;
    if (this.wrecked || this.destroyed) return;
    this.destroyed = true;
    this.destroyTime = this.wreckSeconds * 0.5;
    this.falloutTime = 0;
  }

  /** Health regained in state 4 puts the driver back to racing, state 2 (`0x004e4f10`). */
  revive(): void {
    this.destroyed = false;
  }

  /** Keeps the car's point if a car may be put back there (`0x004bc280`). */
  private store(distance: number): void {
    const piece = this.guide.pieces[this.guide.pieceAt(distance)]!;
    if (piece.jump || roadSlope(this.frameAt(distance)).valid) this.stored = distance;
  }

  /**
   * The fallout test (`0x004bbf90`). The timer gains one tick's time per test, so it holds for
   * about `FALLOUT_TICKS` × `fallout_duration` of real time.
   */
  private fallout(c: RecoveryInput): boolean {
    if (c.wheelsOnGround > 0 || c.inJump) {
      this.falloutTime = 0;
      return false;
    }
    const below = c.position.y < c.trackPoint[1];
    const away = c.velocity
      .clone()
      .normalize()
      .dot(new THREE.Vector3(...c.trackUp));
    const lost =
      (below && c.trackUp[1] > 0 && away < -FALLOUT_AWAY_SPEED) ||
      (below && c.trackUp[1] < 0 && away > FALLOUT_AWAY_SPEED) ||
      c.offset > this.settings.resetDistance ||
      c.roofContact();
    if (!lost) {
      this.falloutTime = 0;
      return false;
    }
    this.falloutTime += c.dt;
    if (this.falloutTime < this.settings.falloutDuration) return false;
    this.falloutTime = 0;
    return true;
  }

  /**
   * Where the car is put back (`0x004bc330`), as a lap distance. After a fall into a jump's gap:
   * two car lengths into the first piece after the jump. Otherwise the stored point, moved back
   * so that the car has `RUN_UP_TO_JUMP` before the next jump and `RUN_UP_TO_CLIMB` before the
   * next steep climb or bad road, where the track allows.
   */
  respawnDistance(current: number): number {
    const g = this.guide;
    const from = this.stored ?? current;
    let k = g.pieceAt(from);
    if (g.pieces[k]!.jump) {
      for (let n = 0; n < g.pieces.length && g.pieces[k]!.jump; n++) k = (k + 1) % g.pieces.length;
      const landing = g.pieces[k]!;
      return (
        landing.start + Math.min(LANDING_CAR_LENGTHS * this.settings.carLength, landing.length)
      );
    }
    const jumpAt = (d: number) => g.pieces[g.pieceAt(d)]!.jump;
    let toJump = RUN_UP_TO_JUMP;
    for (let d = SEARCH_STEP; d <= RUN_UP_TO_JUMP; d += SEARCH_STEP) {
      if (jumpAt(from + d)) {
        toJump = d;
        break;
      }
    }
    let toClimb = RUN_UP_TO_CLIMB;
    for (let d = SEARCH_STEP; d <= RUN_UP_TO_CLIMB; d += SEARCH_STEP) {
      if (roadSlope(this.frameAt(from + d)).slope > STEEP_CLIMB) {
        toClimb = d;
        break;
      }
    }
    let d = from;
    let lastValid: number | null = roadSlope(this.frameAt(from)).valid ? from : null;
    const steps = Math.ceil(g.length / SEARCH_STEP);
    for (let n = 0; n < steps && (toJump < RUN_UP_TO_JUMP || toClimb < RUN_UP_TO_CLIMB); n++) {
      const back = d - SEARCH_STEP;
      if (jumpAt(back)) break;
      d = back;
      toJump += SEARCH_STEP;
      toClimb += SEARCH_STEP;
      if (roadSlope(this.frameAt(d)).valid) lastValid = d;
      else if (lastValid !== null) {
        d = lastValid;
        break;
      } else toClimb = 0;
    }
    return ((d % g.length) + g.length) % g.length;
  }
}
