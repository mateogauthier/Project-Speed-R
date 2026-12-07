// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The avoidance behaviour (`SRAIBehaviourAvoidance`; loader `0x003db640`, update `0x003db890`;
 * docs/executable/ai.md#avoidance-obstacles-other-cars-track-sides): braking for and steering
 * round the cars ahead, and a push away from the road's sides. The original also steers round
 * obstacles and towards speed-up squares attached to the track pieces (kinds 6 and 7); those
 * objects aren't loaded yet, so only cars are candidates here.
 */

import * as THREE from "three";
import type { AiContext } from "./context.ts";
import { STEER_FADE_SPEED } from "./follow-spline.ts";
import { Channel, RecordList } from "./records.ts";
import type { AiGlobals, AvoidanceSettings } from "./settings.ts";

/** Below this speed the behaviour does nothing. */
const MIN_SPEED = 0.5;
/** At most this many candidates, nearest first. */
export const MAX_CANDIDATES = 4;
/** A car closing faster than this (−0.5: even slightly opening) is braked for. */
const CLOSING_MARGIN = 0.5;
/** The brake's largest value. */
const BRAKE_MAX = 0.5;
/** The steering's weight, after a brake, comes back over a fifth of the closing ratio. */
const BRAKE_STEER_RECOVERY = 5;
/** The closing speed at which steering round a car in the cone is full. */
const CLOSING_FULL = 10;
/** `+0x8f4` = 4 doubles the collision distance (from 1, `gp-0x76c8`, to 2, `gp-0x76c4`). */
const SPIN_COLLISION_MAX = 2;

const HALF_PI = Math.PI / 2;
const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

interface Candidate {
  distance: number;
  direction: THREE.Vector3;
  offset: number;
  speed: number;
}

export class Avoidance {
  readonly list = new RecordList();
  private readonly coneCos: number;

  constructor(
    readonly settings: AvoidanceSettings,
    readonly globals: AiGlobals,
  ) {
    this.coneCos = Math.cos((settings.obstacleAvoidCone * Math.PI) / 180);
  }

  update(_dt: number, ctx: AiContext): void {
    const { list, settings: s, globals: g } = this;
    const { car, track, race, timers } = ctx;
    list.clear();
    // The race start fades the brakes and the side push in.
    const start = race.racing ? race.clock / g.raceStartControlTimer : 1;
    if (car.speed < MIN_SPEED) return;
    const k = Math.min(1, car.speed / (g.maxSpeedPercent * car.maxSpeed));

    // Candidates: the cars ahead in race distance within `max_seek_distance`, by their place on
    // the track relative to this car's (distance along, offsets across).
    const candidates: Candidate[] = [];
    for (const other of ctx.others) {
      if (!(other.ahead > 0 && other.ahead < s.maxSeekDistance)) continue;
      const direction = track.direction
        .clone()
        .multiplyScalar(other.ahead)
        .addScaledVector(track.side, other.offset - track.offset);
      if (direction.lengthSq() > 0) direction.normalize();
      candidates.push({
        distance: other.ahead,
        direction,
        offset: other.offset,
        speed: other.speed,
      });
    }
    candidates.sort((a, b) => a.distance - b.distance);

    let first: Candidate | null = null;
    const sliding = car.sliding && car.boostLevel !== 4;
    for (const c of candidates.slice(0, MAX_CANDIDATES)) {
      const ahead = c.direction.dot(track.direction);
      const inCone = ahead > this.coneCos;
      // Later candidates count less the more they lie the same way as the first.
      const overlap = first ? Math.max(0, 1 - c.direction.dot(first.direction)) : 1;
      first ??= c;
      const closing = car.speed - c.speed;
      let emit = true;
      let fade = 0;
      let steer = 0;
      let across = 0;
      let side: 0 | 1 = 0;
      if (sliding && timers.slideExit === 0 && timers.fishTail === 0 && closing > 0) {
        // A sliding car about to hit starts its slide's exit instead.
        timers.slideExit = g.slideExitTime;
        emit = false;
      } else {
        const reach = Math.max(
          0,
          Math.min(1, (c.distance - s.collisionDistance) / s.maxSeekDistance),
        );
        fade = Math.cos(HALF_PI * reach) ** 3;
        const lateral = track.targetOffset - c.offset;
        across = sign(lateral);
        steer = 1 - Math.abs(c.direction.dot(track.side));
        if (across < 0) steer = -steer;
        side = across > 0 ? 0 : 1;
        const width = track.width[0] + track.width[1];
        steer *= k * (1 - (width > 0 ? Math.abs(lateral) / width : 0));
        const collision =
          s.collisionDistance * ((car.spinClass / 4) * (SPIN_COLLISION_MAX - 1) + 1);
        if (inCone && c.distance < collision) {
          if (closing > -CLOSING_MARGIN) {
            const f = (closing + CLOSING_MARGIN) / collision;
            let brake = Math.min(k * f * ahead * (1 - c.distance / collision), BRAKE_MAX);
            if (start < 1) brake *= start;
            list.add(Channel.Throttle, fade, -fade * brake);
            fade *= Math.min(f * BRAKE_STEER_RECOVERY, 1);
          } else emit = false;
        }
        if (inCone) {
          if (closing > 0) steer *= (Math.min(closing, CLOSING_FULL) / CLOSING_FULL) * steer;
          else emit = false;
        }
      }
      if (emit) {
        // Steer away by the room on that side, harder the more the car lies ahead.
        const room = track.room[side];
        let amount = Math.min(room, Math.abs(steer));
        const square = Math.cos(HALF_PI * (1 - ahead)) ** 2;
        amount *= Math.max(square, s.minObstacleSteer);
        const width = track.width[side];
        const free = Math.cos(HALF_PI * (1 - Math.min(width > 0 ? room / width : 1, 1)));
        const value = free * free * k * across * amount;
        const weight = overlap * fade * k;
        let out = value * fade;
        if (car.speed < STEER_FADE_SPEED) {
          const along = Math.abs(car.forward.dot(track.direction));
          out *= along * (car.speed / STEER_FADE_SPEED - 1) + 1;
        }
        list.add(Channel.Steering, weight, out, 0.5 < fade * value * weight);
      } else if (first === c) first = null;
    }

    // The road's sides: a push away from the nearer side as the room there shrinks, only while
    // the car moves towards it; none where the road is enclosed.
    if (!track.enclosed) {
      const right = track.offset < 0;
      const side: 0 | 1 = right ? 1 : 0;
      const width = track.width[side];
      const room = Math.min(width > 0 ? track.room[side] / width : 1, 1);
      let push = (1 - Math.cos(HALF_PI * (1 - room))) * s.trackSideAvoidanceDampen;
      if (!right) push = -push;
      if (start < 1) push *= start;
      const moving = car.velocity.dot(track.side);
      if ((push > 0 && moving < 0) || (push < 0 && moving > 0)) {
        list.add(Channel.Steering, k, push);
      }
    }
  }
}
