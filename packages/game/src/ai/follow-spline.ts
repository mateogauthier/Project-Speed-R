// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The follow-spline behaviour (`SRAIBehaviourFollowSpline`; loader `0x004002d0`, update
 * `0x00400720`, boost timer `0x004015a0`; docs/executable/ai.md#follow-spline-the-line-cornering-slides-boosts):
 * the steering along the layout's own spline, the corner set-up, slides and boost bursts.
 */

import * as THREE from "three";
import type { AiContext } from "./context.ts";
import { Channel, RecordList } from "./records.ts";
import type { Random } from "./random.ts";
import type { AiGlobals, FollowSplineSettings } from "./settings.ts";

/** Samples of the scan ahead (`0x005c2950`). */
export const SCAN_SAMPLES = 10;
/** The first sample's distance ahead, and the spacing's limits: speed / 4 within 1..30. */
export const SCAN_START = 10;
const SCAN_SPEED_DIVISOR = 4;
const SCAN_STEP_MIN = 1;
const SCAN_STEP_MAX = 30;
/** A bend that changes sign by more than this (degrees) ends the run before a corner. */
const BEND_SIGN_CHANGE = 5;
/**
 * The AI's `+0x48`, which scales `max_turning_angle`: 0.75, set by the constructor (`0x003c8820`)
 * and never written again as far as read.
 */
export const AI_TURNING_SCALE = 0.75;
/** Within this angle (cos 6°, worked out at start-up into `0x005af4e0`) the aim needs no steering. */
const AIM_DEAD_COS = Math.cos((6 * Math.PI) / 180);
/** Below this speed the steering fades with the alignment to the track. */
export const STEER_FADE_SPEED = 150;
/** In the grind strip, the steering's push away from the car's side of the road (`0x005ec05c`). */
const STRIP_PUSH = 0.2;
/** A slide starts above this share of full speed, less 0.2 · (1 − `+0x8f4`/4) (`0x005ec05c`). */
const SLIDE_SPEED_SHARE = 0.75;
const SLIDE_SPIN_SHARE = 0.2;
/** A slide's end starts the fish-tail timer at this, when it's below half (`0x00400720`). */
const FISH_TAIL_START = 1;
/** A boost in a chain asks again on the next tick (`gp-0x7ab0`). */
const BOOST_CHAIN = -1e-6;

const DEG = Math.PI / 180;
const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

interface ScanSample {
  /** Running average of the signed bend (degrees, + to the left). */
  bend: number;
  distance: number;
  position: THREE.Vector3;
  direction: THREE.Vector3;
}

const toTarget = new THREE.Vector3();

export class FollowSpline {
  readonly list = new RecordList();
  /** The grind strip's throttle pulse (`+0x54`). */
  stripTime = 0;
  /** Boosts left in this burst (`+0x4c`) and the wait before the next request (`+0x50`). */
  boostsLeft: number;
  boostWait = 0;
  /** The last scan, for debugging: the samples and the corner's index. */
  samples: ScanSample[] = [];
  corner = SCAN_SAMPLES - 1;
  private readonly exitSin: number;
  private readonly reverseSin: number;

  constructor(
    readonly settings: FollowSplineSettings,
    readonly globals: AiGlobals,
    private readonly random: Random,
    readonly turningScale = AI_TURNING_SCALE,
  ) {
    this.boostsLeft = settings.maxBoosts;
    this.exitSin = Math.sin(globals.slideExitCone * DEG);
    this.reverseSin = Math.sin(globals.reverseAngle * DEG);
  }

