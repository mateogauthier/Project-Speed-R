// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The drive-forwards behaviour (`SRAIBehaviourDriveForwards`; loader `0x003f7c80`, update
 * `0x003f80a0`; docs/executable/ai.md#drive-forwards-throttle-cones-stuck-recovery-race-start):
 * throttle by how well the nose follows the track, the stuck recovery, the slow-speed push, the
 * fish-tail damping and the race-start throttle by place.
 */

import type { AiContext } from "./context.ts";
import { Channel, RecordList } from "./records.ts";
import type { AiGlobals, DriveForwardsSettings } from "./settings.ts";
import type { Random } from "./random.ts";

/** The loader overwrites `stuck_speed` with this (`0x003f7c80`): below it the stuck timer runs. */
export const STUCK_SPEED = 40;
/** Slow for longer than `stuck_time` but along the track: the throttle's weight (`0x003f80a0`). */
export const STUCK_THROTTLE_WEIGHT = 1.5;
/** A recovery's timer starts here, so that "running" is "not zero" (`0x005ebdf4`). */
const RECOVERY_START = 1e-6;
/**
 * The AI's `+0x40`, the throttle records' weight: 0.75, set by the constructor (`0x003c8820`)
 * and never written again as far as read.
 */
export const AI_THROTTLE_WEIGHT = 0.75;

const DEG = Math.PI / 180;

export class DriveForwards {
  readonly list = new RecordList();
  /** Seconds slow (`+0x28`). */
  slowTime = 0;
  /** Seconds into a recovery, 0 when none (`+0x2c`). */
  recoveryTime = 0;
  /** The recovery's throttle and steering (`+0x30`, `+0x34`). */
  recoveryThrottle = 0;
  recoverySteering = 0;
  /**
   * The start boost was rolled (`+0x38`): taken once, when racing, as the speed-up square's push
   * (`0x004d8710`).
   */
  startBoost: boolean;
  /** Set on the tick the start boost is taken; the car's AI gives the push (`VehicleAi`). */
  startBoostNow = false;
  private readonly stuckCos: number;
  private readonly fullCos: number;
  private readonly halfCos: number;
  private readonly reverseSin: number;

  constructor(
    readonly settings: DriveForwardsSettings,
    readonly globals: AiGlobals,
    random: Random,
    readonly throttleWeight = AI_THROTTLE_WEIGHT,
  ) {
    this.stuckCos = Math.cos(settings.stuckCone * DEG);
    this.fullCos = Math.cos(settings.fullThrottleCone * DEG);
    this.halfCos = Math.cos(settings.halfThrottleCone * DEG);
    this.reverseSin = Math.sin(globals.reverseAngle * DEG);
    this.startBoost = random() <= settings.boostStartProbability;
  }

  update(dt: number, ctx: AiContext): void {
    const { list, settings: s } = this;
    const { car, track, race, timers } = ctx;
    list.clear();
    const heading = car.forward.dot(track.direction);
    let lock = false;
    let throttle = 0;
    let throttleWeight = 0;
    let steering = 0;
    let steeringWeight = 0;
    let weight = this.throttleWeight;

    if (car.speed < STUCK_SPEED || this.recoveryTime !== 0) {
      if (this.recoveryTime !== 0) {
        // Recovering: held (locked) while the nose stays outside the cone, up to `stuck_time`.
        this.recoveryTime += dt;
        if (this.recoveryTime <= s.stuckTime && heading <= this.stuckCos) {
          throttle = this.recoveryThrottle;
          steering = this.recoverySteering;
          steeringWeight = 1;
          throttleWeight = weight;
        } else this.recoveryTime = 0;
        lock = true;
      } else {
        this.slowTime += dt;
        if (this.slowTime > s.stuckTime) {
          if (heading < this.stuckCos) {
            // Stuck facing away: steer to the side of the road the car is on, and reverse if the
            // nose points that way.
            this.slowTime = 0;
            this.recoveryTime = RECOVERY_START;
            const left = track.offset > 0;
            const towards = car.forward.dot(track.side) * (left ? 1 : -1);
            this.recoverySteering = left ? 1 : -1;
            this.recoveryThrottle = towards > 0 ? -1 : 1;
          } else weight = STUCK_THROTTLE_WEIGHT;
        }
      }
    } else {
      this.slowTime = 0;
      this.recoveryTime = 0;
      if (race.racing && track.slow < s.boostWhenSlowSpeed) {
        list.add(Channel.Throttle, 1, 1, true);
        if (car.boosts > 0) list.add(Channel.Boost, 1, 1);
      }
    }

    if (car.sliding && car.boostLevel !== 4) {
      if (heading < this.reverseSin) {
        // Sliding backwards: steer to the track direction, and end the slide-exit timers.
        timers.slideExit = 0;
        timers.fishTail = 0;
        steeringWeight = 1;
        steering = car.left.dot(track.direction);
      } else {
        throttle = 1;
        throttleWeight = weight;
      }
    } else if (this.recoveryTime === 0) {
      if (heading > this.fullCos) {
        throttle = 1;
        throttleWeight = weight;
      } else if (heading > this.halfCos) {
        throttle = 0.5;
        throttleWeight = weight;
      }
    }

    // Fish-tail damping: while the timer runs, steer against the spin, weighted by the timer.
    const fishTail = timers.fishTail;
    if (fishTail !== 0) {
      steering -= track.spin * s.fishTailDampen;
      timers.fishTail = Math.max(0, fishTail - dt);
      steeringWeight = fishTail;
    }

    if (this.recoveryTime === 0 && race.racing && race.clock < this.globals.raceStartControlTimer) {
      // The race start: with full throttle, more by place.
      if (throttle === 1) {
        const n = race.racers;
        list.add(
          Channel.Throttle,
          1,
          ((n - (track.place - 1)) / n) * s.raceStartBoostByPlacing,
          lock,
        );
      }
    }
    this.startBoostNow = this.startBoost && race.racing;
    if (this.startBoostNow) this.startBoost = false;
    if (throttleWeight !== 0) list.add(Channel.Throttle, throttleWeight, throttle, lock);
    if (steeringWeight !== 0) list.add(Channel.Steering, steeringWeight, steering, lock);
  }
}
