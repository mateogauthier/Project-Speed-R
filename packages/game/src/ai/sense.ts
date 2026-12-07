// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The AI's view of a `Vehicle` in a `Race`: the context its behaviours read (context.ts), and
 * `VehicleAi`, which drives a vehicle with an `AiDriver`. The original's track position
 * (`driver+0x80`) is filled by code not read yet, so most of the track sense is ours, made from
 * our guide and the road profiles; each field says how.
 */

import * as THREE from "three";
import type { Vec3 } from "@speed-r/formats";
import { enclosedAt, profileSection } from "../profile-section.ts";
import type { Race } from "../race.ts";
import type { TrackGuide } from "../track-guide.ts";
import type { DriverControls, Vehicle } from "../vehicle.ts";
import type { AiContext, AiOther, AiRace, AiTrack } from "./context.ts";
import { AiDriver, type AiDriverOptions } from "./driver.ts";
import type { AiSettings } from "./settings.ts";

/** Ours: the road's half width on each side where the guide has no profiles. */
export const FALLBACK_HALF_WIDTH = 10;
/**
 * Ours: `+0xd8`, compared with `boost_when_slow_speed`, isn't identified, so it never counts as
 * slow (the drive-forwards behaviour's locked full throttle and boost never trigger).
 */
export const UNKNOWN_SLOW = Infinity;
/** Ours: the car's `+0x8f4` isn't identified; 0 is its smallest value. */
export const SPIN_CLASS = 0;

const v = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

/** Lap distance `b` − `a`, wrapped to half a lap either way. */
function lapGap(guide: TrackGuide, a: number, b: number): number {
  const L = guide.length;
  return ((((b - a) % L) + 1.5 * L) % L) - L / 2;
}

/** The body's position: the car's (`+0x164`), not the model's origin. */
function bodyPosition(vehicle: Vehicle): THREE.Vector3 {
  const p = vehicle.body.translation();
  return new THREE.Vector3(p.x, p.y, p.z);
}

/** The car's offset along the track's left at its lap distance (ours for `+0xc0`). */
function offsetOf(vehicle: Vehicle): number {
  const f = vehicle.guide.frameAt(vehicle.state.guide.distance);
  return bodyPosition(vehicle).sub(v(f.position)).dot(v(f.left));
}

/**
 * The track sense of a vehicle (ours throughout, until the writer of `driver+0x80` is read): the
 * track frame at its lap distance (direction, left), its offset along that left, the road's half
 * widths from the profile's edge points (`FALLBACK_HALF_WIDTH` without profiles) and the room
 * from the car's centre to each, the yaw rate about the track's up for the spin, and the guide's
 * frame ahead for the follower's spline. Both width/room pairs (`+0xa0`/`+0xb0`…, read by the
 * corner shift, and `+0xa8`/`+0xb8`…, read by the avoidance) get the same values, and the room is
 * clamped at 0 (the readers don't clamp; what the original stores there isn't known).
 */
export function trackSense(vehicle: Vehicle, place = 1): AiTrack {
  const { guide } = vehicle;
  const distance = vehicle.state.guide.distance;
  const frame = guide.frameAt(distance);
  const direction = v(frame.forward);
  const side = v(frame.left);
  const offset = bodyPosition(vehicle).sub(v(frame.position)).dot(side);
  const section = profileSection(guide, distance, frame);
  const left = section?.edge7 ? section.edge7.x : FALLBACK_HALF_WIDTH;
  const right = section?.edge1 ? -section.edge1.x : FALLBACK_HALF_WIDTH;
  const w = vehicle.body.angvel();
  return {
    onTrack: true,
    direction,
    side,
    offset,
    targetOffset: offset,
    width: [left, right],
    room: [Math.max(0, left - offset), Math.max(0, right + offset)],
    spin: w.x * frame.up[0] + w.y * frame.up[1] + w.z * frame.up[2],
    slow: UNKNOWN_SLOW,
    place,
    enclosed: enclosedAt(guide, distance),
    ahead: (d) => {
      const f = guide.frameAt(distance + d);
      return { position: v(f.position), direction: v(f.forward) };
    },
  };
}

/** The race as the AI of `vehicle` reads it; without a race, racing from the start (ours). */
function raceSense(vehicle: Vehicle, race?: Race): AiRace {
  if (!race) {
    return { racing: true, clock: Infinity, racers: 1, laps: 1, lapLength: vehicle.guide.length };
  }
  const racer = race.racers.find((r) => r.vehicle === vehicle);
  return {
    racing: racer?.state === "racing",
    clock: race.clock,
    racers: race.racers.length,
    laps: race.laps,
    // Deduced: the last entry of the track's distance array is the lap's length.
    lapLength: vehicle.guide.length,
  };
}

/** The AI's context for `vehicle`, with `driver`'s timers and generator. */
export function senseVehicle(
  vehicle: Vehicle,
  driver: AiDriver,
  race?: Race,
  others: readonly Vehicle[] = race ? race.racers.map((r) => r.vehicle) : vehicle.peers,
): AiContext {
  const racer = race?.racers.find((r) => r.vehicle === vehicle);
  const place = racer && racer.place > 0 ? racer.place : 1;
  const hs = vehicle.handling.state;
  const q = vehicle.state.quaternion;
  const velocity = vehicle.state.velocity.clone();
  const distance = vehicle.state.guide.distance;
  const rest: AiOther[] = others
    .filter((o) => o !== vehicle)
    .map((o) => ({
      // Ours: the lap distances' gap stands in for the race distances' (`+0x50`).
      ahead: lapGap(vehicle.guide, distance, o.state.guide.distance),
      offset: offsetOf(o),
      speed: o.state.velocity.length(),
    }));
  return {
    car: {
      position: bodyPosition(vehicle),
      forward: new THREE.Vector3(0, 0, -1).applyQuaternion(q),
      left: new THREE.Vector3(-1, 0, 0).applyQuaternion(q),
      velocity,
      speed: velocity.length(),
      maxSpeed: vehicle.settings.maxSpeed,
      sliding: hs.sliding,
      boostLevel: hs.boostLevel,
      boosts: hs.boosts,
      inStrip: hs.inStrip,
      spinClass: SPIN_CLASS,
    },
    track: trackSense(vehicle, place),
    race: raceSense(vehicle, race),
    others: rest,
    timers: driver.timers,
    random: driver.random,
  };
}

/** Drives a vehicle with the original's AI. */
export class VehicleAi {
  readonly driver: AiDriver;

  constructor(
    readonly vehicle: Vehicle,
    settings: AiSettings,
    options: AiDriverOptions = {},
  ) {
    this.driver = new AiDriver(settings, options);
  }

  /** This tick's controls; call before the vehicle's update. */
  controls(dt: number, race?: Race): DriverControls {
    const inputs = this.driver.update(dt, senseVehicle(this.vehicle, this.driver, race));
    return {
      driver: true,
      throttle: inputs.throttle,
      steering: inputs.steering,
      boost: inputs.boost,
      slide: inputs.slide,
      // The car-fu channels; nothing in our AI asks for them yet (the alliance behaviour).
      carfu: {
        jack: inputs.jackJump,
        shunt: inputs.shunt,
        spin: inputs.spin180,
        spin360: inputs.spin360,
        hyperspin: inputs.hyperSpin,
        torpedo: inputs.torpedo,
      },
    };
  }
}