  update(dt: number, ctx: AiContext): void {
    const { list, settings: s, globals: g } = this;
    const { car, track, timers } = ctx;
    const sliding = car.sliding && car.boostLevel !== 4;
    const strip = car.inStrip;
    list.clear();
    let steering = 0;
    let weight = 1;
    if (track.onTrack) {
      if (car.forward.dot(track.direction) <= this.reverseSin) return;
      const lateral = car.left.dot(track.direction);
      if (strip || timers.slideExit !== 0) {
        if (!strip) {
          // Leaving a slide: steer to the track direction, no throttle while outside the cone.
          list.add(Channel.Throttle, 1, Math.abs(lateral) > this.exitSin ? 0 : 1, true);
          list.add(Channel.Steering, 1, 0, s.exitSlideSteerExclusive);
          steering = lateral;
        } else {
          // In the grind strip: pulse the throttle, steer to the track and away from the edge.
          this.stripTime = (this.stripTime + dt) % g.slideExitTime;
          let throttle = this.stripTime > g.slideExitTime / 2 ? 1 : 0;
          const steer = lateral - STRIP_PUSH * sign(track.offset);
          if (Math.abs(steer) >= this.exitSin) throttle = 1;
          list.add(Channel.Throttle, 1, throttle, true);
          list.add(Channel.Steering, 1, steer, true);
          steering = steer;
        }
        if (timers.slideExit !== 0) {
          timers.slideExit -= dt;
          if (timers.slideExit <= 0) {
            timers.slideExit = 0;
            if (timers.fishTail < 0.5) timers.fishTail = FISH_TAIL_START;
          }
        }
        if (strip) return;
      }
      const result = this.follow(dt, ctx, sliding, steering);
      steering = result.steering;
      weight = result.weight;
    }
    if (weight !== 0) {
      if (steering === 0) steering = car.left.dot(car.forward);
      if (car.speed < STEER_FADE_SPEED) {
        const along = Math.abs(car.forward.dot(track.direction));
        steering *= along * (car.speed / STEER_FADE_SPEED - 1) + 1;
      }
      list.add(Channel.Steering, weight, steering);
    }
  }

  /** The scan, the aim, the corner shift, slides and boosts (steps 3–8 of the update). */
  private follow(
    dt: number,
    ctx: AiContext,
    sliding: boolean,
    steeringIn: number,
  ): { steering: number; weight: number } {
    const { list, settings: s, globals: g } = this;
    const { car, track, race, timers } = ctx;
    let steering = steeringIn;
    let weight = 1;
    const n = SCAN_SAMPLES;

    // Scan: n samples from `SCAN_START` ahead, spaced by the speed, with a running average of
    // the bend against the track's side vector at the car.
    const step = Math.min(Math.max(car.speed / SCAN_SPEED_DIVISOR, SCAN_STEP_MIN), SCAN_STEP_MAX);
    const samples: ScanSample[] = [];
    let bend = 0;
    let maxBend = 0;
    for (let k = 0, d = SCAN_START; k < n; k++, d += step) {
      const at = track.ahead(d);
      if (!at) break;
      const across = track.side.dot(at.direction);
      const angle =
        across < 0
          ? -Math.acos(Math.max(-1, Math.min(1, across + 1))) / DEG
          : Math.acos(Math.max(-1, Math.min(1, 1 - across))) / DEG;
      bend = (bend + angle) * 0.5;
      maxBend = Math.max(maxBend, Math.abs(bend));
      samples.push({ bend, distance: d, position: at.position, direction: at.direction });
    }
    this.samples = samples;

    // The turning limit falls from `max_turning_angle` (scaled) at rest to `min_turning_angle` at
    // full speed; the corner is the sample before the first that bends past it, or before the
    // bend changes sign by a jump.
    const speedShare = Math.min(car.speed / (g.maxSpeedPercent * car.maxSpeed), 1);
    const widest = s.maxTurningAngle * this.turningScale;
    const limit = speedShare * (s.minTurningAngle - widest) + widest;
    let corner = n - 1;
    if (samples.length) {
      const first = sign(samples[0]!.bend);
      for (let i = 1; i < samples.length; i++) {
        const b = samples[i]!.bend;
        if (Math.abs(b) > limit) {
          corner = i - 1;
          break;
        }
        if (sign(b) !== first && Math.abs(b - samples[i - 1]!.bend) > BEND_SIGN_CHANGE) {
          corner = i - 1;
          break;
        }
      }
      this.corner = corner;

      // Aim at a sample further ahead the faster the car goes.
      const targetIndex = Math.min(Math.trunc((n - 1) * speedShare), samples.length - 1);
      const target = samples[targetIndex]!;
      toTarget.copy(target.position).sub(car.position);
      if (toTarget.lengthSq() > 0) toTarget.normalize();
      let aim = toTarget.dot(car.left);
      if (sliding) {
        const at = samples[Math.min(corner, samples.length - 1)]!;
        aim *= Math.abs(car.left.dot(at.direction));
      }
      steering += aim;
      if (race.racing) {
        const start = race.clock / g.raceStartControlTimer;
        if (start < 1) steering *= start * start;
        else if (toTarget.dot(car.forward) > AIM_DEAD_COS) steering = 0;
      }

      // Before a corner, move across the road: towards the outside for a far corner, the
      // inside for a near one, by the room on that side. The bend's sign comes from the sample
      // after the aim's target (not after the corner, as the slide's counter-steer does).
      if (!sliding && corner !== n - 1) {
        const next = samples[Math.min(targetIndex + 1, samples.length - 1)]!;
        let right = next.bend > 0;
        if (corner < n >> 1) right = !right;
        const side: 0 | 1 = right ? 1 : 0;
        const width = track.width[side];
        const room = width > 0 ? track.room[side] / width : 0;
        steering += room * (corner / n) * s.cornerDeviationDampen * (right ? -1 : 1);
      }
    } else this.corner = corner = 0;

    const half = samples.length >> 1;
    if (sliding && corner >= half && timers.slideExit === 0) timers.slideExit = g.slideExitTime;
    const slideSpeed = SLIDE_SPIN_SHARE * (1 - car.spinClass / 4) + SLIDE_SPEED_SHARE;
    if (
      !sliding &&
      race.racing &&
      speedShare > slideSpeed &&
      s.slidingAngleInitiate < maxBend &&
      corner < half
    ) {
      list.add(Channel.Slide, 1, 1);
    }
    if (sliding) {
      // Ours: the spin's size (the sign of `+0xc8` isn't known).
      if (
        Math.abs(track.spin) < g.outOfControlSpinSpeed &&
        car.forward.dot(track.direction) > this.reverseSin
      ) {
        const lateral = car.left.dot(track.direction);
        if (timers.slideExit === 0) {
          // Counter-steer towards the bend.
          const next = samples[Math.min(corner + 1, samples.length - 1)];
          steering += lateral * s.maxSlideSteer + s.maxSlideSteer * sign(next?.bend ?? 0);
        } else {
          // The exit: end the slide, and fade the steering's weight with the timer.
          list.add(Channel.Slide, 1, -1);
          steering += lateral;
          weight = timers.slideExit / g.slideExitTime;
        }
      }
    }
    if ((this.boostsLeft !== 0 || this.boostWait > 0) && this.boostTimer(dt, ctx)) {
      list.add(Channel.Boost, 1, 1);
    }
    return { steering, weight };
  }

  /**
   * The boost bursts (`0x004015a0`), while racing: a wait between `boost_wait_min` and
   * `boost_wait_max`, then (unless already boosting) a `boost_probability` roll, then
   * `max_boosts` requests on consecutive ticks while the bar has a charge.
   */
  private boostTimer(dt: number, ctx: AiContext): boolean {
    const { settings: s } = this;
    if (!ctx.race.racing) return false;
    if (this.boostWait === 0) {
      this.boostWait = s.boostWaitMin + (s.boostWaitMax - s.boostWaitMin) * this.random();
      return false;
    }
    this.boostWait -= dt;
    if (this.boostWait > 0) return false;
    const level = ctx.car.boostLevel;
    if (!(level > 0 && level < 4) && s.boostProbability < this.random()) {
      this.boostWait = 0;
      return false;
    }
    const charged = ctx.car.boosts > 0;
    if (charged && --this.boostsLeft !== 0) {
      this.boostWait = BOOST_CHAIN;
      return true;
    }
    this.boostsLeft = s.maxBoosts;
    this.boostWait = 0;
    return charged;
  }
}
